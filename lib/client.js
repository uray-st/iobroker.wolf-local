'use strict';
const tls=require('node:tls');
const {loadClientContext,serverFingerprint}=require('./certificates');
const P=require('./protocol');
const M=require('./mapping');

function decodeBatch(batch, entries, rows, partial=false) {
  const words=new Map(),explicitUnavailable=new Set();
  for(const e of entries){
    let row=rows.find(r=>r.se===`A;${e.seq}`);
    if(!row&&partial){
      // A few firmware variants do not repeat the original sequence in push
      // notifications. Match only a unique address/info/service in this bundle.
      const candidates=rows.filter(r=>Number(r.in)===e.number&&
        typeof r.ba==='string'&&parseInt(r.ba,16)===parseInt(e.bus,16)&&
        (r.snr===undefined?entries.filter(x=>x.number===e.number).length===1:Number(r.snr)===e.service));
      if(candidates.length===1)row=candidates[0];
    }
    // The reference ISM7i explicitly returns ER without data for mixer
    // controller type 0x85 / 5266. Do not generalize this to other ERs.
    const knownMixerNull=row?.st==='ER'&&e.number===5266&&parseInt(e.bus,16)===0x85&&
      row.dl===undefined&&row.dh===undefined;
    // Never infer absence from a missing, duplicate or malformed response.
    if(!partial&&(row?.st==='TO'||knownMixerNull)&&rows.filter(r=>r.se===`A;${e.seq}`).length===1&&
       /^0x[0-9a-f]{1,2}$/i.test(row.ba??'')&&parseInt(row.ba,16)===parseInt(e.bus,16)&&
       row.in===String(e.number)&&e.service===undefined&&row.snr===undefined)
      explicitUnavailable.add(M.telegramKey(e.number,e.service));
    let w;try{w=M.word(row,e);}catch{continue;}
    if(w!==undefined)words.set(M.telegramKey(e.number,e.service),w);
  }
  const values=[], goodIds=[], unavailableIds=[];
  for(const p of batch.points){
    const v=M.decode(p,words);
    if(v!==undefined)goodIds.push(p.id);
    else if(p.telegrams.length===1&&explicitUnavailable.has(M.telegramKey(p.telegrams[0],p.service)))unavailableIds.push(p.id);
    // Never combine low/high words from different push frames.
    if(v!==undefined||!partial)values.push(...M.states(p,v));
  }
  return {values,goodIds,unavailableIds};
}
function checkLogin(login){
  if(login.state==='pending')throw Error('ISM7-Anmeldung ausstehend (pending)');
    if(login.state!=='ok'){const st=typeof login.state==='string'&&/^[a-zA-Z0-9_-]{1,32}$/.test(login.state)?login.state:'unknown';throw Object.assign(Error('ISM7-Anmeldung abgewiesen (Status: '+st+'); keine automatische Wiederholung'),{permanent:true});}
}
class Client {
  constructor(config,onClose,onPush,log){
    this.config=config;this.log=log;this.responseTimeout=Math.min(120,Math.max(15,Number(config.responseTimeout)||25))*1000;this.onClose=onClose;this.onPush=onPush;this.decoder=new P.Decoder();
    this.seq=1;this.bundle=0;this.keep=0;this.pending=null;this.closed=false;
    this.subscriptions=new Map();this.polling=false;this.lastPush=0;
  }
  async connect(){
    const c=this.config;const fp=serverFingerprint(c.fingerprint);
    const secureContext=await loadClientContext(c);
    if(this.closed)throw Error('Adapter gestoppt');
    await new Promise((resolve,reject)=>{
      const s=this.socket=tls.connect({host:c.host,port:c.port,servername:'ism7.server',secureContext,rejectUnauthorized:false});
      const timer=setTimeout(()=>{s.destroy();reject(Error('TLS timeout'));},Math.min(120,Math.max(10,Number(c.connectTimeout)||30))*1000);
      s.on('error',e=>{clearTimeout(timer);reject(e);this.failPending(e);});
      s.on('close',()=>{clearTimeout(timer);reject(Error('TLS closed'));this.failPending(Error('Verbindung geschlossen'));this.closed=true;this.onClose?.();});
      s.on('data',data=>{try{for(const msg of this.decoder.feed(data))this.receive(msg);}catch(e){this.failPending(e);s.destroy();}});
      s.once('secureConnect',()=>{
        clearTimeout(timer);const peer=s.getPeerCertificate();const actual=peer.fingerprint256?.replace(/:/g,'').toUpperCase();const now=Date.now();
        if(actual!==fp||tls.checkServerIdentity('ism7.server',peer)||!(Date.parse(peer.valid_from)<=now&&now<=Date.parse(peer.valid_to))){
          reject(Object.assign(Error('Serverzertifikat stimmt nicht überein oder ist ungültig'),{permanent:true}));s.destroy();return;
        }
        this.tlsVerified=true;
        resolve();
      });
    });
    this.log?.info("TLS verbunden; Serverzertifikat bestätigt");
    const login=await this.request(P.TYPES.LOGIN,P.login(c.password),P.TYPES.LOGIN_RESPONSE,b=>P.loginResponse(b.toString())??null);
    checkLogin(login);
    // Older ISM7i firmware omits sid; gateway 1 was verified on the CHA-10.
    this.sid=login.sid||'1';this.lastKeep=Date.now();this.log?.info('ISM7-Anmeldung erfolgreich');
  }
  receive(msg){
    // Persistent subscription responses must not consume a pending pull or keepalive.
    if(msg.type===P.TYPES.READ_RESPONSE&&this.subscriptions.size){
      const env=P.readEnvelope(msg.body.toString());
      const sub=env&&this.subscriptions.get(env.bundle);
      if(sub){
        if(!this.polling&&env.status==='OK'){
          const result=decodeBatch(sub.batch,sub.entries,env.rows,true);
          if(result.goodIds.length){this.lastPush=Date.now();this.onPush?.(result.values);}
        }
        // The initial subscription response may also resolve its acknowledgement below.
      }
    }
    const pending=this.pending;
    if(pending&&msg.type===pending.type){
      const result=pending.match(msg.body);
      if(result!==null){clearTimeout(pending.timer);this.pending=null;pending.resolve(result);}
    }
  }
  request(type,body,response,match,timeout=this.responseTimeout){
    if(this.pending||this.closed||!this.socket||this.socket.destroyed)return Promise.reject(Error('Verbindung nicht verfügbar'));
    return new Promise((resolve,reject)=>{
      const start=Date.now();
      const timer=setTimeout(()=>{this.failPending(Error('ISM7 Antwort-Timeout (Telegrammtyp '+type+')'));this.socket.destroy();},timeout);
      this.pending={type:response,match,resolve:v=>{this.log?.debug?.('Antwort Typ '+response+' nach '+(Date.now()-start)+' ms');resolve(v);},reject,timer};
      this.log?.debug?.('Anfrage Typ '+type+'; erwarte Typ '+response);
      this.socket.write(P.frame(type,body),e=>{if(e){this.failPending(e);this.socket.destroy();}});
    });
  }
  failPending(e){if(this.pending){const p=this.pending;this.pending=null;clearTimeout(p.timer);p.reject(e);}}
  async ensureKeepAlive(){
    if(Date.now()-this.lastKeep<45000)return;
    this.keep=(this.keep%32767)+1;const body=Buffer.alloc(2);body.writeInt16BE(this.keep);
    await this.request(P.TYPES.KEEPALIVE,body,P.TYPES.KEEPALIVE,b=>b.length===2&&b.readInt16BE()===this.keep?true:null);
    this.lastKeep=Date.now();
  }
  async discover(){
    if(!this.sid)throw Error('ISM7 lieferte keine Session-ID');
    await this.ensureKeepAlive();
    return this.request(P.TYPES.SYSTEM,P.systemRequest(this.sid),P.TYPES.SYSTEM_RESPONSE,b=>P.parseSystem(b.toString(),this.sid));
  }
  async poll(batches,onBatch){
    this.polling=true;let good=0,bad=0;const goodIds=new Set(),badIds=[],unavailableIds=new Set();
    try{
      for(const batch of batches){
        await this.ensureKeepAlive();
        const entries=batch.entries.map(e=>({...e,seq:++this.seq}));const bundle=++this.bundle;
        const rows=await this.request(P.TYPES.READ,P.readRequest(bundle,entries),P.TYPES.READ_RESPONSE,b=>P.parseRead(b.toString(),bundle));
        const result=decodeBatch(batch,entries,rows);
        for(const id of result.unavailableIds)unavailableIds.add(id);
        const ok=new Set(result.goodIds);for(const p of batch.points){if(ok.has(p.id)){good++;goodIds.add(p.id);}else{bad++;badIds.push(p.id);}}
        await onBatch(result.values);
      }
      return {good,bad,goodIds,badIds,unavailableIds};
    }finally{this.polling=false;}
  }
  async writeCorrection(raw){
    await this.ensureKeepAlive();
    const bundle=++this.bundle;
    return this.request(P.TYPES.READ,P.correctionRequest(bundle,raw),P.TYPES.READ_RESPONSE,
      b=>P.parseCorrection(b.toString(),bundle));
  }
  async writeParameter(bus,number,raw){
    await this.ensureKeepAlive();
    const bundle=++this.bundle;
    return this.request(P.TYPES.READ,P.parameterRequest(bundle,bus,number,raw),P.TYPES.READ_RESPONSE,
      b=>P.parseParameter(b.toString(),bundle,bus,number));
  }
  async subscribe(points,interval){
    for(const batch of M.makeBatches(points)){
      await this.ensureKeepAlive();
      const entries=batch.entries.map(e=>({...e,seq:++this.seq}));const bundle=++this.bundle;
      this.subscriptions.set(String(bundle),{batch,entries});
      const result=await this.request(P.TYPES.READ,P.readRequest(bundle,entries,interval),P.TYPES.READ_RESPONSE,b=>{
        const env=P.readEnvelope(b.toString());
        if(!env||env.bundle!==String(bundle))return null;
        return env;
      },Math.max(60000,this.responseTimeout));
      if(result.status!=='OK')throw Error('ISM7 hat Push-Abonnement abgelehnt');
    }
    return this.subscriptions.size;
  }
  close(){this.closed=true;this.subscriptions.clear();this.failPending(Error('Adapter stopped'));this.socket?.destroy();}
}
module.exports=Client;
module.exports.decodeBatch=decodeBatch;

module.exports.checkLogin=checkLogin;
