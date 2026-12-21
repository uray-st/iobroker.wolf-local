# Wolf ISM7i Local einrichten

Der Adapter liest Messwerte direkt über das WOLF ISM7i und stellt sie in
ioBroker unter `wolf-local.0` bereit. Getestet ist Version 0.0.8 an einer
CHA-10 mit ISM7i, BM-2 und Mischermodul. Bei einem vollständigen Durchlauf
waren dort 458 von 466 konfigurierten Punkten lesbar.

## Voraussetzungen

- Eine laufende ioBroker-Installation mit Node.js 22 ab 22.19 oder Node.js 24. Empfohlen ist Node.js 24.
- Die lokale Adresse des ISM7i und die Zugangsdaten für das Modul.
- Ein für den Zugriff autorisiertes PKCS#12-Clientzertifikat und der
  unabhängig bestätigte SHA-256-Fingerabdruck des ISM7i-Serverzertifikats.
- Eine zur Anlage passende Parameterzuordnung für den Messwertbetrieb.
  Geräteerkennung ohne Zuordnung ist als Inventarmodus verfügbar.

Die [ausführliche Anleitung](../README.md) beschreibt den lokalen
Zertifikatsimport, die Parameterzuordnung und das unterstützte Scanprofil.

## Installation und erste Prüfung

1. Im Quellordner `npm pack --ignore-scripts` ausführen.
2. Das resultierende Paket auf dem ioBroker-Host mit
   `iobroker url /absoluter/pfad/iobroker.wolf-local-0.0.8.tgz` installieren.
3. In der Instanzkonfiguration die IP des eigenen ISM7i, Zertifikat,
   bestätigten Fingerabdruck und Zugangsdaten eintragen.
4. Eine passende Zuordnungsdatei auswählen und die Instanz starten.
5. Unter `wolf-local.0.info` nach dem ersten vollständigen Durchlauf
   `connection`, `lastPoll`, `validPoints` und `lastError` prüfen.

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
