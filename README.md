# Wolf ISM7i Local – ioBroker.wolf-local 0.2.0-beta.4

Local, read-only by default WOLF ISM7i integration for ioBroker. This is a
**beta candidate**, not a stable release. The reference installation is a
CHA-10 with ISM7i, BM-2 and MM. The preceding alpha was reported stable for
seven days on the reference installation; this beta itself requires a new
hardware/GUI acceptance test. No cloud API or external service is required
for normal data reading.

[Deutsche Einrichtung](docs/DE.md) · [Beta test plan](docs/BETA-TESTPLAN.md) ·
[Changelog](CHANGELOG.md)

## Supported functionality

- Local mutually authenticated TLS with independently confirmed server pin.
- Existing mapping IDs, scaling and state history settings retained.
- Inventory, serial pulls, optional push (with pull fallback), and priority polling.
- Bounded read-only candidate scan for the exact known CHA/BM-2/MM topology.
- Admin tabs for connection, parameter setup, advanced options, write permissions,
  locked installer access, and sanitized support report.
- 34 explicit potential write profiles; 22 reference-hardware-confirmed,
  12 unconfirmed. Both groups are separately disabled by default; former alpha
  `enableWriteAll` is ignored. Hardware confirmation refers to one installation,
  not universal support, and every live precondition still applies.
- No arbitrary writes, installer login, safety setting writes, or individual
  timetable slots. No proprietary XML tables, certificate or private key bundled.

## Install from a local beta package

The published alpha 0.1.11 remains available under its exact npm version. Use Node.js 22.19+ (22.x) or 24.x. The Admin must support the JSON-Config
custom web components used in the existing certificate import (JSON-Config
10.1.24 or newer recommended; see the [upstream JSON-Config changelog](https://www.iobroker.com/docs/dev/adapterjsonconfig.md); this is not the Admin version number). The actual Admin browser integration remains
a beta acceptance item. On Linux, older PKCS#12 files may need Python 3 and
OpenSSL 3.

Before upgrading, keep the old adapter package and an ioBroker backup including
instance configuration, certificate, mapping and scan files. Stop the instance.
On the ioBroker host, from the folder containing the package:

```bash
iobroker url "$PWD/iobroker.wolf-local-0.2.0-beta.4.tgz"
```

From source, run `npm ci --ignore-scripts`, `npm test` and
`npm pack --ignore-scripts`. Do not assume the beta is already published on npm.
The release workflow can publish a GitHub prerelease and optionally npm's
`beta` tag; it never changes the `latest` tag.

## Admin setup (read-only first)

1. Under Connection, enter the individual ISM7 IP or click the network
   search. Leave the search network empty for automatic private /24 detection
   on the ioBroker host; if multiple interfaces are ambiguous, enter the
   desired private /24 manually (unsaved form input is accepted). Stop other
   ISM7 clients before scanning. The adapter leaves its own active session
   intact, skips the configured and connected endpoints, and defers reconnects
   during discovery. TCP candidates on the configured port (default 9092)
   appear in the editable IP dropdown. Select the intended address and save.
   Candidates are not confirmed identities. The trusted pin is not changed;
   a different device must be independently verified before trusting it.
2. Select your authorized PFX/P12 file and its passphrase, save and start.
   Request the server fingerprint at the saved endpoint; confirm it independently
   before saving it with the module password. Connection test uses the running
   instance, not unsaved form inputs.
3. Under Parameters, upload your authorized mapping.json (1–2000 points,
   max 2 MiB) or enter an existing local file path. Uploaded JSON takes
   precedence. Without a mapping, inventory-only mode sends no ordinary pulls.
4. For the known reference topology only, optionally upload an authorized
   catalog.json or enter its path, enable the read-only scan, save and restart.
   The scan probes small bundles serially and stores progress. Check
   `info.scanStatus` and `info.scanRemaining`. After completion click the
   review button to stage previously configured points plus only verified-readable
   additions into the Admin form. Review the point count, save to activate and
   restart; autoScan is staged off. Original files are not changed. A new
   scan against a different baseline requires archiving its old scan files.
5. Check `info.connection`, `info.validPoints`, `info.lastPoll` and
   `info.lastError`. Retained values are not proof of freshness; inspect
   `info.pointFreshness`, `info.stalePoints` and `info.unavailableList`.

The catalog can be created offline from lawfully obtained vendor templates
with `python3 tools/build-catalog.py TEMPLATE_DIR OUTPUT.json`. This is not
a universal driver and not an automatic generator for other device families.
The catalog and mapping are user-provided; the adapter cannot supply the
vendor certificate or definitions. Do not share private keys or credentials.
No certificate is downloaded and no authorization to obtain or distribute one
is implied. Never expose the ISM7 port to the internet.

## Instance files and migration

Empty paths use /opt/iobroker/iobroker-data/wolf-local for instance 0 and
/opt/iobroker/iobroker-data/wolf-local.N for instance N > 0. Existing explicit
input paths are respected, including those from alpha. The two mutable scan
files are kept in the corresponding instance directory. Do not set input
paths to scan-output filenames; access from multiple separate physical gateways
should use independent files and credentials. Do not connect multiple instances
to the same ISM7; it supports one client connection.

A stored Admin upload wins over the local input path. Removals from the form
do not delete local files. Existing alpha state IDs are not deleted or renamed.
New write consent is required after upgrading; old pending commands are not
replayed. To roll back, stop the instance, reinstall the previous tarball,
restore its saved settings (including the old mapping and certificate as needed)
and start the same instance.

## Write safety

Both write toggles are off by default. The confirmed group contains the 11
reference-tested commands for each of the direct and mixer 1 circuits:
correction, four curve points, savings factor, summer threshold, ECO/ABS,
room influence, operating program, and heating schedule selection. The
experimental group contains both day-temperature commands, eight cooling/
combined variants and two BM-2 water commands. Day-temperature was rejected
on the reference hardware; the ten other profiles have simulations only.
No future profile inherits permission automatically.

The detailed PTIDs, constraints, enum values, topology and unresolved vendor
conditions are preserved in [historical technical reference](docs/ALPHA-REFERENCE.md);
its installation instructions and old one-switch authorization description
are superseded by this README. Fixed profile IDs remain unchanged. Actual
writes require fresh inventory, exact target mapping, valid live conditions,
one current command and readback. No automatic retry of an uncertain write.
Heating-curve limits remain installation-specific; do not treat XML ranges as
safe recommendations. Further installer and protection parameters remain locked.

## Calculated energy and COP

The read-only `calculated` channel (Berechnete Werte) is created automatically
for each instance. For the verified CHA mapping it uses the two existing power
states `CHA_0x8.Aktuelle_Sekundaerleistung` and
`CHA_0x8.Leistungsaufnahme_(WP___EHZ)` (kW). COP is thermal/electrical power
for valid fresh samples; low electric power (<0.3 kW) or non-positive heat has
no heating COP. Energy integration uses elapsed time between valid updates
(up to three minutes); negative thermal power during defrost counts as net
heat. Missing/stale data, restart and disconnection gaps are not extrapolated.

When the exact CHA daily hardware registers
`Erzeugte_Waermemenge_aktueller_Tag` and `Verbrauch_aktueller_Tag` both provide
positive valid kWh data, they anchor the day totals as a pair; only
the calculated tail after the last advance is added. If either counter is
missing, zero or invalid, both energy figures fall back to the same period
of power integration. Never divide a full-day hardware heat value by partial-day
electricity. An unexpected decrease disables hardware selection for that day.
Existing beta.3 daily archives retain both integrations and are recalculated
without resetting or deleting them. The
source states describe each current day. No unverified monthly/total hardware
register is guessed. Missing inputs show null rather than a fabricated AZ.

The channel contains daily, yesterday, previous day, calendar week (Monday),
last seven completed days, month, heating season (July 1 through June 30),
and lifetime-since-recording totals. Each period includes electrical and
thermal kWh and the ratio of summed heat to summed electricity, not averaged
instantaneous COP. Dates follow the ioBroker host's time zone, shown under
`calculated.Zeitzone`. Missing calendar days are not filled. Certified
meter accuracy is not claimed.

Energy archive: `energy-accounting.json` in the instance-specific data
directory. Atomic checkpoints at most once per minute and on orderly
adapter unload; abrupt power loss may lose the last minute of estimated
energy. The exact known hardware daily counters can later reconcile today's
total. Up to 400 daily buckets are retained; older values become part of the
lifetime total. July 1 is a non-destructive calendar boundary. Protect the file
with normal backups; a corrupt file is not silently replaced or reset.
Do not expect historic totals from before this adapter version, except a
positive hardware counter may provide energy already recorded today.
Existing JavaScript script history is not automatically imported.

## Support and verification

In Admin → Diagnosis create the sanitized report, then copy
`info.supportReport` as JSON. It contains aggregate counters, mode, categorized
connection error, numeric model/firmware and unavailable PTIDs (where known),
not addresses of the host, raw logs, credentials, certificate, custom state IDs
or measured values. Review it before sharing. Add adapter/controller/Admin
versions and a redacted log excerpt if necessary.

```bash
npm test
python3 test/cert_setup_test.py
python3 test/generator_test.py
python3 test/catalog_test.py
npm pack --ignore-scripts
```

CI builds on Node.js 22.19 and 24, with separate dependency audit, secret scan
and package checks. Live installation and real external hardware acceptance
are listed in the [test plan](docs/BETA-TESTPLAN.md).

GPL-3.0-only. Protocol and converter semantics are based on
[zivillian/ism7mqtt](https://github.com/zivillian/ism7mqtt); see the historical
reference for pinned template provenance.
