# Lenvik

Lenvik is a local-first operations workspace built with Next.js, TypeScript, and browser Web APIs. The core worker runtime, IndexedDB persistence, rule verification, schema mapping, snapshots, and audit hashes run on the user's device.

## Run locally

```bash
npm install
npm run dev
```

Open `/` for the product page and `/app` for the workspace.

## Engines

- Deterministic intent compiler for a constrained set of supported operational rule patterns.
- Browser IndexedDB for workers, approvals, entity memory, audit records, and immutable state snapshots.
- Web Worker chaos runner with 25 hostile payloads, measured pass, block, and crash outcomes, and auto-hardening rules.
- Confidence-gated schema healer using normalized exact matching, aliases, Levenshtein similarity, runtime type checks, ambiguity approvals, and SHA-256 patch records.
- Maker and Checker passes with independent line-item arithmetic, entity trust, daily spend, duplicate input hashes, and approval escalation.
- Atomic snapshot restore across worker rules, company memory, and the audit ledger.
- TXT, CSV, JSON, EML, and pasted text extraction. Image OCR lazy-loads Tesseract.js from a CDN on image selection only. OCR requires network access and must be reviewed by a person.
- n8n, Make, and Zapier metadata import and Lenvik blueprint export. Imported executable code is not run. External actions need separately configured connectors.
- HMAC-SHA256 webhook verification, 300 second timestamp freshness checks, payload validation, nonce checking inside the serving Edge isolate, and signed intake receipts.
- Browser-direct BYOK adapters for OpenAI, Anthropic, Gemini, Groq, and Ollama. Provider keys stay in browser localStorage and are excluded from workspace exports. Provider CORS policies may prevent direct browser access.
- Bilateral buyer and supplier reconciliation with bounded negotiation rounds and participant ECDSA signatures.
- Local industry blueprint catalogue, browser-generated 100-record benchmarks, package integrity verification, install, and export.

## Webhook configuration

Set `LENVIK_WEBHOOK_SECRET` in the Vercel project environment. Use the same value in the caller that signs requests. The signature message is:

```text
{unix_timestamp}.{nonce}.{worker_id}.{exact_raw_request_body}
```

Send it in `x-lenvik-signature` as `sha256=<hex>`, with `x-lenvik-timestamp` and `x-lenvik-nonce`. The route rejects timestamps outside a 300 second window. The nonce cache is isolate-local and bounded. It does not provide globally durable replay prevention across multiple Edge isolates or cold starts. That stronger guarantee requires shared durable storage.

## Security and correctness boundaries

- Browser IndexedDB is local to a browser profile. It is not shared between team members and is not a durable server database.
- SHA-256 package hashes verify content integrity, not the identity of the person who published a package.
- The bilateral ECDSA signatures are created with ephemeral participant keys. Verify identity by comparing public keys against a trusted out-of-band registry.
- Provider API keys in localStorage are accessible to JavaScript running on the same origin. Use a browser profile you control and do not install untrusted scripts or extensions.
- The Edge webhook route validates and signs intake receipts. It does not load local IndexedDB workers or execute external business actions.
- Optional image OCR is client-side and uses a CDN. It is not available offline until the library has been fetched, and OCR output can contain errors.
- The compiler is deterministic but intentionally constrained. It does not infer arbitrary business policy from natural language.
- The blueprint benchmark uses synthetic records and is not a prediction of real-world accuracy.

## Build and quality checks

```bash
npx tsc --noEmit
npm run lint
npm run build
```

No hosted database, paid model, or OCR server is required for the browser-local core. Vercel hosting, provider API usage, and network access to the OCR CDN remain external services with their own terms and limits.
