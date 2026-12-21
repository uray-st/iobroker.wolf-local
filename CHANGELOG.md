# Changelog

## Unreleased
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
