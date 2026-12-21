'use strict';

// JSON-Config persists the string as an encrypted native field. Keep it out of the DOM.
class WolfLocalClientFile extends HTMLElement {
  #value = '';
  #input;
  #choose;
  #remove;
  #status;

  constructor() {
    super();
    const root = this.attachShadow({mode: 'open'});
    root.innerHTML = `
      <style>
        :host { display:block; font:inherit; color:inherit; }
        div { display:flex; flex-wrap:wrap; gap:6px; }
        button { font:inherit; font-size:14px; cursor:pointer; padding:7px 10px;
          color:inherit; background:transparent; border:1px solid currentColor; border-radius:4px; }
        button:hover { background:color-mix(in srgb, currentColor 8%, transparent); }
        button:focus-visible { outline:2px solid currentColor; outline-offset:2px; }
        p { font-size:13px; margin:6px 0; line-height:1.35; }
      </style>
      <input type="file" accept=".pfx,.p12" hidden>
      <div>
        <button type="button" id="choose">Clientdatei wählen</button>
        <button type="button" id="remove" hidden>Entfernen</button>
      </div>
      <p role="status" aria-live="polite"></p>`;
    this.#input = root.querySelector('input');
    this.#choose = root.querySelector('#choose');
    this.#remove = root.querySelector('#remove');
    this.#status = root.querySelector('p');
    this.#choose.onclick = () => this.#input.click();
    this.#input.onchange = () => this.#readFile();
    this.#remove.onclick = () => this.#change('');
    this.#render();
  }

  get value() {
    return this.#value;
  }

  set value(value) {
    this.#value = typeof value === 'string' ? value : '';
    this.#render();
  }

  #render() {
    this.#choose.textContent = this.#value ? 'Datei ersetzen' : 'Clientdatei wählen';
    this.#remove.hidden = !this.#value;
    this.#status.textContent = this.#value
      ? 'Clientdatei hinterlegt. Änderungen mit Speichern übernehmen.'
      : 'PKCS#12 (.pfx, .p12), bis 128 KiB. Bei leerer Auswahl gilt der lokale Pfad.';
  }

  #change(value) {
    const event = new CustomEvent('iob-change', {
      detail: value, bubbles: true, composed: true, cancelable: true
    });
    if (!this.dispatchEvent(event)) this.value = value;
    else this.#status.textContent = 'Admin hat die Auswahl nicht übernommen.';
  }

  async #readFile() {
    const file = this.#input.files[0];
    this.#input.value = '';
    if (!file) return;
    if (!/\.(pfx|p12)$/i.test(file.name) || !file.size || file.size > 128 * 1024) {
      this.#status.textContent = 'Eine .pfx- oder .p12-Datei bis 128 KiB auswählen.';
      return;
    }
    this.#choose.disabled = this.#remove.disabled = true;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes[0] !== 0x30) {
        this.#status.textContent = 'Ungültiges PKCS#12-Format. Auswahl prüfen.';
        return;
      }
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      }
      if (this.isConnected) this.#change(btoa(binary));
    } catch {
      this.#status.textContent = 'Datei konnte nicht gelesen werden.';
    } finally {
      this.#choose.disabled = this.#remove.disabled = false;
    }
  }
}

if (!customElements.get('wolf-local-client-file')) {
  customElements.define('wolf-local-client-file', WolfLocalClientFile);
}
