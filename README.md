# Lenvik

Local-first operations prototype built with Next.js, TypeScript, Tailwind CSS, and browser IndexedDB.

## Run
Install dependencies with npm install, then run npm run dev.

## Architecture and boundaries
- Deterministic intent compiler for a constrained set of business rule patterns.
- IndexedDB stores workers, approvals, audit records, and entity flags in the current browser.
- Web Worker handles record field normalization.
- SHA-256 receipts identify recorded execution content. They do not prove signer identity or trusted time.
- /api/ingest/[workerId] is a stateless intake endpoint. It validates payload type and size but does not execute a worker or persist business data.
- Imported workflow JSON is parsed as data. Third-party workflow code is never executed.
- OCR, cloud sync, production HMAC verification, live community publishing, and model provider calls are not enabled.

Do not send confidential business records to the public intake route until authentication and HMAC verification are configured.
