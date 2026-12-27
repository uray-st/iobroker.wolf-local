# Beta-Abnahme 0.2.0-beta.4

Lokale automatisierte Tests prüfen Protokoll/Mock-Adapter, Konfiguration,
Schreibschutz, Zertifikatsprüfung, Setup, Diagnose und Instanzpfade. Sie
ersetzen einen realen Admin-Browser, ioBroker-Controller und ISM7 nicht.

## Vor öffentlicher Freigabe

- [ ] CI Node.js 22.19 und 24 mit Produktionsabhängigkeiten und Paketprüfung.
- [ ] npm audit und Secret Scan im echten GitHub-Workflow erfolgreich.
- [ ] Auf Referenz-CHA bestehende 0.1.11 sichern, Beta über dieselbe Instanz
  installieren. Aktive Datenpunkt-IDs, Historien, Skalierung und Status vergleichen.
- [ ] Alte Schreibfreigabe bewirkt null aktive Schreibprofile; kein Schreiben
  während Start, Netzfehler oder ungefragter Zustandsänderung.
- [ ] Admin in HTTPS öffnen, alle sechs Tabs darstellen; JSON-Import und
  Zertifikatsfeld laden, Fehlermeldungen, Änderung/Speichern/Entfernen prüfen.
- [ ] Bei bestehendem gespeicherten Fingerabdruck: Netzsuche sichtbar.
  Suchnetz leer lassen; automatisch erkannten /24-Bereich und Kandidatenliste
  überprüfen. Aktueller Endpunkt wird nicht erneut geprüft; bestehende
  Verbindung bleibt erhalten. Kandidaten im IP-Auswahlfeld wählen, speichern.
  Pin bleibt unverändert. Mehrere lokale /24-Netze/kein /24: manuelle Eingabe.
- [ ] Bei fehlerhafter IP (z. B. CIDR im IP-Feld) ohne Löschen des Pins suchen;
  korrekte einzelne Adresse auswählen. Keine Verbindungsversuche während des
  Suchlaufs; anschließend reguläre Verbindung prüfen.
- [ ] Autorisiertes Zertifikat mit unabhängig überprüftem Pin; fehlender/falscher
  Pin, unterbrochene Verbindung, Neustart und Wiederverbindung ausprobieren.
- [ ] Mapping-Upload, Dateifallback, unbekannte Topologie, fehlendes Mapping,
  Katalog, Scan-Unterbrechung, Fortsetzung und geprüfte Übernahme testen.
- [ ] Diagnosebericht kopieren; keine Zugangsdaten, IP, Roh-Logs oder eigene
  Messwerte. Fehlende Werte sind als fehlend zu erkennen.
- [ ] Nur bei Bedarf und geeigneter Anlage bestätigte Schreibprofile ausdrücklich
  freigeben, höchstens vereinbarte reversible Befehle, Rücklesung und
  Wiederherstellung kontrollieren. Experimentelle Freigabe auslassen.
- [ ] Berechnete Werte: Ordner `calculated`, COP reagiert bei neuen
  Leistungen. Bei 0/null Hardware-Tagesregistern werden Strom/Wärme berechnet.
  Bei einem positiven HW-Wärmezähler und 0/null Strom müssen beide Quellen
  berechnet sein. Tages-AZ und JAZ dürfen keine unterschiedlichen Zeiträume
  mischen. Teilwerte, Zeitzone, Quelle und Zeit seit Beginn kontrollieren. Neustart
  behält Energie und startet mit frischer Leistung, keine Aufsummierung
  während Verbindungsausfall. Abschaltung mit intakter Archivdatei prüfen.
- [ ] Mindestens 48–72 Stunden Beta-Lesebetrieb beobachten; Reconnect und Wertealter.
- [ ] Zweite Instanz mit einem separaten ISM7 oder Testfixture: Pfade und Scan-Dateien
  getrennt; keine konkurrierende Verbindung zum vorhandenen physischen ISM7.
- [ ] Vorversion mit gesicherter Konfiguration wiederherstellen, Historie prüfen.
- [ ] Erst nach Abnahme manuell GitHub-Prerelease auslösen; anschließend optional
  npm beta-Tag veröffentlichen. Keine Veröffentlichung als latest.

## Nach öffentlicher Beta

- 2–5 freiwillige Tester zunächst lesend, mit Firmware-/Gerätekombinationen
  dokumentieren. Weitere WOLF-Topologien nur nach überprüften Regeln.
- 12 nicht bestätigte Schreibprofile nur gezielt auf geeigneten Anlagen
  verifizieren; keine zusätzliche Fachmann-Freigabe voraussetzen.
- Neue Fehlerberichte anhand des anonymisierten Diagnoseberichts triagieren.
