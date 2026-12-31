# Lenvik

Lenvik is a browser-first automation and operations verification workspace. Its deterministic checks, document parsing, audit receipts, approval queue, and workspace state run in the user's browser. A small stateless Edge route relays user-configured HTTPS requests to external services.

## Run locally

```bash
npm install
npm run dev
```

Open `/` for the product page and `/app` for the workspace.

## Browser-local engines

- IndexedDB persists automation definitions, run receipts, approval records, trusted vendors, freight audits, telemetry, and workspace snapshots.
- PDF.js extracts text from PDFs in the browser. Scanned PDF pages and uploaded images use lazy-loaded Tesseract.js OCR in the browser. OCR output can be inaccurate and must be reviewed.
- XLSX, XLS, and CSV files are parsed in a Web Worker when the browser supports workers. Freight audits can be exported as a multi-sheet Excel workbook.
- Workspace JSON export and merge import exclude encrypted model credentials and cryptographic key material.
- Freight checks include ISO 6346 container check digits, HS code length, Incoterm membership, gross versus net weight, cross-document differences, package and seal matching, invoice totals, and date-based port free-time warnings.
- The ISO 6346 check digit is computed from the container owner/category letters and six serial digits using powers-of-two weighting modulo 11. HS code checking validates a 6-to-10 digit shape only. It does not query a country tariff database.
- Incoterm membership recognizes the 11 Incoterms 2020 abbreviations. The application does not determine which Incoterm is contractually correct for a particular shipment.
- Audit results show the deterministic rule and its outcome. OCR extraction is a suggestion to review, not a guarantee that a document was read correctly.

## Model providers

Optional browser-initiated BYOK calls support OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, and a local Ollama endpoint. Remote provider requests use the HTTPS relay. Ollama is called directly from the browser.

Provider settings are encrypted with AES-GCM before being stored in this browser's IndexedDB. The non-extractable CryptoKey is also stored in that browser profile. This protects against casual inspection of plaintext storage, but does not protect keys from malicious JavaScript or an XSS vulnerability running on the same origin. Use a trusted browser profile and rotate credentials if exposure is suspected. Model providers can charge separately.

WebGPU status is displayed as a browser capability check. Transformers.js and local model weights are not bundled in this release, so a positive WebGPU result does not mean local language-model inference is ready.

## Outbound relay and connectors

`POST /api/proxy` is a stateless Next.js Edge route for user-triggered public HTTPS requests. It:
- accepts GET, POST, PUT, PATCH, and DELETE;
- accepts HTTPS destinations on the default port only;
- rejects local names, IP literals, and destinations that resolve to private or reserved address ranges;
- checks the request origin against the Lenvik production origin and local development origins;
- applies request, response, and time limits;
- does not store request bodies, response bodies, headers, or provider credentials;
- returns upstream HTTP status, response body, and measured latency.

The relay performs a public DNS preflight before fetching a destination. DNS checks and network fetches are separate operations, so this is not equivalent to a network-layer IP pinning guarantee. It is a bounded convenience relay, not a general-purpose security gateway. Keep destination URLs and credentials under your control. Redirects are not followed.

Connector templates are provided for Slack, Discord, Telegram, Microsoft Teams Adaptive Cards, Google Sheets Apps Script, Airtable, Notion, HubSpot, Resend, and custom HTTPS REST endpoints. A test ping sends a real request when the user has entered a destination and replaced placeholders. It may create a record or send a message, depending on the external service.

The browser companion export is a Manifest V3 starter pack. It captures the first HTML table from the active tab after the user clicks the extension action, then copies the extracted rows to the clipboard. Review copied data before importing it.

## Automation and execution boundaries

The text-to-pipeline compiler creates an inspectable three-stage local draft. Four industry examples load sample records for a live test. The deterministic compiler supports a constrained set of business patterns; it does not infer arbitrary policy from plain language.

Failed or uncertain checks are held in the local Needs Approval queue before outbound actions. A reviewer can approve, edit and retry, or reject a run. Schema mapping uses deterministic string similarity and runtime field-type checks. Human approval is required for uncertain matches. Approving a mapping adds the source field name as a saved alias to that pipeline.

Polling runs only while the workspace is open and may be delayed by browser sleep, tab throttling, or network conditions. The signed inbound webhook route validates a request and returns an intake receipt. It does not load browser IndexedDB workflows or execute them in the background.

There is no hosted queue, 24/7 scheduler, shared team workspace, ERP browser integration service, persistent cloud audit retention, or subscription checkout in this release. The Pro and Team pricing amounts on the landing page are labelled as roadmap proposals, not currently purchasable plans.

## Build and quality checks

```bash
npx tsc --noEmit
npm run build
```

The browser-local compute engine does not send PDFs, images, or spreadsheets to a server for parsing. It still requires a browser with sufficient memory and CPU. OCR may download its worker and language data on first use. The Edge relay and Vercel hosting are external infrastructure and have provider limits.
