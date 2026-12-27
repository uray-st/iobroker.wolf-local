# Wolf ISM7i Local — ioBroker.wolf-local 0.1.11 (Experimental)

An experimental, read-only by default ioBroker adapter for local WOLF ISM7 communication,
implemented in Node.js. See the [German setup guide](docs/DE.md) for a
short installation and verification checklist.

Tested on a WOLF CHA-10 with ISM7i, BM-2 and MM. The first complete real-world
run of 0.0.8 reported 458 valid points out of 466 configured points, using
priority mode with a 12-telegram bundle limit. Update intervals remain targets
and depend on the response time of the installed devices.

## Features
- Same state IDs, scaling and mapping as 0.0.2. The mapping is not rewritten or deleted. Credentials, certificate, existing state history settings and other instances are unchanged by this update.
- Native system configuration request (type 2/3) using the existing authenticated TLS session's login SID. Reports bus addresses, device IDs, software revisions and configuration codes under `info.devices` (JSON), `info.deviceCount`, `info.discoveryStatus`. Matches existing mapped groups by bus address only. The inventory does **not** yet infer all installed parameter templates/conditions; the existing mapping.json remains required for parameter values (or use manual points). If the mapping file is missing on a fresh install and discovery is enabled, the adapter starts in inventory-only mode, sends no parameter pulls, and reports `info.mode=inventory-only`. Once a valid mapping is provided, restart the instance. No new speculative telegrams or automatic state deletion.
- Initial serial read of all configured points, then serial push subscriptions for proven readable points, max 20 distinct telegrams in each bundle. Default requested push interval 15 seconds (configurable 10–60); actual timing is firmware-dependent. Push and pull responses are dispatched by their bundle ID; incomplete multiword push messages do not overwrite counters. A full pull is still performed at the configured 30–300-second interval (60 s by default), for reconciliation and points without complete push messages.
- If discovery is unsupported, the previous mapping remains. If the device refuses push, times out, disconnects, or stops providing valid push values, subscriptions are discarded and the adapter falls back to pull until restarted (or a bounded, opt-in retry). No automatic retries of failed credentials or fingerprints. Only one TLS connection is used.
- Diagnostics `info.pushActive` (subscriptions acknowledged), `info.pushBundles`, `info.pushStatus`, `info.pushUpdates` (valid push messages including initial subscription responses), `info.lastPush` (timestamp), `info.unavailableList` (JSON state IDs), `info.lastPoll`, `info.lastError` and previous health states. Acknowledged subscriptions alone are not proof of sustained updates.
- Admin config adds discovery and push switches, requested push interval, explicit i18n property. Existing configuration remains. No heating control/write messages unless the experimental write profile is explicitly enabled.

## Experimental writable parameters (0.1.11)

Read-only by default. The separate command states below are the only supported
writes; ordinary measurement states remain read-only. Definitions are based
on the XML templates and protocol of [zivillian/ism7mqtt](https://github.com/zivillian/ism7mqtt)
(GPL-3.0). Direct heating correction was confirmed on a real CHA-10 with
ISM7i in 0.1.0. Direct curve base was confirmed on the reference CHA-10
in 0.1.2 (34 → 33 → 34 °C). All five original direct circuit profiles
were subsequently confirmed, including restoration of original settings. The
reference installation subsequently confirmed 20 of the 22 profiles in 0.1.7 (actual writes, readback and restoration on both circuits). Day-temperature commands were correctly rejected on that installation; they remain unverified. All write access is experimental. 0.1.8 adds two heating schedule selectors; both were subsequently confirmed with restoration on the reference installation running 0.1.9. 0.1.9 adds eight circuit-type-specific heating/cooling profile variants. 0.1.10 adds two BM-2 hot-water user functions. These latter ten profiles have been simulation-tested only.

| Parameter | Direct heating circuit: command / PTID | Mixing circuit 1: command / PTID | XML range / step |
|---|---|---|---|
| Temperature adjustment (setpoint correction) | `control.directHeatingCorrection` / 340028 | `control.mixerHeatingCorrection` / 360050 | -4 to +4 / 0.5 |
| Heating curve base temperature | `control.directCurveBase` / 340012 | `control.mixerCurveBase` / 360012 | 10–60 °C / 1 °C |
| Heating curve start point | `control.directCurveStart` / 340013 | `control.mixerCurveStart` / 360013 | 0–40 °C / 1 °C |
| Design outdoor temperature | `control.directCurveOutdoor` / 340014 | `control.mixerCurveOutdoor` / 360014 | -25–0 °C / 1 °C |
| Design flow temperature | `control.directCurveFlow` / 340015 | `control.mixerCurveFlow` / 360015 | 25–90 °C / 1 °C |
| Savings factor | `control.directSavingsFactor` / 340006 | `control.mixerSavingsFactor` / 360006 | 0–10 / 0.5 |
| Winter/summer threshold | `control.directSummerThreshold` / 340007 | `control.mixerSummerThreshold` / 360007 | 0–40 °C / 0.5 °C |
| ECO/ABS | `control.directEcoAbs` / 340008 | `control.mixerEcoAbs` / 360008 | -10–40 °C / 0.5 °C |
| Room influence | `control.directRoomInfluence` / 340010 | `control.mixerRoomInfluence` / 360010 | 0 off, 1 on |
| Operating program | `control.directProgram` / 340030 | `control.mixerProgram` / 360065 | 0 standby, 1 auto, 2 permanent, 3 saving |
| Heating schedule selection (not time slots) | `control.directScheduleProgram` / 340016 | `control.mixerScheduleProgram` / 360016 | 1, 2, 3 (integer) |
| Combined heating/cooling operating program | `control.directCombinedProgram` / 340047 | `control.mixerCombinedProgram` / 360134 | 0–6, integer; see enum |
| Cooling-only operating program | `control.directCoolingProgram` / 340048 | `control.mixerCoolingProgram` / 360135 | 0–2, integer; see enum |
| Cooling schedule selection | `control.directCoolingScheduleProgram` / 340059 | `control.mixerCoolingScheduleProgram` / 360151 | 1, 2, 3 |
| Cooling room influence | `control.directCoolingRoomInfluence` / 340050 | `control.mixerCoolingRoomInfluence` / 360136 | 0 off, 1 on |
| Day temperature (controller type 3 only) | `control.directDayTemperature` / 340040 | `control.mixerDayTemperature` / 360084 | 5–30 °C / 0.5 °C |

These XML ranges are **not recommendations or safe values for any installation**.
Only use parameters available in your own BM-2 user interface and settings
confirmed for your heating system. Vendor removal conditions C_3175, C_3204,
C_3094, C_3099, C_3180 and C_3216 are not evaluated. Other variant-specific vendor removal conditions are not evaluated.
Only the explicit PTIDs above are supported, and day temperature requires
a live controller type of 3; other day-temperature variants are not inferred.
Several operating settings were unavailable on the reference installation;
any failed live reading prevents a write. The adapter does not bypass
installer access, send an expert login or change protective limits.

### One central enable switch (since 0.1.2)

In Admin → Steuerung (experimentell), choose **Alle unterstützten
Schreibparameter zentral freigeben**. The new global setting defaults to off,
including on upgrade from 0.1.0/0.1.1; explicitly enable it once after that
upgrade. An existing central opt-in from 0.1.2 also covers the new exact
profiles in 0.1.3. No value is sent without a fresh numeric command.
Old per-circuit checkboxes are not used. No separate address entry
is required for the fixed, known profiles:
direct 0x35/0x30 and logical mixer 1 0x85/0x85 (physical MM 0x51).
The latter address is from the reference installation’s exported configuration;
0x80 was explicitly rejected by that ISM7i and is no longer allowed.
A conflicting obsolete explicit address must be corrected before writing.
The adapter verifies exact PTID/telegram/scale mapping and rediscovers the
physical devices before writing. A conflicting existing explicit write
address blocks the affected profile; arbitrary addresses are not inferred.

### Automatic address resolution (0.1.7)

The ISM7i system configuration reports physical device addresses and IDs, not
a universal read/write address table. The adapter now resolves reference
CHA / BM-2 / MM and logical circuit addresses from known topology rules and
live inventory, automatically, without sending probe writes. See
`info.addresses` (including source, physical dependencies, status and reason)
and `info.addressStatus`. The Admin connection test shows the resolved
routes. `info.writeProfiles.enabled` additionally requires a live resolved
route; `mappingEnabled` reports static mapping eligibility.
Missing, duplicate, occupied or contradictory routes block the relevant
control. A new successful session refreshes addresses; fresh discovery is
also required immediately before a write. If discovery fails, reading
can continue, but writing stays blocked until a successful discovery
(on normal read mode, restart to retry failed discovery).
This is a reference-topology resolver, not a universal WOLF address mapping:
unknown devices and further logical circuits are not enabled for writing.
0.1.7 introduced no new write profiles; subsequent releases add only exact profiles on known routes.
Device discovery, matching mapping, disabled scan and healthy authenticated
session are required. Push is disabled while writing is enabled.
For mixer 1 only, XML PTID 360050 accepts a null controller type. When this
info number returns a uniquely matched TO response or the empirically
observed data-less ER for exactly bus 0x85 / info 5266, in two successful
live read bundles, the adapter accepts the missing controller type for profiles
without a concrete controller requirement. All target, mode and mandatory
curve values must still be readable. Missing/mismatched responses, other
ERs, BU, connection errors and day-temperature writes with null are rejected.
The ER response and mixer write path have been verified on the reference ISM7i in 0.1.7.

Heating curves still require all four live readings and valid geometry.
Each change is limited to 1 °C. With no previously confirmed limit, the
currently read design flow temperature is the maximum: changing other
curve parameters or lowering flow is possible, but raising flow above
that limit is blocked. Advanced settings offer optional, installation-
specific confirmed flow limits for each circuit; 0 means automatic
current-flow ceiling, not a second write permission. Never change system
safety limits to enable writes.

Use a fresh numeric command with ack=false, e.g.
`wolf-local.0.control.directHeatingCorrection`. Commands run serially with
reads. Fresh inventory and operating conditions are checked, and exactly
one write is attempted; a fresh readback is required for confirmation.
The command state is cleared to null. See `info.writeProfiles` for
configured eligibility (not proof of live readability), `info.writeStatus`,
`info.lastWriteCommand`, `info.lastWriteError` and `info.lastWrite`.
If the outcome is uncertain, check the device before another command.
No automatic retries, no changes to historical recording. Enumerated commands expose their numeric choices in the object metadata;
read IDs end in `.value` when the mapping has enum text. Only the selection of an existing heating or cooling schedule (1–3) is supported; editing time slots, other regulator variants, cooling curves, cooling temperature limits, hot-water temperature/installer settings and safety parameters
remain read-only pending separate verification. Schedule selection may change the heating periods; only use schedules already configured and visible in the BM-2 user menu. The new selectors require the exact matching enum mapping, live readback and the existing safety checks. Source: [pinned XML templates](https://github.com/zivillian/ism7mqtt/tree/79918120c53bd6d4e092af227263dbb3367d64d4/src/ism7mqtt/Resources), PTIDs 340016 and 360016, US telegram 10159; both are non-expert parameters in device.xml. No vendor tables are bundled.

### Circuit-type-specific profiles (0.1.9)

The four additional profiles per circuit require exact enum mapping and a live read
of the **effective** circuit type (read-only telegram 9024, not the configured
type 9005): 1 = heating + cooling, 2 = cooling only. CombinedProgram is
only allowed for type 1, CoolingProgram only for type 2; CoolingScheduleProgram
and CoolingRoomInfluence require type 1 or 2. Missing or unknown type, heating-only
type 0, or changed type at readback blocks or leaves the outcome uncertain.
The wire enum for combined operation is 0 standby, 1 auto, 2 auto heating,
3 auto cooling, 4 permanent, 5 permanent cooling, 6 saving. For cooling-only
operation it is 0 standby, 1 auto, 2 permanent cooling. The new profiles
do not enable cooling on a heating-only installation and never write
the circuit type or cooling curves. Only use controls visible in the BM-2
for the actual installation. The relevant vendor removal conditions
C_3177/C_3178/C_3179/C_3181/C_3213/C_3214/C_3215/C_3217 are not fully evaluated.
The global opt-in also covers these profiles when exact mapping and live
checks permit them; `info.writeProfiles.requiredCircuitTypes` describes
the additional precondition, not proof it is currently met.

### BM-2 hot-water user commands (0.1.10)

| Command | PTID / info number | Values |
|---|---|---|
| `control.bmHotWaterOnce` | 220042 / 10117 | 0 off, 1 on |
| `control.bmCirculationSchedule` | 220019 / 10157 | 1, 2, 3 |

These are explicit BM-2 user controls, not changes to temperature or protective
settings. The first invokes the existing one-time hot-water function at the
device's configured setpoint, the second selects an existing circulation schedule.
Both use 0x35 read / 0x30 write and require unique live CHA and BM-2 devices, exact
target and two safety mappings: CHA PTID 270062, info 12435 (hot-water presence),
and BM-2 PTID 220138, info 10923 bit 8 (direct hot-water control source).
Before and after the write, require a valid presence value of exactly 1
(conservative assumption pending hardware verification) and control source 0
(BM-2, not SmartHome). An absent, unknown or mismatched value rejects the command;
a post-write failure is uncertain and is never automatically retried.
The XML removal conditions C_2894/C_2897/C_3276 are not evaluated.
Only issue a command if that function is actually available on the BM-2.
The global opt-in applies, but route/mapping eligibility is not proof of
current hot-water presence. No automatic water heating and no write access
to hot-water temperatures, auxiliary heating, anti-legionella, protection,
or installation parameters. Both new controls are simulation-tested only;
the reference installation has no hot-water production.

### Individual timetable slots

The upstream [Timeprog03F1 converter](https://github.com/zivillian/ism7mqtt/blob/79918120c53bd6d4e092af227263dbb3367d64d4/src/ism7mqtt/ISM7/Xml/Timeprog03F1ConverterTemplate.cs)
and [Timeprog converter](https://github.com/zivillian/ism7mqtt/blob/79918120c53bd6d4e092af227263dbb3367d64d4/src/ism7mqtt/ISM7/Xml/TimeprogConverterTemplate.cs)
do not implement value decoding or writing. The offline audit now marks
these references as `timetable-format-unverified` and lists available
day/program/type/circuit metadata. This is diagnostic information, not
decoded switching times. Individual timetable slots cannot yet be read
or written by this adapter; no guessed telegrams are sent.

### Installer (Fachmann) authentication

Additional installer write access is locked. The known ISM7 direct login only
authenticates the gateway password; no separate device-verified WOLF installer
login has been established. The Fachmann Admin tab and read-only
`info.expertAccess=false` / `info.expertAccessStatus` report this limitation.
No installer password is collected or compared with a built-in value. A future
implementation must verify the manufacturer's authentication on the device and
bind the authorization to the live session. It must still enforce exact per-profile
conditions, topology, value limits and readback. The existing 34 explicit
profiles and read-only measurement states remain unchanged; some of those
established profiles are marked expert by the vendor XML.

### Offline write-candidate audit

For the six reference templates (ISM, CHA, BM-2, MM, direct and mixer 1),
the new tool lists every parameter reference and its XML conditions,
converter, expert flag and implemented profile, if any:

```bash
python3 tools/audit-write-catalog.py /path/to/local/xml-templates > write-catalog.json
```

The report never sends requests to a heater and does not change any mapping or
write permission. An XML candidate is not an enabled command. Since
[ParameterReference.cs](https://github.com/zivillian/ism7mqtt/blob/79918120c53bd6d4e092af227263dbb3367d64d4/src/ism7mqtt/ISM7/Xml/ParameterReference.cs)
defaults omitted ExpertOnly to true, the audit now marks those references
accordingly. It flags potential aliases sharing a reference write bus and info
number, reports unresolved conditions and provides a compact `--summary`
view with a manual comfort shortlist. Alias detection is advisory, not a proof
of equivalence. Unsupported
multiword/time slots, unknown or ambiguous variants, conditional/unknown
read-only status, expert settings, additional device families, and
protective parameters require separate verification and are not automatically
enabled. No vendor tables or credentials are bundled.

## Installation and verification

Version 0.1.11 is published to npm under the `alpha` dist-tag. For this release, install the exact version on the ioBroker host as shown below. An unqualified npm install selects `latest`, which may point to an older release:

```bash
npm pack iobroker.wolf-local@0.1.11
iobroker url "$PWD/iobroker.wolf-local-0.1.11.tgz"
```

For installation from source:

1. Build the package with `npm pack --ignore-scripts` in this source directory.
2. On the ioBroker host, install the resulting tarball using
   `iobroker url /absolute/path/to/iobroker.wolf-local-0.1.11.tgz`.
3. Configure the ISM7 address, the authorized PFX, the independently confirmed
   server fingerprint and the ISM7 credentials. Load an existing compatible
   mapping or use inventory-only mode first. See the certificate section below.
4. Start the instance. Check `info.connection`, `info.validPoints`,
   `info.lastPoll` and `info.lastError`. In priority mode also check
   `info.priorityBatchLimit` and `info.pointFreshness`.

For an upgrade, keep the previous package and capture the existing instance
configuration, mapping and certificate as part of the backup. Stop the instance
before installing the new package. If needed, reinstall the previous tarball
and restore its adapter configuration before restarting the same instance.

## Experimental candidate scan

The tested physical topology is CHA at 0x8 (WRS 0x29), BM-2 at 0x35 (WRS 0x20), MM at 0x51 (WRS 0x14). Logical ISM, direct and mixed-circuit templates use the verified profile's addresses. Other physical topologies are rejected for this scanner until their selection rules are verified.

Compile the catalog offline from the local XML files with `python3 tools/build-catalog.py TEMPLATE_DIR OUTPUT.json`. Configure the resulting file as the local catalog path. No proprietary XML tables are included in the package.

Enable `autoScan` in Admin (Zusatzparameter prüfen) to scan. The supplied update preserves the current settings; enable device discovery and autoScan after confirming normal readings. Push is deliberately paused for the duration of scan mode. Each completed ordinary full pull is followed by at most one read-only bundle of up to five new distinct telegrams and five candidate points. Matching old identities and definitions are not probed redundantly. In inventory-only mode, each cycle instead tests one small candidate bundle, without any preexisting parameter map. Multiword values are never split. The existing map is not modified. No writes or heating commands are sent. A transport failure marks attempted candidates inconclusive and resumes scanning after the next successful full pull. Not-yet-tested candidates take priority; inconclusive candidates are retried up to three total attempts, persisted across process restarts. Other unavailable candidates are recorded as having no valid value in that scan, not as permanently unsupported.

Inspect `info.scanStatus`, `scanMatched`, `scanRenamed`, `scanCandidates`, `scanChecked`, `scanFound`, `scanUnavailable`, `scanInconclusive`, `scanRemaining`. Persistent progress is stored in scan-progress.json; mapping-proposed.json retains all existing points and appends only verified-readable additional candidates. Existing state IDs take precedence over names in the catalog; additional IDs that collide with those states/channels are given a separate suffix. No proposal is activated automatically. If the catalog or active map changes, the scanner pauses rather than silently discarding previous results. Review the proposal and disable autoScan before any separate activation. A scan of several hundred candidates can take multiple hours. Previously configured readings continue during the scan.

## Certificate setup (for new installations)

The independent [ism7mqtt project by zivillian](https://github.com/zivillian/ism7mqtt) is a reference for locating the existing ISM7 client certificate. Its [protocol documentation](https://github.com/zivillian/ism7mqtt/blob/master/PROTOCOL.md) explains the certificate requirement. An authorized PKCS#12 (.pfx or .p12) client file with its private key, signed by LuCon Root CA (direct), is required.

**Certificate sourcing and responsibility:** Wolf ISM7i Local neither provides nor downloads a client certificate or private key. The link to the external project is for information only. Users must obtain their own authorized certificate from a source they trust and check that they have the right to obtain, use and, where applicable, redistribute it. The adapter maintainer takes no responsibility for the sourcing, authenticity or permitted use of third-party certificates. No permission to use or redistribute credentials is implied by the link or by this project's software license. Public enrollment and redistribution rights remain unconfirmed. Please contact the manufacturer if you are unsure about authorization. Never share private keys or certificate files in support requests.

For the graphical file selection, use Admin with JSON-Config web component support. According to the [ioBroker JSON-Config changelog](https://www.iobroker.com/docs/dev/adapterjsonconfig.md), `@iobroker/json-config` 10.1.14 introduced web components via `webComponent`; 10.1.24 corrected misleading success messages when `sendTo` requests time out or the connection is lost. Version 10.1.24 or newer is therefore recommended for the graphical setup and connection tests. These are upstream feature/fix versions, not a separately tested minimum version of this adapter or version numbers of the Admin adapter itself.

1. Use Admin over HTTPS. Under **Verbindung**, enter your private IPv4 address and select the client file from your PC (PFX or P12, up to 128 KiB). Enter its password if needed. Save and start the instance. The file is marked as an encrypted and protected native setting.
2. Select **Server-Fingerabdruck abrufen**. This checks the name and dates on the server certificate at the saved LAN endpoint, then proposes its fingerprint for review. The probe sends no ISM7 application password. Independently confirm the fingerprint before saving it with your ISM7 password. You can also enter a trusted PEM server certificate or confirmed SHA-256 fingerprint directly.
3. Click **Verbindung prüfen** to check the running instance. If the certificate changes, verify the replacement independently before changing the pin.

The selected file takes precedence over the path in **Erweitert**. Removing the selection restores the local file option, which defaults to `/opt/iobroker/iobroker-data/wolf-local/client.pfx`. Existing file-based installations can continue using their current settings. Legacy PKCS#12 input is converted in memory on Linux using Python 3 and OpenSSL 3.

The following tools are optional for inspecting or manually converting certificates on Linux:

```bash
umask 077
mkdir -p "$HOME/wolf-local"
python3 /opt/iobroker/node_modules/iobroker.wolf-local/tools/cert-setup.py import \
  "$HOME/wolf-local/client.pfx" "$HOME/wolf-local/client-modern.pfx"
```

The interactive tool asks for the original PFX password (can be empty) and a new password of at least 12 characters. It converts the imported file using local legacy compatibility and re-exports with AES-256-CBC, SHA-256 MAC and 200,000 iterations. The original is unchanged, and an existing destination is never overwritten. The decrypted PEM is not written to a filesystem file; an anonymous Linux memory file and a password pipe are used. Passwords are not placed on the command line. The adapter's own TLS validation remains unchanged.

For an optional local TLS fingerprint inspection, set `ISM7_IP` to the actual local address of your ISM7. Stop other ISM7 clients before the probe:

```bash
python3 /opt/iobroker/node_modules/iobroker.wolf-local/tools/cert-setup.py probe \
  "$ISM7_IP" "$HOME/wolf-local/client-modern.pfx"
```

The probe accepts private IPv4 LAN addresses only, checks the observed certificate name and dates, and prints its SHA-256 fingerprint. It does not send the ISM7 application password or set a trusted pin. Independently confirm the fingerprint on the trusted LAN before configuring it in Admin. A fingerprint observed on first contact alone cannot authenticate an unknown server. Only one ISM7 connection is allowed.

For a **new install only**, copy the output with permissions restricted to the ioBroker account, using a distinct destination and verifying that it does not exist first:

```bash
sudo install -d -m 750 -o iobroker -g iobroker /opt/iobroker/iobroker-data/wolf-local
sudo test ! -e /opt/iobroker/iobroker-data/wolf-local/client.pfx && \
  sudo install -m 600 -o iobroker -g iobroker "$HOME/wolf-local/client-modern.pfx" \
  /opt/iobroker/iobroker-data/wolf-local/client.pfx
```

If you use the optional manual conversion, enter the newly chosen PFX passphrase in Admin.

## Protocol provenance and security
GPL-3.0-only implementation based on protocol and converter semantics of zivillian/ism7mqtt (https://github.com/zivillian/ism7mqtt), including its public ISM7/Protocol classes (InfoRead, SystemconfigReq, SystemconfigResp, LoginResp, PayloadType) and Ism7Client subscription logic. No upstream proprietary binaries, XML tables, credentials or certificate are packaged. Previous mapping generator is included unchanged. The system configuration parsing and push logic use bounded XML frames and match known message fields. TLS compatibility and manually pinned server certificate identity remain exactly as in 0.0.2; do not expose port 9092 to the internet.

## Verification and limitations

Local checks use Node.js, Python and OpenSSL test fixtures. The 0.0.8 bundle
limit was verified in a complete read on one CHA-10 installation.
The overnight trial of the equivalent limit on 0.0.7 recorded 7,101 read
responses and five timeouts over approximately 10 hours 40 minutes. There
was no controlled overnight 20-telegram comparison. Other device topologies
need separate verification. The scanner supports the tested CHA/BM-2/MM
profile. The user reviews and activates the generated mapping separately.

## Recovery and logging (0.0.6)
- TLS and response timeouts default to 30 and 25 seconds. Configurable ranges are in Admin; push subscription timeout is at least 60 seconds.
- Default reconnect delays: 10, 20, 30, 60, 120, 300 seconds, capped at reconnectMax; a pending login waits at least 60 seconds. Actual time also includes the duration of a connection attempt. Definitive login refusals and certificate pin failures still block retries.
- After a full successful poll the failure streak resets. Diagnostics: connectionStatus, connectionAttempts, disconnects, reconnections, consecutiveFailures, nextRetry, lastDisconnect, pollDurationMs, pollIntervalActualMs. Counters are since process start. The polling interval remains a delay after a cycle, not a hard update frequency.
- Logs show attempts, authenticated TLS, successful login, pull duration, recovery and scan progress. Debug shows message types and response timings only, not XML content or credentials. Existing good state values are retained when a response contains no valid value; inspect unavailableList and connection/lastPoll to assess freshness. No automatic state writes to heating hardware.
- The auto-scan adds only to a separate proposal, never the active mapping. A persistent catalog or mapping mismatch pauses scan and requires review. Push fallback stays in pull-only mode until restart unless the experimental 0.0.7 retry option is enabled.


## Experimental priority polling
When autoScan is enabled it takes precedence over priority polling.
With priorityEnabled true and autoScan false, one read-only bundle at a time
is scheduled, using the oldest due deadline first and shorter intervals as
a tie-breaker. Each successful or explicitly unavailable result schedules
the next attempt after its target interval. A transport failure defers the
failed bundle for at least 15 seconds (or its target interval), without
discarding measured values. Requests are serial, by default at most 12 unique telegrams
on one bus, with at least one second between bundles. Shared telegrams are
decoded for every fully covered point without rereading them; multiword
values are never split. The target intervals are not guarantees.

Admin config: priorityEnabled (off by default), fastInterval 15 s,
normalInterval 60 s, slowInterval 300 s, batchPause 1 s.
As of 0.0.8 the priority mode bundle limit is configurable (3–20 telegrams, default
12). The effective limit is available under `info.priorityBatchLimit`. Other
read modes keep their existing limits. The fast and normal
defaults use exact known state names from the tested CHA/BM2/MM setup.
Unclassified entries, including new ones, default to the slow interval.
Review other important local points before opting in. Individual overrides
are JSON, with exact mapping base IDs (without wolf-local.0 or .value/.text),
for example:

```json
{"CHA_0x8.Ruecklauftemperatur":30,"CHA_0x8.Verbrauch_aktueller_Tag":60}
```

Unknown override IDs and invalid intervals prevent startup rather than silently
misconfiguring the schedule. The old full-pull mode remains the default.
Priority mode and push are mutually exclusive in this release.

Freshness diagnostics: info.freshPoints, stalePoints, unknownPoints,
freshnessUpdated and pointFreshness (JSON per base mapping ID, lastValid Unix
ms, ageMs, targetMs, state, outcome). Stale means more than twice the target;
unknown means no valid result since process start. Last explicitly unavailable
result is reported separately from age; retained values remain in existing
states. The freshness snapshot is updated about every 15 seconds even during
reconnect backoff. It is not a hardware timestamp and does not diagnose
sensor validity beyond the read protocol. Full-pull target age is estimated
from the configured pause plus measured pull duration (initial estimate
adds 180 seconds until the first full pull). In priority mode lastBatch and
lastBatchDurationMs report each completed bundle; lastPoll and pollDurationMs
refer to coverage of all configured points since the preceding coverage,
not a simultaneous hardware snapshot. validPoints/unavailablePoints in
priority mode refer to the latest seen result per parameter.

Experimental push retry: pushAutoRetry (off by default) permits another
subscription only after a successful full pull, at least ten minutes after
a failure. Maximum three push failures per runtime, then remain in pull mode.
No parallel TLS connections and no retries for rejected credentials.

## Offline scan review and optional import
After the scan is complete, using the default data folder:

```bash
cd /opt/iobroker
sudo -u iobroker node /opt/iobroker/node_modules/iobroker.wolf-local/tools/import-proposal.js
sudo -u iobroker node /opt/iobroker/node_modules/iobroker.wolf-local/tools/import-proposal.js /opt/iobroker/iobroker-data/wolf-local --write
```

The first command is read-only. Depending on file permissions, use the same
ioBroker account for preview. The tool validates the catalog/profile digest,
completed scan progress and exact proposed mapping. It excludes exhausted
inconclusive and unavailable candidates, keeps every existing point,
and creates a separate mapping-reviewed.json exclusively and atomically.
Existing files are never overwritten. There is NO automatic activation.
Review the output, disable autoScan, then select mapping-reviewed.json in
Admin and restart the instance. Return to mapping.json to roll back.
Existing history and state IDs remain unchanged. The original scan files
are preserved and must not be blindly reused with a different baseline.

## Local IP discovery (terminal helper)
Stop all ISM7 clients before scanning. Set `ISM7_SUBNET` to a private IPv4 /24 in your own network, including the `/24` suffix. This bounded TCP port check uses at most four concurrent
connections, does not send an application password and is not an identity
check. It never changes adapter settings:

```bash
node /opt/iobroker/node_modules/iobroker.wolf-local/tools/find-ism7.js "$ISM7_SUBNET"
```

Confirm the device and certificate with the existing fingerprint tool before
configuring a new IP. There is no graphical automatic discovery yet; wider
networks are not scanned automatically. Vendor templates and certificates must
be obtained separately from authorized sources.
