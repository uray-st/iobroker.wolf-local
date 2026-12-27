'use strict';
const fs=require('node:fs');
const utils=require('@iobroker/adapter-core');
const Client=require('./lib/client');
const {serverFingerprint,observeServer}=require('./lib/certificates');
const protocol=require('./lib/protocol');
const M=require('./lib/mapping');
const W=require('./lib/write-control');
const A=require('./lib/address-map');
const {Scan}=require('./lib/scan');
const {Priority,Freshness,intervals}=require('./lib/priority');
const Setup=require('./lib/setup');
const Support=require('./lib/support');
const Energy=require('./lib/energy');
const Find=require('./tools/find-ism7');

const diagnostics=[
  ['mode','string','Betriebsmodus','text','initializing'],
  ['configuredPoints','number','Konfigurierte Lesepunkte','value',0],
  ['validPoints','number','Gültige Lesepunkte (letzter Pull)','value',0],
  ['unavailablePoints','number','Nicht verfügbare Lesepunkte (letzter Pull)','value',0],
  ['unavailableList','string','Nicht verfügbare Lesepunkte als JSON','json','[]'],
  ['lastPoll','number','Letzte vollständige Abfrage','value.time',0],
  ['pushActive','boolean','Push-Abonnements aktiv','indicator',false],
  ['pushBundles','number','Abonnierte Telegrammbündel','value',0],
  ['pushUpdates','number','Empfangene gültige Push-Nachrichten','value',0],
  ['lastPush','number','Letzte gültige Push-Nachricht','value.time',0],
  ['pushStatus','string','Push-Status','text','initializing'],
  ['discoveryStatus','string','Status der Geräteerkennung','text','initializing'],
  ['deviceCount','number','Erkannte Busgeräte','value',0],
  ['addressStatus','string','Status der automatischen Busadresszuordnung','text','pending'],
  ['addresses','string','Ermittelte Lese-/Schreibadressen (JSON)','json','[]'],
  ['devices','string','Erkannte Busgeräte und bestehende Parametergruppen (JSON)','json','[]'],
  ['scanStatus','string','Status der Zusatzparameterprüfung','text','disabled'],
  ['scanCandidates','number','Neue Kandidaten','value',0],
  ['scanChecked','number','Geprüfte Kandidaten','value',0],
  ['scanFound','number','Lesbare zusätzliche Kandidaten','value',0],
  ['scanUnavailable','number','Kandidaten ohne gültigen Wert','value',0],
  ['scanInconclusive','number','Kandidaten mit abgebrochener Prüfung','value',0],
  ['scanRemaining','number','Noch ungeprüfte Kandidaten','value',0],
  ['scanMatched','number','Bestehende Parameter im Katalog gefunden','value',0],
  ['scanRenamed','number','Bestehende Namen beibehalten','value',0],
  ['connectionStatus','string','Verbindungsphase','text','initializing'],
  ['connectionAttempts','number','Verbindungsversuche seit Start','value',0],
  ['disconnects','number','Verbindungsverluste seit Start','value',0],
  ['reconnections','number','Erfolgreiche Wiederverbindungen seit Start','value',0],
  ['consecutiveFailures','number','Aufeinanderfolgende Fehler','value',0],
  ['nextRetry','number','Nächster Wiederverbindungsversuch','value.time',0],
  ['lastDisconnect','number','Letzter Verbindungsverlust','value.time',0],
  ['pollDurationMs','number','Dauer der letzten vollständigen Abfrage (ms)','value',0],
  ['pollIntervalActualMs','number','Abstand vollständiger Abfragen (ms)','value',0],
  ['pollMode','string','Abfragestrategie','text','full'],
  ['priorityBatchLimit','number','Maximale Telegramme pro Prioritätsbündel','value',0],
  ['lastBatch','number','Letztes erfolgreich beantwortetes Lesebündel','value.time',0],
  ['lastBatchDurationMs','number','Dauer des letzten Lesebündels (ms)','value',0],
  ['freshPoints','number','Messwerte jünger als 2 Zielintervalle','value',0],
  ['stalePoints','number','Ältere Messwerte','value',0],
  ['unknownPoints','number','Noch kein gültiger Messwert seit Start','value',0],
  ['freshnessUpdated','number','Zeitpunkt der Altersstatistik','value.time',0],
  ['pointFreshness','string','Messwertalter und Zielintervall je Parameter (JSON)','json','[]'],
  ['pushRetryAt','number','Frühester neuer Push-Versuch','value.time',0],
  ['pushFailures','number','Push-Fehler seit Start','value',0],
  ['writeStatus','string','Status Schreibfunktion','text','disabled'],
  ['expertAccess','boolean','WOLF-Fachmannzugriff durch Anlage bestätigt','indicator',false],
  ['expertAccessStatus','string','Status der separaten Fachmann-Anmeldung','text','unsupported: no verified device authentication'],
  ['writeProfiles','string','Freigabe je Schreibparameter (JSON)','json','[]'],
  ['lastWriteCommand','string','Letzter Schreibauftrag','text',''],
  ['lastWrite','number','Letzter bestätigter Schreibvorgang','value.time',0],
  ['lastWriteError','string','Letzter Schreibfehler','text',''],
  ['lastError','string','Letzter Verbindungsfehler','text','']
];
class WolfLocal extends utils.Adapter {
  constructor(options={}){
    super({...options,name:'wolf-local'});
    this.on('ready',()=>this.ready());
    this.on('stateChange',(id,state)=>{this.acceptWrite(id,state).catch(e=>this.log.warn(this.safeError(e)));});
    this.diagnosticValues=Object.create(null);
    this.on('message', message => {
      if (message?.command === 'findDevices') return this.findDevices(message);
      if (message?.command === 'discoveryOptions') return this.discoveryOptions(message);
      if (message?.command === 'reviewMapping') return this.reviewMapping(message);
      if (message?.command === 'supportReport') return this.supportReport(message);
      if (message?.command === 'readFingerprint') return this.readFingerprint(message);
      this.reportConnectionTest(message);
    });
    this.on('unload',cb=>{
      this.stopping=true;clearTimeout(this.timer);clearTimeout(this.pushTimer);clearTimeout(this.freshnessTimer);
      this.pushQueue?.clear();this.client?.close();
      this.certificateProbe?.abort();this.networkScan?.abort();
      this.energy?.resetSamples();this.saveEnergy(true);
      Promise.allSettled([this.setStateAsync('info.connection',false,true),this.setStateAsync('info.pushActive',false,true)]).finally(cb);
    });
  }
  async info(id,value){if(!this.stopping){this.diagnosticValues[id]=value;await this.setStateAsync('info.'+id,value,true);}}
  adminRequest(message){
    return !this.stopping&&typeof message?.from==='string'&&/^system\.adapter\.admin\.\d+$/.test(message.from)&&!!message.callback;
  }
  discoveryOptions(message){
    if(!this.adminRequest(message))return;
    const rows=[...(this.discoveryCandidates||[])];
    const current=this.config.host;
    if(typeof current==='string'&&current&&!current.includes('/')&&!rows.some(r=>r.value===current))
      rows.unshift({value:current,label:current+' (gespeichert)',noTranslation:true});
    this.sendTo(message.from,message.command,rows,message.callback);
  }
  async findDevices(message){
    if(!this.adminRequest(message))return;
    const reply=response=>this.sendTo(message.from,message.command,response,message.callback);
    if(this.certificateProbe||this.openingClient)return reply({error:'Zertifikat oder Verbindung wird gerade geprüft. Bitte erneut suchen, wenn der Verbindungsaufbau beendet ist.'});
    if(this.networkScan||Date.now()<(this.networkScanAfter||0))return reply({error:'Netzsuche läuft oder ist noch in der Wartezeit (60 Sekunden).'});
    let subnet;
    try{
      // Explicit Admin form input is permitted only as a validated private /24.
      const requested=message.message?.subnet??this.config.discoverySubnet??'';
      subnet=Find.pickSubnet(requested,this.config.host);
    }catch(e){return reply({error:e.message});}
    const client=this.client,remote=client?.socket?.remoteAddress?.replace(/^::ffff:/i,'');
    // Keep an existing session alive and never TCP-probe its endpoint.
    // The configured address is also excluded during an interrupted session;
    // a reconnect is deferred until the search has ended.
    const excluded=new Set([this.config.host,remote].filter(ip=>Find.subnetOf(ip)));
    const port=Number.isInteger(this.config.port)&&this.config.port>=1&&this.config.port<=65535?this.config.port:9092;
    this.networkScan=new AbortController();
    try{
      const candidates=await Find.scan(subnet,ip=>excluded.has(ip)?false:Find.probe(ip,port,350),this.networkScan.signal);
      if(this.stopping)return;
      const active=!!(client&&!client.closed&&!client.socket?.destroyed&&client.sid&&client.tlsVerified);
      const rows=candidates.filter(ip=>!excluded.has(ip)&&Find.subnetOf(ip)===subnet).map(ip=>({value:ip,label:ip+' (TCP-Kandidat)',noTranslation:true}));
      for(const ip of excluded)if(Find.subnetOf(ip)===subnet&&!rows.some(r=>r.value===ip)){
        rows.unshift({value:ip,label:ip+(active&&(remote===ip||!remote&&this.config.host===ip)?' (aktuell verbunden)':' (gespeichert, nicht erneut geprüft)'),noTranslation:true});
      }
      this.discoveryCandidates=rows;
      reply({native:{discoveryRevision:String(Date.now())},
        result:'Suchnetz: '+subnet+'; TCP-Port '+port+'\n'+(rows.length?rows.map(r=>r.label).join('\n'):'Keine TCP-Kandidaten gefunden.')+'\nIP im Auswahlfeld wählen und speichern. Der Fingerabdruck bleibt unverändert. TCP-Kandidaten sind keine bestätigten Geräte.'});
    }catch{if(!this.stopping)reply({error:'Netzsuche fehlgeschlagen.'});}
    finally{this.networkScan=null;this.networkScanAfter=Date.now()+60000;}
  }
  reviewMapping(message){
    if(!this.adminRequest(message))return;
    const reply=response=>this.sendTo(message.from,message.command,response,message.callback);
    try{
      if(!this.scanEnabled||this.scanPaused)throw Error('Keine aktive, erfolgreich abgeschlossene Parameterprüfung verfügbar');
      const mappingData=Setup.reviewed(this.scan);
      reply({native:{mappingData,autoScan:false,useMapping:true},result:'Geprüfter Vorschlag in die Admin-Einstellungen übernommen: '+JSON.parse(mappingData).points.length+' Parameter. Erst nach Prüfen, Speichern und Neustart aktiv; bisherige Datei bleibt unverändert.'});
    }catch(e){reply({error:e.message});}
  }
  async supportReport(message){
    if(!this.adminRequest(message))return;
    let unavailable=[];
    try{const ids=new Set(JSON.parse(this.diagnosticValues.unavailableList||'[]'));unavailable=(this.points||[]).filter(p=>ids.has(p.id)).map(p=>p.parameterId);}catch{}
    const report=Support.report(this.diagnosticValues,this.detectedDevices,this.config,unavailable);
    const output=JSON.stringify(report,null,2);
    try{
      await this.extendObjectAsync('info.supportReport',{type:'state',common:{name:'Bereinigter Diagnosebericht',type:'string',role:'json',read:true,write:false},native:{}});
      await this.info('supportReport',output);
      if(!this.stopping)this.sendTo(message.from,message.command,{result:'Diagnosebericht erstellt. Unter info.supportReport kopieren.\n'+output},message.callback);
    }catch{if(!this.stopping)this.sendTo(message.from,message.command,{error:'Diagnosebericht konnte nicht gespeichert werden.'},message.callback);}
  }
  async readFingerprint(message) {
    if (!this.adminRequest(message)) return;
    const reply = response => this.sendTo(message.from, message.command, response, message.callback);
    if (!this.waitingForPin || this.config.fingerprint || this.client) {
      return reply({error: 'Die Abfrage ist nur bei leerem, gespeichertem Fingerabdruck möglich.'});
    }
    if (this.certificateProbe || this.networkScan) return reply({error: 'Die Abfrage oder Netzsuche läuft bereits.'});
    this.certificateProbe = new AbortController();
    try {
      // Only the saved instance configuration can select an address or client identity.
      const {fingerprint} = await observeServer({...this.config,pfxPath:this.files.pfx}, this.certificateProbe.signal);
      if (this.stopping) return;
      const display = fingerprint.match(/../g).join(':');
      reply({
        native: {fingerprint: display},
        result: 'ISM7i-Fingerabdruck ermittelt. Vor dem Speichern mit einer vertrauenswürdigen Angabe abgleichen.\n' + display
      });
    } catch (error) {
      if (!this.stopping) reply({error: this.safeError(error)});
    } finally {
      this.certificateProbe = null;
    }
  }
  reportConnectionTest(message) {
    if(message?.command!=='testConnection'||!this.adminRequest(message))return;
    if (this.waitingForPin) {
      return this.sendTo(message.from, message.command, {
        error: 'Zuerst den Server-Fingerabdruck abrufen, prüfen und speichern.'
      }, message.callback);
    }
    const client=this.client;
    const active=client&&!client.closed&&!client.socket?.destroyed&&!this.stopping;
    const failure=active?null:this.connectionTestFailure;
    const evidence=active?client:failure;
    const error=this.startupError||failure?.error||(client&&!active?'Verbindung geschlossen':'');
    const lines=[
      'TLS: '+(evidence?.tlsVerified?'Serverzertifikat bestätigt':active?'Verbindungsaufbau läuft':failure?'Verbindung nicht bestätigt':'noch nicht geprüft'),
      'ISM7-Anmeldung: '+((active?client.sid:failure?.loginOk)?'erfolgreich':evidence?.tlsVerified?(active?'ausstehend':'nicht bestätigt'):'noch nicht geprüft')
    ];
    lines.push('Fachmann-Anmeldung: gesperrt (keine verifizierte lokale WOLF-Anmeldung)');
    const discovery=this.discoveryTest;
    lines.push('Geräteerkennung: '+(
      this.config.discoverDevices===false?'deaktiviert':
      discovery?.failed?'letzter Versuch fehlgeschlagen (siehe info.discoveryStatus)':
      discovery?`${discovery.count} beim letzten Versuch erkannt`:'noch ausstehend'
    ));
    if(active&&this.addressRoutes?.size){
      for(const row of this.addressRoutes.values()){
        lines.push('Bus '+row.group+': '+row.readBus+' → '+(row.writeBus??'gesperrt')+
          (row.reason?' ('+row.reason+')':' (Referenzregel)'));
      }
    }
    const sample=active&&client.readSample;
    if(sample){
      const age=Math.max(0,Math.floor((Date.now()-sample.at)/1000));
      const value=typeof sample.value==='number'?sample.value.toLocaleString('de-DE',{maximumFractionDigits:8}):sample.value;
      const unit=this.stateUnits.get(sample.id);
      lines.push(`Testlesung: ${sample.id} = ${value}${unit?' '+unit:''} (vor ${age} s)`);
    }else{
      lines.push('Testlesung: '+(this.inventoryOnly?'keine Parameterzuordnung geladen':active&&client.sid?'bisher kein gültiger Lesewert':'keine aktive Lesesitzung'));
    }
    if(error)lines.push('Fehler: '+error);
    this.sendTo(message.from,message.command,{[error?'error':'result']:lines.join('\n')},message.callback);
  }
  safeError(error) {
    let message = String(error?.message ?? error);
    const hosts = new Set([this.config.host, error?.address]);
    for (const host of hosts) {
      if (typeof host !== 'string' || !host.trim()) continue;
      const name = host.trim().replace(/^\[|\]$/g, '');
      const escaped = name.replace(/[.*+?^\$\{\}()|[\]\\]/g, '\\$&');
      // Node may format IPv6 with brackets or report a resolved IP separately.
      const endpoint = new RegExp(
        '(?<![\\w.-])(?:\\[' + escaped + '\\]|' + escaped + ')(?::\\d+)?(?![\\w.-])',
        'gi'
      );
      message = message.replace(endpoint, '[ISM7i]');
    }
    return message;
  }
  async ready(){
    try{
      await this.info('connection',false);
      this.files=Setup.paths(this.namespace,this.config);
      if (!this.config.fingerprint) {
        this.waitingForPin = true;
        this.log.info('Ersteinrichtung im Admin unter Verbindung abschließen. Server-Fingerabdruck fehlt.');
        return;
      }
      if(this.config.useMapping===false){
        this.points=M.validate(protocol.points(this.config.points).map(p=>({...p,kind:'number',telegrams:[p.number]})));
      }else{
        try{this.points=Setup.load(this.config,'mappingData',this.files.mapping,fs.readFileSync).points;}
        catch(e){
          if(e.code!=='ENOENT'||this.config.discoverDevices===false)throw e;
          // New installs can discover physical devices before a mapping exists.
          // Do not guess parameter IDs or erase former states.
          this.points=[];this.inventoryOnly=true;
        }
      }
      if(!this.config.password)throw Error('ISM7-Passwort fehlt');
      if(typeof this.config.host!=='string'||!this.config.host.trim()||this.config.host.includes('/')||!Number.isInteger(this.config.port)||this.config.port<1||this.config.port>65535)throw Error('Ungültige Verbindungseinstellungen: einzelne ISM7-IP-Adresse (kein /24-Netz) und gültigen Port eingeben');
      serverFingerprint(this.config.fingerprint);
      this.interval=Math.min(300,Math.max(30,Number(this.config.interval)||60))*1000;
      this.retryInitial=Math.min(120,Math.max(10,Number(this.config.reconnectInitial)||10))*1000;
      this.retryMax=Math.max(this.retryInitial,Math.min(900,Math.max(60,Number(this.config.reconnectMax)||300))*1000);
      this.attemptCount=0;this.disconnectCount=0;this.reconnectCount=0;this.failCount=0;this.wasHealthy=false;this.everHealthy=false;this.previousPoll=0;
      this.pushInterval=Math.round(Math.min(60,Math.max(10,Number(this.config.pushInterval)||15)));
      this.scanEnabled=this.config.autoScan===true&&this.config.useMapping!==false&&this.config.discoverDevices!==false;
      this.priorityEnabled=this.config.priorityEnabled===true&&!this.inventoryOnly&&!this.scanEnabled;
      this.targets=this.priorityEnabled?intervals(this.points,this.config):new Map(this.points.map(p=>[p.id,this.interval+180000]));
      this.freshness=new Freshness(this.points,this.targets);
      this.batchPause=Math.min(10,Math.max(1,Number(this.config.batchPause)||1))*1000;
      if (this.priorityEnabled) {
        this.priority = new Priority(this.points, this.targets, Date.now(), this.config.priorityBatchLimit ?? 12);
        this.coverage = new Set();
        this.coverageStart = Date.now();
      }
      this.writeBusy=false;this.writeQueued=null;
      const writes=W.profiles(this.points,this.config);this.writeProfiles=writes.active;this.writeBlocked=writes.baseError;this.writeEligibility=writes.status;this.addressRoutes=new Map();this.writeObjectEnabled=new Map();
      if(this.writeBlocked)this.log.warn(this.writeBlocked);
      this.pushBaseDisabled=this.writeProfiles.size>0||this.inventoryOnly||this.scanEnabled||this.priorityEnabled||this.config.enablePush===false;
      this.pushDisabled=this.pushBaseDisabled;this.pushFailureCount=0;this.pushRetryAt=0;
      this.discoveryAttempted=this.config.discoverDevices===false;
      this.pushQueue=new Map();this.pushCount=0;this.lastPushTime=0;
      this.batches=M.makeBatches(this.points);
      const channels=new Set();const defs=this.points.flatMap(M.stateDefs);const stateIds=new Set();
      this.stateUnits=new Map(defs.filter(d=>d.unit).map(d=>[d.id,d.unit]));
      for(const d of defs){if(stateIds.has(d.id))throw Error(`Doppelte State-ID: ${d.id}`);stateIds.add(d.id);}
      for(const d of defs){
        const parts=d.id.split('.');
        for(let i=1;i<parts.length;i++){
          const ch=parts.slice(0,i).join('.');
          if(stateIds.has(ch))throw Error(`State/Kanal-Konflikt: ${ch}`);
          if(!channels.has(ch)){await this.setObjectNotExistsAsync(ch,{type:'channel',common:{name:parts[i-1]},native:{}});channels.add(ch);}
        }
      }
      for(const p of this.points)for(const d of M.stateDefs(p)){
        const common={name:d.name,type:d.type,role:d.type==='number'?'value':'text',read:true,write:false};
        if(d.unit)common.unit=d.unit;
        await this.extendObjectAsync(d.id,{type:'state',common,native:{bus:p.bus,parameterId:p.parameterId,telegrams:p.telegrams,converter:p.kind,scale:p.scale}});
      }
      for(const [id,type,name,role,initial] of diagnostics){
        await this.extendObjectAsync('info.'+id,{type:'state',common:{type,name,role,read:true,write:false},native:{}});
        await this.info(id,initial);
      }
      await this.setObjectNotExistsAsync('control',{type:'channel',common:{name:'Experimentelle Steuerung'},native:{}});
      for(const def of W.CATALOG){
        const enabled=this.writeProfiles.has(def.command),status=writes.status.find(x=>x.command===def.command);
        await this.setWriteObject(def,status,false);
        await this.setStateAsync(def.command,null,true);
        if(enabled)await this.subscribeStatesAsync(def.command);
      }
      this.writeSince=Date.now();
      await this.updateAddressRoutes([],this.config.discoverDevices===false?'disabled':'pending');
      await this.info('writeStatus',this.writeBlocked?'blocked':this.writeProfiles.size?'ready':'disabled');
      if(this.writeBlocked)await this.info('lastWriteError',this.writeBlocked);
      await this.info('mode',this.inventoryOnly?'inventory-only':'reading');
      await this.info('discoveryStatus',this.discoveryAttempted?'disabled':'pending');
      await this.info('pushStatus',this.scanEnabled?'disabled: scan mode':this.priorityEnabled?'disabled: priority mode':this.inventoryOnly?'disabled: no mapping':this.pushDisabled?'disabled':'pending');
      await this.info('pollMode',this.priorityEnabled?'priority':this.inventoryOnly?'inventory-only':'full');
      await this.info('priorityBatchLimit', this.priority?.maxBatchSize ?? 0);
      await this.info('scanStatus',this.scanEnabled?'pending':'disabled');
      await this.info('configuredPoints',this.points.length);
      this.log.info(`${this.points.length} Lesepunkte, ${this.batches.length} Telegrammbündel; Pull ${this.interval/1000}s, Push ${this.pushDisabled?'aus':this.pushInterval+'s'}`);
      if (this.priorityEnabled) this.log.info('Prioritätsmodus: maximal ' + this.priority.maxBatchSize + ' Telegramme pro Bündel');
      if(this.config.priorityEnabled===true&&this.scanEnabled)this.log.info('Prioritätsmodus pausiert solange Zusatzparameterprüfung aktiv ist');
      await this.initEnergy();
      await this.refreshFreshness();this.scheduleFreshness();
      if(!this.stopping)await this.cycle();
    }catch(e){
      this.startupError=this.safeError(e);
      this.diagnosticValues.connectionStatus='blocked';this.diagnosticValues.lastError=this.startupError;
      this.log.error(`Konfiguration/Start fehlgeschlagen: ${this.startupError}`);
    }
  }
  async acceptWrite(id,state){
    if(this.stopping||!state||state.ack!==false||!id.startsWith(this.namespace+'.'))return;
    const command=id.slice(this.namespace.length+1),def=this.writeProfiles?.get(command);
    if(!def)return;
    if(this.writeBusy||this.writeQueued){
      this.log.warn('Weiterer Schreibauftrag ignoriert: Auftrag bereits aktiv');
      if(command!==this.writeQueued?.command&&command!==this.activeWriteCommand)await this.setStateAsync(command,null,true);
      return;
    }
    try{
      W.encodeProfile(def,state.val);
      if(!Number.isFinite(state.ts)||state.ts<this.writeSince||Math.abs(Date.now()-state.ts)>30000)
        throw Error('Veralteter Schreibauftrag');
      if(!this.wasHealthy||!this.client||this.client.closed)throw Error('Keine aktive ISM7-Verbindung');
      if(!this.addressRoutes.get(def.c.key)?.controlReady)throw Error('Busadresszuordnung nicht bestätigt');
      this.writeQueued={command,def,value:state.val,client:this.client,expires:Date.now()+90000};
      await this.info('lastWriteCommand',command);await this.info('writeStatus','queued');
    }catch(e){
      await this.info('writeStatus','rejected');await this.info('lastWriteError',this.safeError(e));
      await this.setStateAsync(command,null,true);this.log.warn('Schreibauftrag abgelehnt: '+this.safeError(e));
    }
  }
  async drainWrite(){
    const job=this.writeQueued;if(!job)return;
    this.writeQueued=null;this.writeBusy=true;this.activeWriteCommand=job.command;
    const valid=()=>!this.stopping&&this.wasHealthy&&this.client===job.client&&!job.client.closed&&Date.now()<job.expires;
    try{
      if(!valid())throw Error('Schreibauftrag abgelaufen oder Verbindung gewechselt');
      await this.info('writeStatus','checking');
      const result=await W.executeProfile(job.client,job.def,job.value,valid,values=>this.publishRead(values),
        devices=>{if(this.client===job.client&&!job.client.closed)return this.refreshAddressRoutes(devices);});
      await this.info('writeStatus',result.changed?'confirmed':'unchanged');
      await this.info('lastWriteError','');
      if(result.changed)await this.info('lastWrite',Date.now());
      this.log.info(job.def.name+': '+result.old+' -> '+result.actual+' (rückgelesen)');
    }catch(e){
      await this.info('writeStatus',e.uncertain?'uncertain':'rejected');
      const detail=this.safeError(e)+(e.cause?'; Ursache: '+this.safeError(e.cause):'');
      await this.info('lastWriteError',detail);
      this.log.warn(job.def.name+': '+detail);
      if(job.client.closed||job.client.socket?.destroyed)throw e;
    }finally{
      this.writeBusy=false;this.activeWriteCommand=null;if(!this.stopping)await this.setStateAsync(job.command,null,true);
    }
  }
  schedule(ms,idle=false){if(!this.stopping)this.timer=setTimeout(()=>idle?this.idle():this.cycle(),ms);}
  async initEnergy(){
    // Preserve all existing mapping IDs even if a custom mapping accidentally uses this name.
    if(this.points.some(p=>p.id==='calculated'||p.id.startsWith('calculated.'))){
      this.log.warn('Berechnete Werte deaktiviert: Mapping verwendet den Ordner calculated bereits');return;
    }
    try{
      await this.setObjectNotExistsAsync('calculated',{type:'channel',common:{name:'Berechnete Werte'},native:{}});
      for(const [id,name,type,unit] of Energy.FIELDS){
        await this.extendObjectAsync('calculated.'+id,{type:'state',common:{name,type,role:id==='Erfassungsbeginn'?'value.time':type==='number'?'value':type==='boolean'?'indicator':'text',read:true,write:false,...(unit?{unit}:{})},native:{}});
      }
      const resolve=require('node:path').resolve;
      if([this.files.mapping,this.files.catalog,this.files.pfx,this.files.progress,this.files.proposal].some(p=>resolve(p)===resolve(this.files.energy)))
        throw Error('Energiearchiv kollidiert mit einer anderen Datei');
      const timezone=new Intl.DateTimeFormat().resolvedOptions().timeZone;
      const data=Energy.read(this.files.energy,timezone);
      this.energy=new Energy.Energy({points:this.points,timezone,data});this.energyPublished=new Map();this.energyLastSave=0;
      this.energySaveStatus=data?'geladen':'neue Aufzeichnung';
      // Restore saved sums before polling; do not restore power samples across restart.
      await this.energyTick();
    }catch(e){
      this.energy=null;this.log.warn('Berechnete Werte: Energiearchiv nicht geladen; keine Überschreibung.');
      try{await this.setStateAsync('calculated.COP',null,true);await this.setStateAsync('calculated.Messwerte_Gueltig',false,true);await this.setStateAsync('calculated.Status','Energiearchiv nicht geladen',true);await this.setStateAsync('calculated.Speicherstatus','Fehler: Archiv prüfen; nicht überschrieben',true);}catch{}
    }
  }
  saveEnergy(force=false){
    if(!this.energy||!this.energy.dirty)return;
    const now=Date.now();if(!force&&now-this.energyLastSave<60000)return;
    try{
      Energy.persist(this.files.energy,this.energy.data);this.energy.dirty=false;this.energyLastSave=now;this.energySaveStatus='gespeichert';
    }catch{
      if(this.energySaveStatus!=='Speicherfehler')this.log.warn('Berechnete Werte: Energiespeicher konnte nicht geschrieben werden');
      this.energySaveStatus='Speicherfehler';this.energyLastSave=now;
    }
  }
  async energyTick(){
    if(!this.energy||this.stopping)return;
    this.energyPending=true;
    if(this.energyFlush)return this.energyFlush;
    this.energyFlush=(async()=>{
      while(this.energyPending&&!this.stopping){
        this.energyPending=false;
        const snapshot=this.energy.snapshot();this.saveEnergy();
        snapshot.Speicherstatus=this.energySaveStatus;
        for(const [id,value] of Object.entries(snapshot)){
          if(this.stopping)return;
          if(this.energyPublished.has(id)&&Object.is(this.energyPublished.get(id),value))continue;
          await this.setStateAsync('calculated.'+id,value,true);this.energyPublished.set(id,value);
        }
      }
    })().catch(()=>this.log.warn('Berechnete Werte: Status konnte nicht aktualisiert werden')).finally(()=>{this.energyFlush=null;});
    return this.energyFlush;
  }
  async publish(values){
    for(const [id,v] of values){if(this.stopping)return;if(v!==undefined&&v!==null){await this.setStateAsync(id,v,true);this.freshness?.received(id);}}
    if(this.energy&&!this.stopping&&this.client&&!this.client.closed&&this.energy.observe(values))await this.energyTick();
  }
  async publishRead(values){
    const client=this.client;
    await this.publish(values);
    if(this.stopping||!client||client!==this.client||client.closed)return;
    const sample=values.find(([,value])=>Number.isFinite(value))||
      values.find(([,value])=>typeof value==='string'&&value.trim());
    if(sample)client.readSample={id:sample[0],value:sample[1],at:Date.now()};
  }
  scheduleFreshness(){
    if(this.stopping)return;
    this.freshnessTimer=setTimeout(async()=>{
      try{await this.refreshFreshness();await this.energyTick();}catch(e){this.log.warn('Messwertalter: '+this.safeError(e));}
      finally{this.scheduleFreshness();}
    },15000);
    this.freshnessTimer.unref?.();
  }
  async refreshFreshness(){
    if(!this.freshness||this.stopping)return;
    if(this.freshnessFlush){await this.freshnessFlush;return;}
    const now=Date.now(),s=this.freshness.snapshot(now);
    this.freshnessFlush=(async()=>{
      await this.info('freshPoints',s.fresh);await this.info('stalePoints',s.stale);
      await this.info('unknownPoints',s.unknown);await this.info('pointFreshness',JSON.stringify(s.details));
      await this.info('freshnessUpdated',now);
    })();
    try{await this.freshnessFlush;}finally{this.freshnessFlush=null;}
  }
  queuePush(values){
    if(this.stopping||this.pushDisabled||this.fullPoll)return;
    for(const [id,v] of values)this.pushQueue.set(id,v);
    this.pushCount++;this.lastPushTime=Date.now();
    // Bound the queue by state ID; process sequentially, not one write chain per packet.
    if(!this.pushTimer&&!this.pushFlush)this.pushTimer=setTimeout(()=>{this.pushTimer=null;this.flushPush();},100);
  }
  flushPush(){
    if(this.pushFlush)return this.pushFlush;
    clearTimeout(this.pushTimer);this.pushTimer=null;
    this.pushFlush=(async()=>{
      try{
        while(this.pushQueue.size&&!this.stopping){
          const values=[...this.pushQueue];this.pushQueue.clear();
          const count=this.pushCount,last=this.lastPushTime;
          await this.publish(values);await this.info('pushUpdates',count);await this.info('lastPush',last);
        }
      }catch(e){this.log.warn('Push-State-Update: '+this.safeError(e));}
    })().finally(()=>{
      this.pushFlush=null;
      if(this.pushQueue.size&&!this.stopping&&!this.pushTimer)this.pushTimer=setTimeout(()=>{this.pushTimer=null;this.flushPush();},100);
    });
    return this.pushFlush;
  }
  async setWriteObject(def,status,enabled){
    await this.extendObjectAsync(def.command,{type:'state',common:{name:def.name+' (Schreibauftrag)',type:'number',role:'level',read:true,write:enabled,min:def.min,max:status.max,step:def.step,...(def.options?{states:def.options}:{}),...(def.unit?{unit:def.unit}:{})},native:{parameterId:def.parameterId}});
    this.writeObjectEnabled.set(def.command,enabled);
  }
  async refreshAddressRoutes(devices){
    const addresses=A.inventory(devices,this.points);
    await this.updateAddressRoutes(addresses,addresses.length?(addresses.some(r=>r.status==='blocked')?'partial':'resolved'):'empty');
  }
  async updateAddressRoutes(rows,status){
    this.addressRoutes=new Map(rows.filter(r=>r.key!=='unknown').map(r=>[r.key,r]));
    await this.info('addresses',JSON.stringify(rows));await this.info('addressStatus',status);
    if(!this.writeEligibility)return;
    const profiles=this.writeEligibility.map(p=>{
      const def=W.CATALOG.find(d=>d.command===p.command),r=this.addressRoutes.get(def.c.key);
      const ready=!!r?.controlReady&&r.readBus===p.readBus&&r.writeBus===p.writeBus;
      return {...p,mappingEnabled:p.enabled,enabled:p.enabled&&ready,
        reason:p.reason||(!ready?(r?.reason||r?.controlReason||'Live-Adresszuordnung nicht bestätigt'):''),
        addressStatus:r?.status??status,addressReady:ready};
    });
    for(const p of profiles)if(this.writeObjectEnabled.get(p.command)!==p.enabled){
      await this.setWriteObject(W.CATALOG.find(d=>d.command===p.command),p,p.enabled);
    }
    await this.info('writeProfiles',JSON.stringify(profiles));
  }
  async resetConnection(){
    const c=this.client;this.client=null;c?.close();
    this.energy?.resetSamples();await this.energyTick();
    this.pushQueue.clear();
    await this.updateAddressRoutes([],this.config.discoverDevices===false?'disabled':'disconnected');
    await this.info('connection',false);await this.info('pushActive',false);await this.info('pushBundles',0);
  }
  async openClient(){
    this.discoveryAttempted=this.config.discoverDevices===false||this.discoveryFailed===true;this.detectedDevices=[];
    await this.updateAddressRoutes([],this.config.discoverDevices===false?'disabled':this.discoveryFailed?'unavailable':'pending');
    this.attemptCount++;await this.info('connectionAttempts',this.attemptCount);
    await this.info('connectionStatus','connecting');await this.info('nextRetry',0);
    this.log.info('Verbindungsversuch '+this.attemptCount+' zum ISM7i');
    const c=new Client({...this.config,pfxPath:this.files.pfx},()=>{
      if(!this.stopping&&this.client===c){
        this.energy?.resetSamples();this.energyTick().catch(()=>{});
        this.pushQueue.clear();
        this.info('connection',false).catch(()=>{});
        this.info('pushActive',false).catch(()=>{});
        this.info('pushBundles',0).catch(()=>{});
        if(c.subscriptions.size&&!this.pushDisabled){
          this.markPushFallback('Verbindung verloren').catch(()=>{});
        }
      }
    },values=>{if(this.client===c)this.queuePush(values);},this.log);
    this.client=c;await c.connect();
  }
  async discover(){
    if(this.discoveryAttempted)return;
    this.discoveryAttempted=true;
    try{
      const devices=await this.client.discover();this.detectedDevices=devices;
      const enriched=devices.map(d=>{
        const points=this.points.filter(p=>parseInt(p.bus,16)===parseInt(d.bus,16));
        return {...d,mappedGroups:[...new Set(points.map(p=>p.id.split('.')[0]))],mappedPoints:points.length};
      });
      // Inventory is informational: unknown firmware/config combinations never replace
      // the proven mapping or remove states automatically.
      await this.info('devices',JSON.stringify(enriched));await this.info('deviceCount',enriched.length);
      await this.info('discoveryStatus',enriched.length?'ok':'empty');
      await this.refreshAddressRoutes(devices);
      this.discoveryTest={count:enriched.length};
      if(!enriched.length&&this.scanEnabled)this.discoveryAttempted=false;
      this.log.info(`Geräteerkennung: ${enriched.length} Busgeräte`);
    }catch(e){
      this.discoveryTest={failed:true};
      if(!this.scanEnabled)this.discoveryFailed=true;
      await this.updateAddressRoutes([],'unavailable');
      await this.info('discoveryStatus','fallback: '+this.safeError(e));
      this.log.warn('Geräteerkennung nicht verfügbar; bisheriges Mapping bleibt erhalten: '+this.safeError(e));
      if(this.scanEnabled)this.discoveryAttempted=false;
      if(this.client.closed||this.client.socket?.destroyed)throw e;
    }
  }
  async scanStats(){
    if(!this.scan)return;
    const s=this.scan.stats();
    for(const [name,value] of Object.entries({scanCandidates:s.total,scanChecked:s.checked,scanFound:s.found,scanUnavailable:s.unavailable,scanInconclusive:s.inconclusive,scanRemaining:s.remaining,scanMatched:s.matched,scanRenamed:s.renamed}))await this.info(name,value);
  }
  async runScan(){
    if(!this.scanEnabled||this.scanPaused||this.stopping)return;
    if(!this.detectedDevices?.length){await this.info('scanStatus','waiting: device discovery');return;}
    if(!this.scan){
      try{
        const files=this.files;
        // Never allow scan output to replace input files (including a catalog
        // or certificate that was assigned a custom path).
        const resolve=require('node:path').resolve;
        if([files.mapping,files.catalog,files.pfx].some(p=>[files.progress,files.proposal].some(q=>resolve(p)===resolve(q))))
          throw Error('Scan-Ausgabe kollidiert mit einer Eingabedatei');
        const catalog=Setup.load(this.config,'catalogData',files.catalog,fs.readFileSync);
        fs.mkdirSync(files.dir,{recursive:true,mode:0o750});
        this.scan=new Scan(catalog,this.detectedDevices,this.points,files.progress,files.proposal,files.mapping);
        this.scan.save();await this.scanStats();
      }catch(e){this.scanPaused=true;await this.info('scanStatus','paused: '+this.safeError(e));this.log.warn('Parameterprüfung: '+this.safeError(e));return;}
    }
    const batch=this.scan.next(5);
    if(!batch){await this.info('scanStatus',this.scan.stats().inconclusive?'complete: review proposal; inconclusive remain':'complete: review proposal');return;}
    await this.info('scanStatus','checking '+batch.bus+' ('+batch.points.length+')');
    let result;
    try{
      // One small read-only bundle per cycle, after the previously configured points.
      result=await this.client.poll([batch],async()=>{});
    }catch(e){
      try{this.scan.record(batch,null);await this.scanStats();}catch(saveError){this.scanPaused=true;this.log.warn('Scan-Zwischenstand: '+this.safeError(saveError));}
      await this.info('scanStatus','waiting: reconnect');
      this.log.warn('Zusatzparameterprüfung unterbrochen; Fortsetzung nach erfolgreichem Pull: '+this.safeError(e));
      throw e;
    }
    try{
      this.scan.record(batch,result);await this.scanStats();
      const s=this.scan.stats();
      await this.info('scanStatus',s.remaining?'running':s.inconclusive?'complete: review proposal; inconclusive remain':'complete: review proposal');
      this.log.info('Parameterscan: '+s.checked+'/'+s.total+' geprüft, '+s.found+' lesbar, '+s.remaining+' noch zu prüfen');
    }catch(e){this.scanPaused=true;await this.info('scanStatus','paused: '+this.safeError(e));this.log.warn('Scan-Zwischenstand: '+this.safeError(e));}
  }
  async markPushFallback(reason){
    if(this.pushBaseDisabled||this.pushDisabled)return;
    this.pushDisabled=true;this.pushFailureCount++;
    this.pushRetryAt=this.config.pushAutoRetry===true&&this.pushFailureCount<3?Date.now()+600000:0;
    await this.info('pushFailures',this.pushFailureCount);await this.info('pushRetryAt',this.pushRetryAt);
    await this.info('pushStatus','fallback: '+reason);
    this.log.warn('Push: '+reason+(this.pushRetryAt?'; neuer Versuch nach frühestens 10 min und erfolgreichem Pull':'; Pull bis zum Adapter-Neustart'));
  }
  async activatePush(goodIds){
    if(this.pushBaseDisabled||this.client.subscriptions.size)return;
    if(this.pushDisabled){
      if(!this.pushRetryAt||Date.now()<this.pushRetryAt||this.pushFailureCount>=3)return;
      this.pushDisabled=false;this.pushRetryAt=0;
      await this.info('pushRetryAt',0);this.log.info('Erneuter Push-Abonnementversuch');
    }
    // Subscribe only to points already proven readable, no writes or speculative telegrams.
    const points=this.points.filter(p=>goodIds.has(p.id));
    if(!points.length)return;
    try{
      const count=await this.client.subscribe(points,this.pushInterval);
      this.client.subscribedAt=Date.now();
      await this.info('pushBundles',count);await this.info('pushActive',true);await this.info('pushStatus','subscribed');
      this.log.info(`Push: ${count} Bündel abonniert; Pull-Kontrollabfrage bleibt aktiv`);
    }catch(e){
      await this.markPushFallback(this.safeError(e));
      // The cycle's failure handler closes the socket and discards partial subscriptions.
      throw e;
    }
  }
  async idle(){
    if(this.stopping)return;
    const c=this.client;
    if(!c||c.closed)return this.failure(Error('Verbindung geschlossen'));
    if(Date.now()>=this.nextPollAt)return this.cycle();
    try{
      await this.drainWrite();
      if(c.subscribedAt&&Date.now()-Math.max(c.lastPush,c.subscribedAt)>Math.max(90000,4*this.pushInterval*1000)){
        await this.markPushFallback('keine Push-Werte');
        return this.failure(Error('Keine Push-Werte empfangen'));
      }
      await c.ensureKeepAlive();
      this.schedule(Math.max(0,Math.min(15000,this.nextPollAt-Date.now())),true);
    }catch(e){await this.failure(e);}
  }
  async healthy(){
    if(!this.wasHealthy&&this.everHealthy){
      this.reconnectCount++;await this.info('reconnections',this.reconnectCount);
      this.log.info('Wiederverbindung erfolgreich');
    }
    this.wasHealthy=true;this.everHealthy=true;this.failCount=0;
    await this.info('consecutiveFailures',0);await this.info('nextRetry',0);
    await this.info('connectionStatus','connected');await this.info('connection',true);await this.info('lastError','');
  }
  async failure(e){
    this.connectionTestFailure={
      tlsVerified:!!this.client?.tlsVerified,
      loginOk:!!this.client?.sid,
      error:this.safeError(e)
    };
    if(this.client?.subscriptions.size&&!this.pushDisabled){
      await this.markPushFallback(this.safeError(e)).catch(()=>{});
    }
    if(this.stopping)return;
    if(this.wasHealthy){this.wasHealthy=false;this.disconnectCount++;await this.info('disconnects',this.disconnectCount);await this.info('lastDisconnect',Date.now());}
    if(this.writeQueued){const command=this.writeQueued.command;this.writeQueued=null;await this.info('writeStatus','rejected');await this.info('lastWriteError','Verbindung verloren; Auftrag verworfen');await this.setStateAsync(command,null,true);}
    await this.resetConnection().catch(()=>{});
    if(this.stopping)return;
    this.failCount++;await this.info('consecutiveFailures',this.failCount);
    await this.info('lastError',this.safeError(e)).catch(()=>{});
    await this.refreshFreshness().catch(()=>{});
    if(e.permanent){await this.info('connectionStatus','blocked');await this.info('nextRetry',0);this.log.error(this.safeError(e));return;}
    const delay=Math.min(this.retryMax,Math.max(/pending/.test(e.message)?60000:0,this.retryInitial*[1,2,3,6,12,30][Math.min(5,this.failCount-1)]));
    await this.info('connectionStatus','retry_wait');await this.info('nextRetry',Date.now()+delay);
    this.log.warn(this.safeError(e)+'; nächster Verbindungsversuch in '+delay/1000+' s');
    this.schedule(delay);
  }
  async priorityCycle(){
    const now=Date.now(),batch=this.priority.next(now);
    if(!batch){
      await this.client.ensureKeepAlive();
      this.nextPollAt=Date.now()+Math.max(this.batchPause,this.priority.wait());
      this.schedule(Math.min(15000,this.nextPollAt-Date.now()),true);return;
    }
    await this.info('connectionStatus','polling');
    this.log.debug?.('Prioritätsbündel '+batch.bus+': '+batch.entries.length+' Telegramme, '+batch.points.length+' Parameter');
    const started=Date.now();let result;
    try{result=await this.client.poll([batch],values=>this.publishRead(values));}
    catch(e){this.priority.defer(batch);throw e;}
    if(this.stopping)return;
    const finished=Date.now();
    this.priority.complete(batch,finished);
    this.freshness.result(batch.points,result.goodIds);
    for(const p of batch.points)this.coverage.add(p.id);
    await this.info('lastBatch',finished);await this.info('lastBatchDurationMs',finished-started);
    const status=this.freshness.snapshot(finished);
    await this.info('validPoints',status.valid);await this.info('unavailablePoints',status.unavailable.length);
    await this.info('unavailableList',JSON.stringify(status.unavailable));
    if(this.coverage.size===this.points.length){
      await this.info('lastPoll',finished);await this.info('pollDurationMs',finished-this.coverageStart);
      await this.info('pollIntervalActualMs',this.previousPoll?finished-this.previousPoll:0);
      this.previousPoll=finished;this.coverageStart=finished;this.coverage.clear();
      this.log.info('Prioritätsabfrage: alle Parameter seit letzter Runde geprüft; '+status.valid+'/'+this.points.length+' zuletzt gültig');
    }
    await this.healthy();await this.refreshFreshness();
    await this.discover();
    this.nextPollAt=Date.now()+Math.max(this.batchPause,this.priority.wait());
    this.schedule(Math.max(0,Math.min(15000,this.nextPollAt-Date.now())),true);
  }
  async cycle(){
    if(this.stopping)return;
    try{
      // Finish queued push writes before the next full snapshot; ignore push during the pull.
      this.fullPoll=true;await this.flushPush();
      if(this.stopping)return;
      if(!this.client||this.client.closed){
        // No reconnect or new TLS session during the network search.
        if(this.networkScan){this.schedule(1000);return;}
        this.openingClient=true;
        try{
          await this.info('pushActive',false);await this.info('pushBundles',0);
          await this.openClient();
        }finally{this.openingClient=false;}
      }
      if(this.inventoryOnly){
        // No parameter requests are sent until the user supplies a valid mapping.
        await this.discover();
        await this.runScan();
        await this.healthy();
        this.nextPollAt=Date.now()+this.interval;
        this.schedule(Math.min(15000,this.interval),true);
        return;
      }
      await this.drainWrite();
      if(this.priorityEnabled){await this.priorityCycle();return;}
      const started=Date.now();
      await this.info('connectionStatus','polling');
      const result=await this.client.poll(this.batches,values=>this.publishRead(values));
      if(this.stopping)return;
      await this.info('validPoints',result.good);await this.info('unavailablePoints',result.bad);
      await this.info('unavailableList',JSON.stringify(result.badIds));
      const finished=Date.now(),duration=finished-started;
      this.freshness.result(this.points,result.goodIds);
      // A full-pull interval is a pause plus the observed pull duration.
      for(const p of this.points)this.targets.set(p.id,this.interval+duration);
      await this.refreshFreshness();
      await this.info('lastPoll',finished);await this.info('pollDurationMs',duration);
      await this.info('pollIntervalActualMs',this.previousPoll?finished-this.previousPoll:0);this.previousPoll=finished;
      await this.healthy();
      this.log.info('Pull: '+result.good+'/'+this.points.length+' gültig in '+(duration/1000).toFixed(1)+' s');
      if(!result.good)this.log.warn('Keine gültigen Lesewerte erhalten');
      this.fullPoll=false;
      await this.discover();
      await this.runScan();
      await this.activatePush(result.goodIds);
      this.nextPollAt=Date.now()+this.interval;
      this.schedule(Math.min(15000,this.interval),true);
    }catch(e){await this.failure(e);}
    finally{this.fullPoll=false;}
  }
}
if(require.main===module)new WolfLocal();else module.exports=options=>new WolfLocal(options);
