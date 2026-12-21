# Contributing to Wolf ISM7i Local

The adapter is an experimental, read-only local integration. Use only a
device and local network you are authorized to administer. Retain the
pinned server certificate check; do not make verification optional.

## Test locally
- Node.js 22.19+ in the 22.x series or Node.js 24.x: `npm test`.
- Python 3 and OpenSSL 3: `python3 test/cert_setup_test.py`,
  `python3 test/generator_test.py`, `python3 test/catalog_test.py`.
- Tests use synthetic data or previously documented example protocol fields.
  They do not contact a heat pump.
- Keep existing IDs and conversion definitions stable; write regression
  tests for new converters, recognition profiles and protocol handling.
- Do not add hardware control or safety-critical functionality without
  separate design review and explicit device testing.

Never commit client or server private keys, certificates, passwords,
real device mappings, scan files, actual household data or proprietary
vendor XML. Do not copy upstream proprietary artifacts. Review upstream
GPL provenance and redistribution permissions before making a repository
public. For bug reports include version, device model and redacted logs;
never include login payloads or credentials.
