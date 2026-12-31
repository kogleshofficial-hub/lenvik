export type ExtractedDocument = { source: string; vendor: string | null; documentId: string | null; date: string | null; currency: string | null; lineItems: { description: string; quantity: number; unitPrice: number; lineTotal: number }[]; subtotal: number | null; tax: number | null; grandTotal: number | null; weight: number | null; diagnostics: string[]; math: { computed: number | null; declared: number | null; matches: boolean | null } };
const first = (text: string, patterns: RegExp[]) => { for (const pattern of patterns) { const match = text.match(pattern); if (match?.[1]) return match[1].trim(); } return null; };
const amount = (value: string | null): number | null => { if (!value) return null; const cleaned = value.replace(/[,$€£\s]/g, '').replace(/,/g, ''); const parsed = Number(cleaned); return Number.isFinite(parsed) ? parsed : null; };
function parseCsv(text: string): Record<string, string>[] {
  const rows = text.trim().split(/\r?\n/); if (rows.length < 2) return [];
  const parseRow = (row: string) => { const values: string[] = []; let current = ''; let quoted = false; for (let i = 0; i < row.length; i++) { const char = row[i]; if (char === '"' && row[i + 1] === '"' && quoted) { current += '"'; i++; } else if (char === '"') quoted = !quoted; else if (char === ',' && !quoted) { values.push(current.trim()); current = ''; } else current += char; } values.push(current.trim()); return values; };
  const headers = parseRow(rows[0]).map(h => h.replace(/^\uFEFF/, ''));
  return rows.slice(1).filter(Boolean).map(row => Object.fromEntries(parseRow(row).map((v, i) => [headers[i] || `column_${i + 1}`, v])));
}
function fromObject(data: any): ExtractedDocument {
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  const lines = Array.isArray(data?.lineItems) ? data.lineItems : Array.isArray(data?.items) ? data.items : [];
  const lineItems = lines.map((line: any) => { const quantity = Number(line.quantity ?? line.qty ?? 1); const unitPrice = Number(line.unitPrice ?? line.price ?? line.rate); return { description: String(line.description ?? line.name ?? 'Item'), quantity, unitPrice, lineTotal: Number((quantity * unitPrice).toFixed(4)) }; }).filter((line: any) => Number.isFinite(line.quantity) && Number.isFinite(line.unitPrice));
  const grandTotal = Number(data.grandTotal ?? data.total ?? data.amount);
  const computed = lineItems.length ? Number(lineItems.reduce((sum: number, line: any) => sum + line.lineTotal, 0).toFixed(4)) : null;
  const declared = Number.isFinite(grandTotal) ? grandTotal : null;
  return { source: text, vendor: data.vendor ?? data.supplier ?? data.merchant ?? data.entity ?? null, documentId: data.documentId ?? data.invoiceId ?? data.id ?? data.reference ?? null, date: data.date ?? data.invoiceDate ?? data.documentDate ?? null, currency: data.currency ?? null, lineItems, subtotal: amount(String(data.subtotal ?? '')), tax: amount(String(data.tax ?? data.vat ?? '')), grandTotal: declared, weight: amount(String(data.weight ?? data.totalWeight ?? '')), diagnostics: [], math: { computed, declared, matches: computed === null || declared === null ? null : Math.abs(computed - declared) <= 0.01 } };
}
export function extractDocumentText(text: string, sourceName = 'pasted-text'): ExtractedDocument {
  const trimmed = text.trim(); if (!trimmed) throw new Error('Document is empty');
  if (/\.json$/i.test(sourceName) || /^[\[{]/.test(trimmed)) {
    try { const parsed = JSON.parse(trimmed); return fromObject(Array.isArray(parsed) ? parsed[0] ?? {} : parsed); } catch (error) { if (/\.json$/i.test(sourceName)) throw new Error(`Invalid JSON document: ${String(error)}`); }
  }
  if (/\.csv$/i.test(sourceName) || /^\s*[^\n,]+,[^\n]+\n/.test(trimmed)) {
    const rows = parseCsv(trimmed); if (rows.length) return fromObject({ ...rows[0], lineItems: rows.map(row => ({ description: row.description ?? row.item ?? row.product ?? 'Line item', quantity: row.quantity ?? row.qty ?? 1, unitPrice: row.unitPrice ?? row.price ?? row.amount })) });
  }
  const vendor = first(trimmed, [/^(?:vendor|supplier|merchant|from)\s*[:#-]\s*(.+)$/im]);
  const documentId = first(trimmed, [/^(?:invoice|document|bill|reference|po)(?:\s*(?:id|no\.?|number))?\s*[:#-]\s*([A-Z0-9/_-]+)$/im]);
  const date = first(trimmed, [/^(?:invoice date|document date|date|issued)\s*[:#-]\s*(\d{4}-\d{2}-\d{2}(?:T[^\s]+)?|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})$/im]);
  const currency = first(trimmed, [/\b(USD|EUR|GBP|MYR|SGD|AUD|CAD|JPY)\b/i]);
  const subtotal = amount(first(trimmed, [/^subtotal\s*[:#-]?\s*([\d,.]+)$/im]));
  const tax = amount(first(trimmed, [/^(?:tax|vat|gst)\s*[:#-]?\s*([\d,.]+)$/im]));
  const grandTotal = amount(first(trimmed, [/^(?:grand total|total due|amount due|total)\s*[:#-]?\s*[$€£]?\s*([\d,.]+)$/im]));
  const weight = amount(first(trimmed, [/^(?:total )?weight\s*[:#-]?\s*([\d,.]+)\s*(?:kg|lb|lbs)?$/im]));
  const lineItems: ExtractedDocument['lineItems'] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const match = line.match(/^\s*(.+?)\s{1,}(\d+(?:\.\d+)?)\s+(?:@\s*)?[$€£]?([\d,]+(?:\.\d{1,4})?)\s*$/);
    if (match && !/subtotal|tax|total/i.test(match[1])) { const quantity = Number(match[2]); const unitPrice = amount(match[3]) ?? 0; lineItems.push({ description: match[1].trim(), quantity, unitPrice, lineTotal: Number((quantity * unitPrice).toFixed(4)) }); }
  }
  const computed = lineItems.length ? Number(lineItems.reduce((sum, line) => sum + line.lineTotal, 0).toFixed(4)) : null;
  const diagnostics: string[] = []; if (!vendor) diagnostics.push('Vendor was not detected'); if (!documentId) diagnostics.push('Document ID was not detected'); if (grandTotal === null) diagnostics.push('Grand total was not detected'); if (computed !== null && grandTotal !== null && Math.abs(computed - grandTotal) > 0.01) diagnostics.push('Line items do not reconcile to the declared grand total');
  return { source: sourceName, vendor, documentId, date, currency, lineItems, subtotal, tax, grandTotal, weight, diagnostics, math: { computed, declared: grandTotal, matches: computed === null || grandTotal === null ? null : Math.abs(computed - grandTotal) <= 0.01 } };
}
export async function extractFile(file: File): Promise<ExtractedDocument> {
  const ext = file.name.toLowerCase().split('.').pop() || '';
  if (['txt', 'csv', 'json', 'md', 'eml'].includes(ext)) return extractDocumentText(await file.text(), file.name);
  if (file.type.startsWith('image/')) { const text = await recognizeImage(file); return extractDocumentText(text, file.name); }
  throw new Error('Supported inputs are TXT, CSV, JSON, EML, Markdown, or image files');
}
async function recognizeImage(file: File): Promise<string> {
  const w = window as Window & { Tesseract?: any };
  if (!w.Tesseract) await new Promise<void>((resolve, reject) => { const script = document.createElement('script'); script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js'; script.async = true; script.onload = () => resolve(); script.onerror = () => reject(new Error('Could not load optional OCR engine. Use pasted text or try again online.')); document.head.appendChild(script); });
  if (!w.Tesseract?.recognize) throw new Error('OCR engine did not initialize');
  const result = await w.Tesseract.recognize(file, 'eng'); return String(result.data?.text ?? '');
}
