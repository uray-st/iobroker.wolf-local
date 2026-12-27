# Changelog

## 0.2.0-beta.4 – beta candidate
- Fix inflated AZ when a full-day hardware heat counter exists but electricity is integrated only from adapter start. Choose hardware only as a valid daily pair; otherwise use both stored power integrations. Existing beta.3 daily archive is re-evaluated without reset.
- Add regression tests for one-sided hardware counters and stored archive restoration.

## 0.2.0-beta.3 – beta candidate
- Add read-only calculated COP and energy/AZ/JAZ states for the known CHA mapping, with calendar day/week/month, seven complete days, heating season from July 1 and lifetime totals.
- Prefer verified advancing daily hardware energy counters independently; fallback to integration of fresh thermal/electric power, with no double counting or gap extrapolation.
- Atomic per-instance energy archive (normal unload and minute checkpoints), source and data coverage indicators, non-destructive season rollover. No change to write access.

## 0.2.0-beta.2 – beta candidate
- Always expose the network search, including existing pinned installations. Auto-detect the private /24 on the ioBroker host or accept an explicit unsaved private /24.
- Show discovered TCP candidates in an editable Admin IP dropdown; refresh only after explicit scan. Keep the saved server pin and host unchanged until the user selects and saves.
- Exclude configured and connected addresses from probes, defer reconnect during search, reject CIDR as an ISM7 host. No change to write access.

## 0.2.0-beta.1 – beta candidate
- Admin-guided bounded ISM7 search and JSON mapping/catalog import, scanned mapping staged for review; no automatic activation.
- Separate frozen 22 reference-tested and 12 experimental write groups; old alpha consent ignored, both groups default off.
- Sanitized support JSON with counters, status, model/firmware and unavailable PTID codes.
- Per-instance scan outputs and fallback paths, preserve explicit legacy inputs and state IDs.
- Manual GitHub prerelease/npm beta workflow, package smoke validation, updated DE/EN directions and live acceptance checklist.

## 0.1.11 – experimental alpha
- Correct expert-only default in offline audit, retain 34 established profiles, report reference wire aliases, unresolved conditions and offline comfort shortlist. No additional write commands.
- Add Fachmann tab and locked read-only diagnostics. No verified separate WOLF installer authentication is known; normal gateway login and configured write opt-in cannot authorize new installer profiles. No installer passwords collected.

## 0.1.10 – experimental alpha
- Record 22 hardware-confirmed profiles including both heating schedule selectors on 0.1.9.
- Add BM-2 one-time hot water and circulation schedule selection, only for exact CHA/BM-2 mappings with live presence=1 and BM-2 source=0, verified before and after the write. Simulation-tested only. No temperature or protective settings.
- Extend offline audit with unverified timetable converter status and day/program/circuit metadata. Individual time slots are not implemented upstream; no speculative reads or writes.

## 0.1.9 – experimental alpha
- Add eight exact profiles for combined and cooling-only operating programs, cooling schedule selection and cooling room influence on the two known circuits. Require live effective circuit type 9024 before and after the write; reject heating-only/unknown or mismatched type. Simulation-tested only.
- Add read-only XML write-candidate audit for the six reference templates; explicitly distinguish implemented profiles from blocked or unverified candidates. No arbitrary writes, new device types, installer settings, cooling curves or hot-water controls.

## 0.1.8 – experimental alpha
- Record reference hardware results: 20/22 existing write profiles confirmed with restoration, both day-temperature profiles rejected by live checks.
- Add heating schedule selectors (1–3) for direct and mixing circuit 1, PTIDs 340016/360016, telegram 10159 (unsigned integer). Exact enum mapping, central opt-in, live route, existing operating checks, one write and readback required. Automated tests only; hardware validation pending.
- No changes to existing write controls, timetable contents, cooling, hot water, or installer/safety parameters.

## 0.1.7 – experimental alpha
- Resolve known reference read/write routes from live device inventory and topology rules, show address source/status/reason in info.addresses and Admin connection test. No speculative writes or new control profile types.
- Require fresh unambiguous routing for writes, invalidate routing on disconnect, reject duplicate, occupied or conflicting addresses and unknown devices. Keep reading on discovery failure and allow retry on adapter restart.
- The mixer write route is configuration-verified, successful physical write remains pending. Universal WOLF address discovery is not implemented.

## 0.1.6 – experimental alpha
- Correct logical mixer 1 write bus to 0x85 (same as read bus), verified against the reference installation configuration. The previous 0x80 received a per-telegram ER and is no longer allowed. Direct bus 0x30 is unchanged.
- Include the underlying error cause in write diagnostics (with existing endpoint redaction).
- Preserve strict response status, exact mapping, live safety checks and readback. Conflicting explicit address settings still block the profile. Successful physical mixer writes remain to be tested.

## 0.1.5 – experimental alpha
- Recognize the real reference ISM7i response for the optional mixer regulator type: uniquely correlated ER with no data, only for bus 0x85 / info 5266. Preserve two live checks, mandatory readings, concrete controller checks and rejection of other ER/BU and connection errors. Hardware response observed; write path still pending validation.

## 0.1.4 – experimental alpha
- Handle the manufacturer-defined null mixer controller type after two matching, explicit per-info TO responses in successful live read bundles; do not accept missing rows, ER/BU or transport errors. Keep all mandatory values, operating mode, geometry and readback checks. Concrete day-temperature controller requirements remain strict.
- All five original direct heating profiles confirmed on reference hardware, including restoration. Mixer correction pending physical validation.

## 0.1.3 – experimental alpha
- Add 12 centrally enabled, exact operating profiles: savings factor, winter/summer threshold, ECO/ABS, room influence, operating program and day temperature (controller type 3 only), for each circuit.
- Support unsigned enum telegrams and publish numeric and text readback states; validate raw ranges and existing live inventory, controller and operating mode.
- Keep arbitrary writes, service/safety settings and unverified variants disabled. Direct curve base confirmed on reference hardware in 0.1.2; new profiles simulation-tested only. Existing central opt-in covers new matching profiles.

## 0.1.2 – experimental alpha
- One explicit central opt-in for all matching known write profiles, no separate circuit or curve permission.
- Preserve read/write-address conflict checks. No automatic expansion of older write permissions on upgrade.
- Without a confirmed optional flow limit, use the actual currently read curve flow as the curve ceiling; keep live reads, one-degree change limit and readback.

## 0.1.1 – experimental alpha
- Add separate opt-in profiles for mixer circuit 1 setpoint correction and four heating curve parameters per circuit.
- Curve writes require all four live readings, confirmed installation maximum, valid geometry, at most 1 °C change and complete readback.
- Keep original direct correction command and read-only measurement IDs. Add per-command eligibility diagnostics.
- Direct correction confirmed on CHA-10 with 0.1.0; new profiles only tested with simulated responses. Previously unavailable curve reads block writes.

## 0.1.0 – experimental alpha
- Optional single-parameter direct heating correction, disabled by default.
- Validate operating conditions, value and exact profile; serialize writes with reads, verify readback, never resend automatically.
- Separate command state and write diagnostics. Real-device verification pending.

## 0.0.12 – Alpha
- Document the external certificate reference and user responsibility for authorized sourcing in English and German.
- Select a PKCS#12 client file in Admin and store it as a protected, encrypted instance setting.
- Inspect the saved ISM7i LAN endpoint from Admin during initial setup and review the proposed SHA-256 fingerprint before saving.

## 0.0.11 – Alpha
- Load authorized legacy PKCS#12 client certificates in memory with Python 3 and OpenSSL 3.
- Accept a trusted public PEM server certificate as an alternative to a confirmed SHA-256 fingerprint.

## 0.0.10 – Alpha
- Split Admin settings into Verbindung and Erweitert. Existing settings and defaults carry over.

## 0.0.9 – Alpha
- Add an Admin connection check that shows the running instance's TLS, login, inventory and a sample from the current polling session.
- Require Node.js 22.19+ (22.x) or 24.x.
- Remove configured endpoints from runtime messages and use synthetic examples.
- Add an npm lockfile, dependency audits, Dependabot and secret scanning.

## 0.0.8 – Alpha
- Configurable maximum of 3–20 telegrams per priority read bundle. Default 12.
- Adds `info.priorityBatchLimit` for the effective priority limit.
- Full reads, scan and push continue using their existing limits.

## 0.0.7 – Alpha
- Optional prioritized read-only scheduler, configurable per exact mapping ID.
- Deduplicated serial bundles with a configurable minimum pause and fair due-date order.
- Per-point last-valid timestamps, age and availability; full-mode age estimate.
- Optional bounded push retries following stable full pulls.
- Offline completed-scan review and separate, validated mapping import.
- Bounded private /24 TCP discovery helper (candidates only).
- Existing state IDs, pinned TLS, scan digest and original mapping retained.
- Source repository skeleton, CI definition and contribution guidelines.

## 0.0.6 – Alpha
- Recovery backoff, retryable pending login, scan resume, timing and connection diagnostics.
- New logo and configurable timeouts.

## 0.0.5 – Alpha
- Candidate catalog and persistent scan results for the tested topology.

## 0.0.4 – Alpha
- Local certificate setup / fingerprint tools and inventory-only mode.

## 0.0.3 – Alpha
- Device discovery and experimental push.

## 0.0.2 – Alpha
- Mapping and converter support, serial full polls.

## 0.0.1 – Alpha
- Initial local read proof of concept.
