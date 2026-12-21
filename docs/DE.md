# Wolf ISM7i Local einrichten

Der Adapter liest Messwerte direkt über das WOLF ISM7i und stellt sie in
ioBroker unter `wolf-local.0` bereit. Getestet ist Version 0.0.8 an einer
CHA-10 mit ISM7i, BM-2 und Mischermodul. Bei einem vollständigen Durchlauf
waren dort 458 von 466 konfigurierten Punkten lesbar.

## Voraussetzungen

- Eine laufende ioBroker-Installation mit Node.js 22 ab 22.19 oder Node.js 24. Empfohlen ist Node.js 24.
- Die lokale Adresse des ISM7i und die Zugangsdaten für das Modul.
- Für die grafische Dateiauswahl Admin mit Webkomponenten-Unterstützung in JSON-Config.
  Laut [ioBroker-JSON-Config-Changelog](https://www.iobroker.com/docs/dev/adapterjsonconfig.md)
  führte `@iobroker/json-config` 10.1.14 die Unterstützung von `webComponent` ein.
  Version 10.1.24 korrigierte irreführende Erfolgsmeldungen bei `sendTo`-Timeouts
  oder Verbindungsverlust. Daher wird für Einrichtung und Verbindungstests
  10.1.24 oder neuer empfohlen. Dies sind Versionsangaben der JSON-Config-Komponente,
  keine separat getestete Mindestversion dieses Adapters oder Versionsnummer des Admin-Adapters.
- Ein autorisiertes PKCS#12-Clientzertifikat samt privatem Schlüssel.
  Laut [ISM7-Protokollbeschreibung](https://github.com/zivillian/ism7mqtt/blob/master/PROTOCOL.md)
  erwartet das Modul ein von „LuCon Root CA (direct)“ signiertes Zertifikat.
  Hinweise zur Herkunft und zum Auffinden der Clientdatei gibt es im
  unabhängigen Projekt [ism7mqtt von zivillian](https://github.com/zivillian/ism7mqtt).
  Der Adapter enthält keine Zugangsdaten.
- Eine zur Anlage passende Parameterzuordnung für den Messwertbetrieb.
  Geräteerkennung ohne Zuordnung ist als Inventarmodus verfügbar.

Die [ausführliche Anleitung](../README.md) beschreibt den lokalen
Zertifikatsimport, die Parameterzuordnung und das unterstützte Scanprofil.

## Clientzertifikat und Eigenverantwortung

Das Projekt [ism7mqtt](https://github.com/zivillian/ism7mqtt) ist eine
Anlaufstelle für das Auffinden des benötigten Clientzertifikats. Weitere
Hintergründe stehen in dessen [Protokollbeschreibung](https://github.com/zivillian/ism7mqtt/blob/master/PROTOCOL.md).

Wolf ISM7i Local stellt weder Clientzertifikate noch private Schlüssel
bereit und lädt diese auch nicht automatisch herunter. Die Verweise auf
das externe Projekt dienen ausschließlich der Information. Jeder Anwender
ist selbst dafür verantwortlich, ein autorisiertes Zertifikat aus einer
vertrauenswürdigen Quelle zu beziehen und die Berechtigung zur Beschaffung,
Verwendung und gegebenenfalls Weitergabe zu prüfen. Der Adapterentwickler
übernimmt keine Verantwortung für Herkunft, Echtheit oder zulässige Nutzung
von Zertifikaten aus Drittquellen. Die Softwarelizenz dieses Adapters
beinhaltet keine Nutzungsrechte an fremden Zugangsdaten. Bei Unklarheiten
über die Berechtigung bitte an den Hersteller wenden. Zertifikatsdateien
und private Schlüssel niemals öffentlich teilen.

## Installation und erste Prüfung

Version 0.1.11 ist auf npm unter dem Dist-Tag `alpha` veröffentlicht.
Für dieses Release die genaue Version wie unten angegeben verwenden;
ohne Versionsangabe wählt npm `latest`, das auf eine ältere Version zeigen kann.

1. Auf dem ioBroker-Host `npm pack iobroker.wolf-local@0.1.11` ausführen
   (alternativ im Quellordner `npm pack --ignore-scripts`).
2. Das resultierende Paket mit
   `iobroker url "$PWD/iobroker.wolf-local-0.1.11.tgz"` installieren.
3. Admin über HTTPS öffnen. Unter **Verbindung** die lokale IP eintragen,
   über **Clientdatei wählen** eine autorisierte `.pfx` oder `.p12` vom PC
   auswählen (maximal 128 KiB) und bei Bedarf deren Passwort eintragen.
   Speichern und die Instanz starten.
4. **Server-Fingerabdruck abrufen** anklicken. Die Instanz prüft Servernamen
   und Laufzeit des Zertifikats an der gespeicherten privaten IPv4-Adresse.
   Sie sendet dabei kein Modulpasswort. Den vorgeschlagenen Fingerabdruck
   mit einer vertrauenswürdigen Angabe abgleichen, das Modulpasswort eintragen
   und speichern. Wer einen bestätigten Fingerabdruck oder ein vertrauenswürdig
   erhaltenes öffentliches Serverzertifikat (PEM) hat, kann es direkt eintragen.
5. Unter **Verbindung** auf **Verbindung prüfen** klicken. Der Dialog
   zeigt TLS, die ISM7-Anmeldung, die letzte Geräteerkennung und einen
   Beispielwert aus der aktuellen Lesesitzung. Er verwendet die gespeicherten
   Einstellungen der laufenden Instanz. Beim ersten Start kann der Lesewert
   noch ausstehen.
6. Unter `wolf-local.0.info` nach dem ersten vollständigen Durchlauf
   `connection`, `lastPoll`, `validPoints` und `lastError` prüfen.

Die im Admin ausgewählte Datei hat Vorrang vor dem Pfad unter **Erweitert**.
Mit **Entfernen** und anschließendem Speichern wird wieder die Datei am
lokalen Pfad verwendet. Bestehende Installationen mit gespeicherter
Zertifikatsdatei und bestätigtem Fingerabdruck können direkt weiterlaufen.
Für ältere PKCS#12-Formate nutzt der Adapter auf Linux Python 3 und OpenSSL 3.

Das Hauptgerät und die Teilnehmer am eBus antworten seriell. Im
Prioritätsmodus sind die Intervalle Zielwerte. Die Bündelgrenze ist mit
`priorityBatchLimit` einstellbar. Der Standardwert ist 12 Telegramme.
Für den ersten Test ist der normale Vollabruf voreingestellt.

## Bestehende Installation aktualisieren

Vor dem Einspielen einen ioBroker-Backupstand und das vorige Adapterpaket
bereithalten. Zertifikatsdatei, Instanzkonfiguration und Zuordnungsdatei
gehören zur Sicherung für die Wiederherstellung. Für einen Rückweg die
Instanz stoppen, das vorige Paket installieren und bei Bedarf die
gesicherten Einstellungen einspielen.

## Fehler melden

Nenne bitte die Adapterversion, ISM7i-Firmware, Betriebsart und
den relevanten Logauszug. Entferne vor dem Teilen Zugangsdaten,
Zertifikate, Gerätekennungen und persönliche Daten.


## Experimentelle Steuerung in 0.1.11

Die Sollwertkorrektur des direkten Heizkreises wurde mit 0.1.0 an der
Referenz-CHA-10 erfolgreich geschrieben und zurückgelesen. In 0.1.2
wurden alle fünf ursprünglichen Schreibprofile des direkten Heizkreises
inklusive Rückstellung bestätigt.
Mit 0.1.7 wurden 20 von 22 Profilen in beiden Heizkreisen an der Referenzanlage durch Schreiben, Rücklesen und Rückstellen bestätigt. Die Tagtemperatur wurde dort wegen des Reglertyps bzw. nicht lesbarer Sicherheitsabfrage abgelehnt. Die beiden Heizzeitprogramm-Auswahlen wurden anschließend mit 0.1.9 ebenfalls praktisch bestätigt. Die acht Kreisart-spezifischen Profile und zwei neuen Warmwasserprofile sind bisher nur in Simulationen geprüft. Sämtliche Schreibzugriffe bleiben experimentell.

| Parameter | Schreibobjekt direkt | Schreibobjekt Mischerkreis 1 |
|---|---|---|
| Temperaturanpassung (Sollwertkorrektur) | control.directHeatingCorrection | control.mixerHeatingCorrection |
| Sockeltemperatur Heizkurve | control.directCurveBase | control.mixerCurveBase |
| Startpunkt Heizkurve | control.directCurveStart | control.mixerCurveStart |
| Normaußentemperatur Heizkurve | control.directCurveOutdoor | control.mixerCurveOutdoor |
| Vorlauftemperatur Heizkurve | control.directCurveFlow | control.mixerCurveFlow |
| Sparfaktor | control.directSavingsFactor | control.mixerSavingsFactor |
| Winter/Sommer Umschaltung | control.directSummerThreshold | control.mixerSummerThreshold |
| ECO/ABS | control.directEcoAbs | control.mixerEcoAbs |
| Raumeinfluss (0 aus, 1 ein) | control.directRoomInfluence | control.mixerRoomInfluence |
| Programmwahl (0 Standby, 1 Auto, 2 Permanent, 3 Sparen) | control.directProgram | control.mixerProgram |
| Zeitprogramm Heizen (Auswahl 1, 2 oder 3) | control.directScheduleProgram | control.mixerScheduleProgram |
| Programmwahl Heizen/Kühlen (0–6) | control.directCombinedProgram | control.mixerCombinedProgram |
| Programmwahl nur Kühlen (0–2) | control.directCoolingProgram | control.mixerCoolingProgram |
| Zeitprogramm Kühlen (1–3) | control.directCoolingScheduleProgram | control.mixerCoolingScheduleProgram |
| Raumeinfluss Kühlen (0/1) | control.directCoolingRoomInfluence | control.mixerCoolingRoomInfluence |
| Tagtemperatur (nur Reglertyp 3) | control.directDayTemperature | control.mixerDayTemperature |

Alle IDs liegen unter `wolf-local.0`. Normale Messobjekte sind schreibgeschützt.
Die [README-Parametertabelle](../README.md#experimental-writable-parameters-0110)
listet die PTIDs, Wertebereiche und Schritte. Die XML-Wertebereiche sind
keine Empfehlung für die zulässige Temperatur einer konkreten Anlage.

Im Tab Steuerung gibt es nur noch **Alle unterstützten Schreibparameter
zentral freigeben**. Die zentrale Freigabe aus 0.1.2 gilt für die neuen
eindeutig zugeordneten Profile; es gibt keine zusätzlichen Freigaben.
Ohne frischen Schreibauftrag wird kein Wert verändert. Bekannte Zuordnungen sind direkter Heizkreis 0x35/0x30 und
logischer Mischerkreis 1 0x85/0x85. Die Adresse stammt aus der exportierten
Anlagenkonfiguration; 0x80 wurde vom ISM7i explizit abgewiesen.
Das physische MM 0x51 ist nicht die
Schreibadresse. Abweichende explizite Zuordnungen blockieren den jeweiligen
Schreibzugriff; es werden keine beliebigen Adressen geraten.

### Automatische Adresszuordnung (0.1.7)

Aus der live erkannten physischen Geräteliste bestimmt der Adapter
die Adressen bekannter Referenzgeräte (CHA, BM-2, MM und logische
Heizkreise) automatisch anhand bestätigter Zuordnungsregeln.
Die Systemkonfiguration enthält keine universelle Schreibadresstabelle.
Unbekannte Geräte und weitere logische Kreise werden nicht für
Schreibzugriffe freigegeben; keine Probe-Schreibtelegramme.
Unter `info.addresses` stehen die Lese-/Schreibadressen, die Quelle,
die physischen Voraussetzungen, Status und Begründung.
`info.addressStatus` meldet den Gesamtstatus. Der Admin-Verbindungstest
zeigt die Zuordnungen ebenfalls an. `info.writeProfiles.enabled`
erfordert nun auch eine aktuelle aufgelöste Adresse; `mappingEnabled`
zeigt die statische Eignung des Mappings.
Nach Verbindungsverlust werden die Adressen verworfen und bei der
neuen Sitzung erneut ermittelt. Vor jedem Schreibauftrag wird die
Geräteliste erneut live abgefragt. Schlägt die Erkennung fehl, bleiben
Lesewerte verfügbar, Schreibzugriffe sind bis zur erneuten erfolgreichen
Erkennung gesperrt (im normalen Lesemodus nach Neustart erneut versuchen).
0.1.8 und 0.1.9 ergänzen nur exakt definierte Profile an den bekannten Adressen, keine weiteren Geräte.

Alle vier Heizkurvenwerte werden vor dem Schreiben gelesen und geprüft,
höchstens 1 °C pro Auftrag, anschließend werden erneut alle vier Werte
gelesen. Ohne bestätigte Obergrenze ist die aktuell gelesene
Heizkurven-Vorlauftemperatur die Obergrenze; Erhöhungen darüber werden
abgewiesen. Unter Erweitert kann optional eine für die konkrete Anlage
bestätigte Obergrenze eingetragen werden (0 = aktuelle gelesene Temperatur).
Das ist keine weitere Freigabe. Keine automatische Wiederholung.
Bei unbestätigtem Ergebnis am BM-2 nachsehen.

Bei einem nicht lesbaren Pflichtwert wird der Schreibauftrag abgewiesen.
Beim Mischerkreis ist ein nicht verfügbarer Reglertyp gemäß PTID 360050
zulässig, wenn zwei vollständige Live-Abfragen eine eindeutig zugeordnete
TO-Antwort oder die am Referenzgerät beobachtete ER-Antwort ohne
Nutzdaten ausschließlich für Bus 0x85 / Telegramm 5266 liefern. Alle Pflichtwerte und die
Betriebsart müssen lesbar sein; Verbindungsfehler, andere Fehlerantworten
oder fehlende Zuordnung werden nicht akzeptiert. Dieser Schreibpfad wurde in 0.1.7 an der Referenzanlage bestätigt.
Die Tagtemperatur erfordert zusätzlich den aktuell gelesenen Reglertyp 3. Herstellerbedingungen
C_3175/C_3204/C_3094/C_3099/C_3180/C_3216 sind nicht ausgewertet. Nur am BM-2 selbst
verfügbare Parameter freigeben. Keine Änderung von Sicherheitseinstellungen
oder Umgehung des Fachhandwerkerzugangs. Nur die Auswahl eines vorhandenen Heizzeitprogramms 1–3 ist möglich, nicht die Bearbeitung der Schaltzeiten. Die Auswahl kann die Heizzeiten verändern; nur am BM-2 konfigurierte und verfügbare Programme auswählen. Weitere Reglertypen, Kühlkurven und Kühltemperaturgrenzen, Warmwassertemperaturen sowie Fachhandwerker-
und Schutzparameter bleiben schreibgeschützt. `info.writeProfiles` zeigt konfigurationsseitige
Freigaben, `info.writeStatus` und `info.lastWriteError` die Ergebnisse.

### Zusätzliche Heiz-/Kühlvarianten ab 0.1.9

Die vier zusätzlichen Profile je Kreis erfordern eine live lesbare tatsächliche
Kreisart (Info 9024, nicht die konfigurierbare Kreisart 9005).
Kombinierte Programmwahl nur bei 1 (Heizen + Kühlen), reine Kühlprogrammwahl
nur bei 2 (Kühlen), Kühl-Zeitprogramm und Kühl-Raumeinfluss bei 1 oder 2.
Bei 0 (Heizen), fehlender oder unbekannter Kreisart wird nicht geschrieben.
Die Kreisart wird nach dem Schreiben erneut geprüft. Auswahllisten sind
ganzzahlig, die Werte stehen in der Parametertabelle bzw. Objekt-Metadaten.
Die zentralen Schreibfreigaben gelten weiterhin; Hersteller-Entfernungsbedingungen
sind nicht vollständig ausgewertet. Nur am BM-2 tatsächlich verfügbare
Bedienfunktionen verwenden. Keine Umschaltung der konfigurierten Kreisart.

### Fachmann-Anmeldung

Weitere Fachmann-Schreibparameter bleiben gesperrt. Das bekannte lokale
ISM7-Protokoll bestätigt nur das Gerätepasswort, keine separate WOLF-Fachmann-
Anmeldung. Der neue Tab „Fachmann“ sowie `info.expertAccess=false` und
`info.expertAccessStatus` zeigen dies an. Ein Passwort wird erst erfasst,
wenn eine echte Prüfung durch die Anlage implementiert ist. Die bisherigen
34 expliziten Schreibprofile bleiben unverändert, auch wenn manche im
Hersteller-XML als Fachmann markiert sind. Für zukünftige zusätzliche
Profile ist eine bestätigte Fachmann-Sitzung erforderlich; Schutzparameter
werden dadurch nicht pauschal freigegeben.

### Schreibkatalog auswerten (nur lesend)

Mit lokal vorhandenen XML-Templates können alle Referenzen der sechs
bekannten Gerätetemplates einschließlich Fachhandwerkerflag, Herstellerbedingungen,
Konverter und bestehendem Schreibprofil inventarisiert werden:

```bash
python3 tools/audit-write-catalog.py /pfad/zu/xml-templates > write-catalog.json
```

Die Auswertung sendet keine Telegramme und aktiviert keine Datenpunkte.
Fehlende ExpertOnly-Attribute bedeuten laut ursprünglicher C#-Definition
Fachmann. Der Bericht kennzeichnet nun diese Vorgabe, mögliche Telegramm-
Kollisionen über Gerätegruppen hinweg und offene Herstellerbedingungen.
Mit `--summary` werden die Gesamtzahlen und ausgewählte Komfortparameter
für die weitere manuelle Prüfung angezeigt.
Kandidaten mit nicht eindeutig prüfbaren Bedingungen, Schaltzeiten,
unbekannten Varianten, Schutz-/Fachhandwerkerfunktionen oder weiteren
Geräten bleiben bis zur gesonderten Prüfung ohne Schreibprofil.

### Warmwasser-Benutzerfunktionen ab 0.1.10

| Parameter | Schreibobjekt | Werte |
|---|---|---|
| 1x Warmwasser | control.bmHotWaterOnce | 0 Aus, 1 Ein |
| Zirkulationszeitprogramm | control.bmCirculationSchedule | 1, 2, 3 |

Die Funktionen verwenden BM-2 0x35/0x30. Neben dem passenden Zielmapping
müssen die CHA und das BM-2 live eindeutig erkannt werden; erforderlich sind
PTID 270062 / Info 12435 (Warmwasser vorhanden, exakt 1 als restriktive,
noch nicht praktisch bestätigte Annahme) sowie PTID 220138 / Info 10923 Bit 8
(direktes Warmwasser, Steuerquelle BM-2 = 0, nicht SmartHome).
Beide Sicherheitswerte werden vor und nach jedem Schreibauftrag gelesen.
Keine automatische Wiederholung bei unbestätigter Antwort. Die Bedingungen
C_2894/C_2897/C_3276 sind nicht ausgewertet. Nur am BM-2 tatsächlich
verfügbare Benutzerfunktionen verwenden. Die zentrale Freigabe gilt
weiterhin; die Anzeige der Mappingfreigabe ersetzt nicht die Live-Prüfung.
Die Referenzanlage hat keine Warmwasserbereitung; Hardwaretest offen.
Es werden weder Warmwassertemperaturen noch Legionellen-/Schutz-,
Zusatzheizungs- oder Fachhandwerkerparameter verändert.

### Einzelne Schaltzeiten

Die Konverter Timeprog03F1/Timeprog sind im zugrunde liegenden Projekt
nicht zum Lesen/Schreiben implementiert. Die Katalogauswertung meldet
`timetable-format-unverified` und zeigt die vorhandenen Tag-/Programm-/
Kreis-Metadaten an. Keine geratenen Telegramme, keine Bearbeitung
einzelner Schaltzeiten. Hier fehlen verifizierte Protokolldaten.
