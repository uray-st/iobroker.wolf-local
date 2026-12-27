# Wolf ISM7i Local – Beta 0.2.0-beta.4

Die Beta ist eine Weiterentwicklung der lokal getesteten Alpha 0.1.11.
Standardmäßig nur lesend. Referenz: CHA-10, ISM7i, BM-2, MM.
Die sieben stabilen Tage der Alpha sind kein Hardwaretest dieses neuen Pakets.

## Vor dem Update

1. IoBroker-Backup einschließlich Instanzkonfiguration, Zertifikat, Mapping und Scan-Dateien erstellen.
2. Altes Adapterpaket für den Rückweg aufbewahren.
3. Betroffene Instanz stoppen und die Beta installieren:

```bash
iobroker url "$PWD/iobroker.wolf-local-0.2.0-beta.4.tgz"
```

Die Datei muss im aktuellen Ordner auf dem ioBroker-Host liegen. Alternativ
aus dem Quellordner mit `npm pack --ignore-scripts` erzeugen.
Bei bereits vorhandenen IP-/Zertifikats-/Mapping-Einstellungen müssen diese
nicht erneut eingegeben werden. Datenpunkt-IDs und gespeicherte Historien
bleiben bestehen. Alte zentrale Schreibfreigabe wird ignoriert; beide neuen
Freigaben sind zunächst aus.

## Neu einrichten

Node.js 22 ab 22.19 oder 24, ioBroker Admin mit JSON-Config-Webkomponenten
(10.1.24 oder neuer empfohlen; siehe [JSON-Config-Changelog](https://www.iobroker.com/docs/dev/adapterjsonconfig.md), keine Admin-Versionsnummer), autorisierte Clientdatei und ISM7-Passwort.
Bei alten PKCS#12-Dateien auf Linux Python 3 und OpenSSL 3 bereithalten.

### Verbindung

- Einzelne ISM7-IP eingeben oder „ISM7i-Kandidaten suchen“ anklicken.
  Suchnetz leer lassen = private /24-Netze am ioBroker-Host automatisch
  erkennen. Bei mehreren nicht eindeutig zuordenbaren Netzen gewünschtes
  privates /24 separat im Suchnetz-Feld eingeben; vorheriges Speichern
  ist nicht nötig. Andere ISM7-Clients vorher beenden.
- Die Suche prüft den konfigurierten TCP-Port (normalerweise 9092). Die
  eigene laufende Verbindung bleibt bestehen; konfigurierte und tatsächlich
  verbundene IP werden nicht erneut geprüft. Wiederverbindungen warten,
  bis die Suche beendet ist. Eine neue Suche ist nach 60 Sekunden möglich.
- TCP-Kandidaten stehen anschließend im editierbaren IP-Auswahlfeld. IP wählen,
  dann speichern. Kein automatischer IP-Wechsel; der gespeicherte
  Fingerabdruck bleibt erhalten. Bei einem anderen Gerät muss dessen
  Identität unabhängig bestätigt werden, bevor ein anderer Pin vertraut wird.
- Autorisierte PFX/P12-Datei wählen, optional Dateipasswort eingeben, speichern.
- Server-Fingerabdruck abrufen, unabhängig bestätigen, Fingerabdruck und
  ISM7-Passwort speichern. Kein automatischer Vertrauensaufbau.
- „Verbindung prüfen“ zeigt die gespeicherte, laufende Verbindung.

### Parameter

- Vorhandene mapping.json hochladen (max. 2 MiB/2000 Punkte) oder lokalen
  Dateipfad angeben. Ohne Mapping bleibt der Adapter im Inventarmodus.
- Alternativ für das bekannte CHA/BM-2/MM-Profil einen autorisierten
  catalog.json hochladen, Zusatzparameterprüfung aktivieren, speichern,
  neu starten. Mit `info.scanRemaining` und `info.scanStatus` den Fortschritt
  prüfen. Ein größerer Scan kann Stunden benötigen.
- Nach Abschluss „Abgeschlossenen Scan als Zuordnung übernehmen“ klicken.
  Der Vorschlag wird nur in der Admin-Konfiguration vorbereitet, nicht
  unmittelbar aktiviert; Speichern und Neustart machen ihn wirksam.
  Vorherige Mapping-Dateien werden nicht überschrieben; der Scan wird
  in der vorbereiteten Konfiguration deaktiviert.
- Für neue Scan-Grundlagen bisherige Scan-Dateien sichern und umbenennen;
  keine automatische Löschung. Der Import ist kein universeller
  Parameterkatalog für unbekannte Geräte.

Autorisierte XML-Vorlagen können offline mit
`python3 tools/build-catalog.py TEMPLATE_DIR OUTPUT.json` in einen Katalog
umgewandelt werden (nur das Referenzprofil). Keine Herstellerdefinitionen
oder Zertifikate im Adapter enthalten. Nutzer müssen diese berechtigt
beschaffen; keine private Schlüsseldatei öffentlich teilen.

### Steuerung

Zwei getrennte Schalter, standardmäßig aus: 22 auf der Referenzanlage
bestätigte Profile und 12 nicht praktisch bestätigte Profile. Auch bei
Freigabe sind alle Sicherheitsprüfungen, Adressauflösung und Rücklesung
Pflicht. Keine automatischen Schreibwiederholungen. Fachmann- und
Schutzparameter bleiben gesperrt. Die genauen Parametergrenzen und PTIDs
stehen in der [historischen technischen Referenz](ALPHA-REFERENCE.md)
(deren frühere Freigaberegeln und Installation sind überholt).

### Berechnete Werte (COP und Arbeitszahlen)

Unter `wolf-local.0.calculated` (Berechnete Werte) werden die Ergebnisse
automatisch angelegt. COP aus thermischer und elektrischer Leistung; Strom
und Wärme in kWh für heute, gestern, vorgestern, Kalenderwoche (Montag),
die letzten sieben abgeschlossenen Tage, Monat, Heizsaison ab 1. Juli sowie
Gesamt. AZ/JAZ = Summe Wärme geteilt durch Summe Strom.

Hardware-Tagesenergiezähler der CHA haben nur als vollständiges, gültiges
Strom-/Wärme-Paar Vorrang. Bei 0/null oder einem fehlenden Zähler werden
beide Energien über denselben Zeitraum aus den aktuellen Leistungen
`Aktuelle_Sekundaerleistung` und `Leistungsaufnahme_(WP___EHZ)` gerechnet.
Zwischen Hardware-Fortschritten wird nur der berechnete Rest seit dem letzten
Zählerstand ergänzt. Kein voller HW-Wärmetag geteilt durch einen Teilzeitraum
Strom. Bestehende Beta-3-Tagesarchive werden aus den gespeicherten beiden
Leistungsintegralen neu ausgewertet; kein Löschen des Archivs. Negative Wärme beim Abtauen
wird berücksichtigt; Messlücken über drei Minuten sowie Ausfälle und
Neustart-Lücken werden nicht aufgefüllt. Unbekannte Werte bleiben null.
`Quelle_Strom`, `Quelle_Waerme` und `Erfasste_Stunden_Heute` zeigen die
Datenbasis. Werte sind Schätzungen, kein geeichter Stromzähler.

Archiv im Instanzordner `energy-accounting.json` (Instanz 0:
`/opt/iobroker/iobroker-data/wolf-local/energy-accounting.json`).
Atomare Speicherung bis zu einmal pro Minute sowie beim regulären Beenden.
Bei hartem Stromausfall kann die letzte Minute fehlen. Ein defektes Archiv
wird nicht automatisch überschrieben. Kalendergrenzen folgen der unter
`Zeitzone` angezeigten Host-Zeitzone. JAZ der Heizsaison beginnt jeden
1. Juli neu; Gesamt bleibt erhalten. Alte Tage (>400) werden in die
Gesamtsumme verdichtet. Bisherige Skript-Historien werden nicht automatisch
importiert; Tages-HW-Zähler können bereits erfasste Tagesenergie liefern.

### Diagnose

Im Tab „Diagnose“ den Bericht erstellen, dann den JSON-Wert
`info.supportReport` kopieren. Keine Roh-Logs, IP-Adressen, Kennwörter,
Zertifikate, frei benannten Datenpunkte oder Messwerte im Bericht. Vor
Weitergabe trotzdem prüfen. Firmware wird nur im bekannten numerischen
Format übernommen. Bei Bedarf einen separat bereinigten Logauszug ergänzen.

## Datenordner und Rückweg

Leere Pfade: Instanz 0 nutzt /opt/iobroker/iobroker-data/wolf-local;
weitere Instanzen /opt/iobroker/iobroker-data/wolf-local.N. Bestehende
explizite Eingabepfade bleiben gültig. Uploads haben Vorrang. Scan-Ausgaben
liegen getrennt je Instanz. Pro physischem ISM7 darf nur eine Verbindung laufen.

Rückweg: Instanz stoppen, das vorige Paket installieren, vorherige
Instanzkonfiguration und erforderliche Dateien aus dem Backup wiederherstellen.
Nicht die Instanz entfernen, wenn die Datenpunkthistorie erhalten bleiben soll.

[Beta-Abnahmeplan](BETA-TESTPLAN.md) · [Historische Alpha-Anleitung](ALPHA-REFERENCE-DE.md)
