'use strict';
class WolfLocalJsonFile extends HTMLElement {
  #value='';
  #input;
  #status;
  #remove;
  #choose;
  constructor(){
    super();
    const root=this.attachShadow({mode:'open'});
    root.innerHTML=`<style>:host{display:block;font:inherit;color:inherit}button{font:inherit;color:inherit;background:transparent;border:1px solid currentColor;border-radius:4px;padding:7px 10px;margin:3px;cursor:pointer}p{font-size:13px;margin:5px 0}</style>
      <input type="file" accept=".json,application/json" hidden>
      <button type="button" id="choose">JSON-Datei wählen</button><button type="button" id="remove" hidden>Entfernen</button>
      <p role="status" aria-live="polite"></p>`;
    this.#input=root.querySelector('input');this.#status=root.querySelector('p');this.#remove=root.querySelector('#remove');this.#choose=root.querySelector('#choose');
    this.#choose.onclick=()=>this.#input.click();
    this.#remove.onclick=()=>this.#change('');
    this.#input.onchange=()=>this.#read();
    this.#render();
  }
  get value(){return this.#value;}
  set value(v){this.#value=typeof v==='string'?v:'';this.#render();}
  #render(){
    this.#remove.hidden=!this.#value;
    this.#choose.textContent=this.#value?'JSON-Datei ersetzen':'JSON-Datei wählen';
    if(!this.#value){this.#status.textContent='Zuordnung oder Katalog im JSON-Format (max. 2 MiB). Bei leerer Auswahl gilt der lokale Pfad.';return;}
    try{this.#status.textContent=JSON.parse(this.#value).points.length+' Parameter hinterlegt. Änderungen erst mit Speichern übernehmen.';}
    catch{this.#status.textContent='Ungültige JSON-Auswahl.';}
  }
  #change(v){
    const event=new CustomEvent('iob-change',{detail:v,bubbles:true,composed:true,cancelable:true});
    if(!this.dispatchEvent(event))this.value=v;
    else this.#status.textContent='Admin hat die Auswahl nicht übernommen.';
  }
  async #read(){
    const file=this.#input.files[0];this.#input.value='';if(!file)return;
    if(!/\.json$/i.test(file.name)||!file.size||file.size>2*1024*1024){this.#status.textContent='JSON-Datei bis 2 MiB wählen.';return;}
    this.#choose.disabled=this.#remove.disabled=true;
    try{
      const obj=JSON.parse(await file.text());
      if(!Array.isArray(obj?.points)||!obj.points.length||obj.points.length>2000)throw Error();
      const value=JSON.stringify(obj);
      if(new TextEncoder().encode(value).length>2*1024*1024)throw Error();
      if(this.isConnected)this.#change(value);
    }catch{this.#status.textContent='Keine gültige Parameterdatei (JSON mit 1–2000 points).';}
    finally{this.#choose.disabled=this.#remove.disabled=false;}
  }
}
if(!customElements.get('wolf-local-json-file'))customElements.define('wolf-local-json-file',WolfLocalJsonFile);
