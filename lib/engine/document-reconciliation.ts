import { digest } from '@/lib/engine/ledger';

export type DocumentKind = 'Invoice' | 'Purchase Order' | 'Packing List' | 'Consignment Note / BOL' | 'Receipt' | 'Unknown';
export type AuditStatus = 'approved' | 'review' | 'approved_by_user' | 'rejected';
export type SourceKind = 'PDF' | 'Image' | 'Spreadsheet' | 'Text';

export interface AuditLineItem {
  id: string;
  description: string;
  quantity: number | null;
  unitPrice: number | null;
  amount: number;
}

export interface AuditDocument {
  id: string;
  batchId: string;
  sourceFile: string;
  sourceId?: string;
  sourceKind: SourceKind;
  mimeType: string;
  documentType: DocumentKind;
  documentId: string;
  referenceId: string;
  date: string;
  vendor: string;
  taxId: string;
  currency: string;
  lineItems: AuditLineItem[];
  subtotal: number | null;
  tax: number | null;
  grandTotal: number | null;
  declaredWeight: number | null;
  quantity: number | null;
  rawText: string;
  fingerprint: string;
  reasons: string[];
  status: AuditStatus;
  duplicateOf?: string;
  matchedDocumentIds: string[];
  discrepancyAmount: number;
  processedAt: number;
  decisionNote?: string;
  previewUrl?: string;
}

const numberPattern = /-?\(?\d[\d,]*(?:\.\d{1,2})?\)?/;
const moneyToken = /(?:RM|MYR|USD|SGD|EUR|GBP|AUD|CAD)?\s*[$€£]?\s*-?\(?\d[\d,]*(?:\.\d{1,2})?\)?/i;

export function parseLooseNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  const match = text.match(numberPattern);
  if (!match) return null;
  let number = Number(match[0].replace(/[(),]/g, (token) => token === '(' ? '-' : token === ')' ? '' : ''));
  if (text.includes('(') && !text.includes('-')) number = -Math.abs(number);
  return Number.isFinite(number) ? number : null;
}

function newLine(description: string, amount: number, quantity: number | null = null, unitPrice: number | null = null): AuditLineItem {
  return { id: crypto.randomUUID(), description: description.trim() || 'Line item', amount, quantity, unitPrice };
}

function lineCapture(text: string, pattern: RegExp): string {
  const match = text.match(pattern);
  return match?.[1]?.trim().replace(/[;,]+$/, '') ?? '';
}

function labelledAmount(text: string, labels: string[]): number | null {
  const label = labels.join('|');
  const pattern = new RegExp('(?:^|\\n)\\s*(?:' + label + ')\\s*(?:amount)?\\s*[:=#-]?\\s*(?:RM|MYR|USD|SGD|EUR|GBP|AUD|CAD)?\\s*[$€£]?\\s*(' + numberPattern.source + ')', 'im');
  const match = text.match(pattern);
  return match ? parseLooseNumber(match[1]) : null;
}

function inferKind(text: string): DocumentKind {
  const value = text.toLowerCase();
  if (/packing\s+list|packing\s+slip/.test(value)) return 'Packing List';
  if (/bill\s+of\s+lading|\bb\/?l\b|\bbol\b|consignment\s+note/.test(value)) return 'Consignment Note / BOL';
  if (/purchase\s+order|\bpo\s*(?:no|number|#)/.test(value)) return 'Purchase Order';
  if (/\breceipt\b|payment\s+received|cash\s+sale/.test(value)) return 'Receipt';
  if (/\binvoice\b|tax\s+invoice|bill\s+to/.test(value)) return 'Invoice';
  return 'Unknown';
}

function inferCurrency(text: string): string {
  const explicit = lineCapture(text, /(?:currency|curr)\s*[:=#-]?\s*([A-Z]{3})/i);
  if (/^[A-Z]{3}$/i.test(explicit)) return explicit.toUpperCase();
  if (/\bMYR\b|\bRM\s*\d/i.test(text)) return 'MYR';
  if (/\bSGD\b/i.test(text)) return 'SGD';
  if (/\bEUR\b|€/.test(text)) return 'EUR';
  if (/\bGBP\b|£/.test(text)) return 'GBP';
  if (/\bUSD\b|\$/.test(text)) return 'USD';
  if (/\bAUD\b/i.test(text)) return 'AUD';
  if (/\bCAD\b/i.test(text)) return 'CAD';
  return 'UNK';
}

function extractTextLineItems(text: string): AuditLineItem[] {
  const items: AuditLineItem[] = [];
  const excluded = /^(?:invoice|document|bill|receipt|purchase order|po\b|reference|ref\b|date\b|vendor|supplier|customer|seller|billed by|ship to|bill to|address|phone|mobile|email|tax id|vat no|gst no|sst no|registration|subtotal|sub\s*total|tax\b|sst\b|gst\b|vat\b|grand total|invoice total|total due|amount due|balance due|declared weight|gross weight|net weight|weight\b|quantity\b|currency\b|payment|bank|account|terms|page\b|consignment note|bill of lading|bol\b)/i;
  const lines = text.split(/\r?\n/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  for (const line of lines) {
    if (excluded.test(line)) continue;
    const matches = [...line.matchAll(new RegExp(moneyToken.source, 'gi'))];
    if (!matches.length) continue;
    const last = matches[matches.length - 1];
    const amount = parseLooseNumber(last[0]);
    if (amount === null || last.index === undefined) continue;
    const beforeAmount = line.slice(0, last.index).trim();
    if (!beforeAmount || beforeAmount.length < 2) continue;
    const qtyAndPrice = beforeAmount.match(/^(.*)\s+(\d+(?:\.\d+)?)\s+(\d[\d,]*(?:\.\d{1,2})?)$/);
    if (qtyAndPrice) {
      items.push(newLine(qtyAndPrice[1], amount, Number(qtyAndPrice[2]), parseLooseNumber(qtyAndPrice[3])));
    } else {
      items.push(newLine(beforeAmount, amount));
    }
  }
  return items.slice(0, 100);
}

export function parseTextDocument(args: {
  text: string;
  sourceFile: string;
  sourceKind: SourceKind;
  mimeType?: string;
  batchId: string;
  previewUrl?: string;
}): AuditDocument {
  const text = args.text.replace(/\u0000/g, '').trim();
  const kind = inferKind(text + ' ' + args.sourceFile);
  const explicitDocumentId = lineCapture(text, /(?:invoice|document|doc|bill|receipt|bol|b\/l|consignment note)\s*(?:number|no\.?|#|id)\s*[:=#-]?\s*([A-Z0-9][A-Z0-9/_-]{1,})/i)
    || lineCapture(text, /(?:invoice|document|bill|receipt)\s+(?:number|no\.?)\s+([A-Z0-9][A-Z0-9/_-]{1,})/i);
  const purchaseOrderId = lineCapture(text, /(?:purchase order|po)\s*(?:number|no\.?|#|id)\s*[:=#-]?\s*([A-Z0-9][A-Z0-9/_-]{1,})/i);
  const documentId = explicitDocumentId || (kind === 'Purchase Order' ? purchaseOrderId : '')
    || lineCapture(text, /(?:reference|ref)\s*(?:number|no\.?|#|id)\s*[:=#-]?\s*([A-Z0-9][A-Z0-9/_-]{1,})/i);
  const referenceId = lineCapture(text, /(?:reference|ref|po|purchase order|order|shipment)\s*(?:number|no\.?|#|id|ref)?\s*[:=#-]?\s*([A-Z0-9][A-Z0-9/_-]{1,})/i);
  const date = lineCapture(text, /(?:invoice\s+date|document\s+date|receipt\s+date|date)\s*[:=#-]?\s*((?:\d{1,4}[/. -]\d{1,2}[/. -]\d{1,4})|(?:\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})|(?:[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}))/i);
  const vendor = lineCapture(text, /(?:vendor|supplier|seller|customer|billed\s+by|sold\s+by|company)\s*(?:name)?\s*[:=#-]?\s*([^\r\n]+)/i);
  const taxId = lineCapture(text, /(?:tax\s*(?:id|no|number)|vat\s*(?:id|no|number)|vat\s+registration\s*(?:id|no|number)|gst\s*(?:id|no|number)|gst\s+registration\s*(?:id|no|number)|sst\s*(?:id|no|number)|sst\s+registration\s*(?:id|no|number)|registration\s*(?:id|no|number)|tin)\s*[:=#-]?\s*([A-Z0-9-]{4,})/i);
  const subtotal = labelledAmount(text, ['sub\\s*total', 'subtotal']);
  const tax = labelledAmount(text, ['tax(?!\\s*(?:id|no|number))', 'sst', 'gst', 'vat']);
  const grandTotal = labelledAmount(text, ['grand\\s*total', 'invoice\\s*total', 'total\\s*due', 'amount\\s*due', 'balance\\s*due', 'total(?!\\s*(?:quantity|weight|items?))']);
  const declaredWeight = labelledAmount(text, ['declared\\s*weight', 'gross\\s*weight', 'net\\s*weight', 'shipment\\s*weight', 'weight']);
  const quantity = labelledAmount(text, ['total\\s*quantity', 'quantity', 'total\\s*units', 'units']);
  const lineItems = extractTextLineItems(text);
  const id = crypto.randomUUID();
  return {
    id, batchId: args.batchId, sourceFile: args.sourceFile, sourceKind: args.sourceKind,
    mimeType: args.mimeType ?? '', documentType: kind, documentId, referenceId, date, vendor, taxId,
    currency: inferCurrency(text), lineItems, subtotal, tax, grandTotal, declaredWeight, quantity,
    rawText: text, fingerprint: '', reasons: [], status: 'review', matchedDocumentIds: [],
    discrepancyAmount: 0, processedAt: Date.now(), previewUrl: args.previewUrl
  };
}

function normalizedHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function spreadsheetValue(row: Record<string, unknown>, aliases: string[]): unknown {
  const entries = Object.entries(row);
  for (const alias of aliases) {
    const target = normalizedHeader(alias);
    const found = entries.find(([key]) => normalizedHeader(key) === target);
    if (found) return found[1];
  }
  for (const alias of aliases) {
    const target = normalizedHeader(alias);
    const found = entries.find(([key]) => normalizedHeader(key).includes(target) && target.length >= 6);
    if (found) return found[1];
  }
  return '';
}

function asText(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value === null || value === undefined ? '' : String(value).trim();
}

function draftFromSheetRow(row: Record<string, unknown>, sourceFile: string, batchId: string, sheetName: string, rowIndex: number, previewUrl?: string): AuditDocument {
  const documentId = asText(spreadsheetValue(row, ['document number', 'document id', 'document reference id', 'reference id', 'ref id', 'invoice id', 'invoice number', 'invoice no', 'bill number', 'bill no', 'receipt number', 'po number', 'purchase order number', 'bol number', 'bill of lading number', 'consignment note number', 'id']));
  const rawKind = asText(spreadsheetValue(row, ['document type', 'type', 'document']));
  const vendor = asText(spreadsheetValue(row, ['vendor', 'supplier', 'seller', 'customer', 'company', 'billed by']));
  const referenceId = asText(spreadsheetValue(row, ['reference', 'reference id', 'ref id', 'po reference', 'po number', 'purchase order', 'order reference', 'shipment reference']));
  const date = asText(spreadsheetValue(row, ['date', 'invoice date', 'document date']));
  const taxId = asText(spreadsheetValue(row, ['tax id', 'tax registration id', 'tax number', 'vat id', 'vat number', 'gst id', 'gst number', 'sst id', 'sst number', 'registration id', 'registration number', 'tin']));
  const currency = asText(spreadsheetValue(row, ['currency', 'currency code'])) || 'UNK';
  const subtotal = parseLooseNumber(spreadsheetValue(row, ['subtotal', 'sub total']));
  const tax = parseLooseNumber(spreadsheetValue(row, ['tax amount', 'tax', 'sst', 'gst', 'vat']));
  const grandTotal = parseLooseNumber(spreadsheetValue(row, ['grand total', 'invoice total', 'total due', 'amount due', 'document total', 'total']));
  const declaredWeight = parseLooseNumber(spreadsheetValue(row, ['declared weight kg', 'declared weight', 'gross weight', 'net weight', 'weight kg', 'weight']));
  const quantity = parseLooseNumber(spreadsheetValue(row, ['total quantity', 'quantity', 'qty', 'units']));
  const description = asText(spreadsheetValue(row, ['description', 'item description', 'product', 'item', 'service']));
  const qty = parseLooseNumber(spreadsheetValue(row, ['line quantity', 'item quantity', 'qty', 'quantity']));
  const unitPrice = parseLooseNumber(spreadsheetValue(row, ['unit price', 'unit cost', 'rate', 'price']));
  const lineAmount = parseLooseNumber(spreadsheetValue(row, ['line amount', 'line total', 'line total amount', 'extended amount', 'amount per line', 'amount']));
  const amount = lineAmount ?? (qty !== null && unitPrice !== null ? qty * unitPrice : null);
  const lineItems = amount !== null && (description || qty !== null || unitPrice !== null)
    ? [newLine(description || 'Spreadsheet row ' + rowIndex, amount, qty, unitPrice)] : [];
  const inferredKind = rawKind.toLowerCase().includes('purchase') || /^po[-_]/i.test(documentId) ? 'Purchase Order'
    : rawKind.toLowerCase().includes('pack') ? 'Packing List'
      : rawKind.toLowerCase().includes('consign') || rawKind.toLowerCase().includes('lading') || rawKind.toLowerCase() === 'bol' || /^(?:bl|bol)[-_]/i.test(documentId) ? 'Consignment Note / BOL'
        : rawKind.toLowerCase().includes('receipt') ? 'Receipt'
          : rawKind.toLowerCase().includes('invoice') || /^(?:inv|bill)[-_]/i.test(documentId) ? 'Invoice'
            : 'Unknown';
  return {
    id: crypto.randomUUID(), batchId, sourceFile, sourceKind: 'Spreadsheet', mimeType: '', documentType: inferredKind,
    documentId, referenceId, date, vendor, taxId, currency: currency.toUpperCase(), lineItems,
    subtotal, tax, grandTotal, declaredWeight, quantity, rawText: sheetName + ' row ' + rowIndex + ': ' + JSON.stringify(row),
    fingerprint: '', reasons: [], status: 'review', matchedDocumentIds: [], discrepancyAmount: 0,
    processedAt: Date.now(), previewUrl
  };
}

export function parseSpreadsheetRows(args: {
  rows: Array<Record<string, unknown>>;
  sourceFile: string;
  batchId: string;
  sheetName: string;
  previewUrl?: string;
}): AuditDocument[] {
  const grouped = new Map<string, AuditDocument>();
  args.rows.forEach((row, index) => {
    const draft = draftFromSheetRow(row, args.sourceFile, args.batchId, args.sheetName, index + 2, args.previewUrl);
    const key = draft.documentId
      ? [draft.documentType, normalizedHeader(draft.documentId), normalizedHeader(draft.vendor), draft.referenceId && normalizedHeader(draft.referenceId), draft.grandTotal === null ? '' : draft.grandTotal.toFixed(2)].join('|')
      : 'row-' + index;
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, draft);
      return;
    }
    existing.lineItems.push(...draft.lineItems);
    if (!existing.referenceId) existing.referenceId = draft.referenceId;
    if (!existing.date) existing.date = draft.date;
    if (!existing.vendor) existing.vendor = draft.vendor;
    if (!existing.taxId) existing.taxId = draft.taxId;
    if (existing.subtotal === null) existing.subtotal = draft.subtotal;
    if (existing.tax === null) existing.tax = draft.tax;
    if (existing.grandTotal === null) existing.grandTotal = draft.grandTotal;
    if (existing.declaredWeight === null) existing.declaredWeight = draft.declaredWeight;
    if (existing.quantity === null) existing.quantity = draft.quantity;
    if (existing.documentType === 'Unknown') existing.documentType = draft.documentType;
    existing.rawText += '\n' + draft.rawText;
  });
  return [...grouped.values()];
}

export function money(value: number | null, currency: string): string {
  if (value === null || !Number.isFinite(value)) return 'Not detected';
  try {
    if (/^[A-Z]{3}$/.test(currency) && currency !== 'UNK') return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value);
    return value.toFixed(2) + (currency ? ' ' + currency : '');
  } catch {
    return value.toFixed(2) + ' ' + currency;
  }
}

function cleanReference(value: string): string {
  return normalizedHeader(value);
}

function isInvoiceLike(kind: DocumentKind): boolean {
  return kind === 'Invoice' || kind === 'Receipt' || kind === 'Consignment Note / BOL';
}

function baseReasons(doc: AuditDocument): { reasons: string[]; discrepancyAmount: number } {
  const reasons: string[] = [];
  let discrepancyAmount = 0;
  if (!doc.documentId.trim()) reasons.push('Missing mandatory field: Document / Reference ID.');
  if (!doc.vendor.trim()) reasons.push('Missing mandatory field: Vendor / Customer name.');
  const totalRequired = doc.documentType !== 'Packing List' && doc.documentType !== 'Consignment Note / BOL';
  if (totalRequired && (doc.grandTotal === null || doc.grandTotal <= 0)) reasons.push('Missing or invalid mandatory field: Grand Total must be greater than zero.');
  const itemizedKind = doc.documentType === 'Invoice' || doc.documentType === 'Purchase Order' || doc.documentType === 'Receipt' || doc.documentType === 'Unknown';
  if (itemizedKind && doc.lineItems.length === 0) reasons.push('No line-item amounts were detected, so the item subtotal could not be independently checked.');
  if (itemizedKind && doc.lineItems.length > 0 && doc.subtotal === null) reasons.push('Subtotal was not detected, so line-item math could not be verified.');
  if (itemizedKind && doc.subtotal !== null && doc.tax === null && doc.grandTotal !== null) reasons.push('Tax amount was not detected, so subtotal plus tax could not be checked against Grand Total.');
  for (const item of doc.lineItems) {
    if (item.quantity === null || item.unitPrice === null) continue;
    const expectedLineAmount = item.quantity * item.unitPrice;
    const lineDelta = Math.abs(expectedLineAmount - item.amount);
    if (lineDelta > 0.02) {
      reasons.push('Line calculation mismatch: ' + item.description + ' calculates to ' + money(expectedLineAmount, doc.currency) + ' from quantity and unit price, but line amount is ' + money(item.amount, doc.currency) + ' (difference ' + money(lineDelta, doc.currency) + ').');
      discrepancyAmount = Math.max(discrepancyAmount, lineDelta);
    }
  }
  if (doc.lineItems.length > 0 && doc.subtotal !== null) {
    const sum = doc.lineItems.reduce((total, item) => total + item.amount, 0);
    const delta = Math.abs(sum - doc.subtotal);
    if (delta > 0.02) {
      reasons.push('Line-item math mismatch: line items total ' + money(sum, doc.currency) + ' but subtotal is ' + money(doc.subtotal, doc.currency) + ' (difference ' + money(delta, doc.currency) + ').');
      discrepancyAmount = Math.max(discrepancyAmount, delta);
    }
  }
  if (doc.subtotal !== null && doc.tax !== null && doc.grandTotal !== null) {
    const expected = doc.subtotal + doc.tax;
    const delta = Math.abs(expected - doc.grandTotal);
    if (delta > 0.02) {
      reasons.push('Tax math mismatch: subtotal plus tax is ' + money(expected, doc.currency) + ' but Grand Total is ' + money(doc.grandTotal, doc.currency) + ' (difference ' + money(delta, doc.currency) + ').');
      discrepancyAmount = Math.max(discrepancyAmount, delta);
    }
  }
  return { reasons, discrepancyAmount };
}

export async function auditIncoming(drafts: AuditDocument[], history: AuditDocument[]): Promise<AuditDocument[]> {
  const incoming: AuditDocument[] = [];
  const seenFingerprints = new Map<string, AuditDocument>();
  const historicalFingerprints = new Map<string, AuditDocument>();
  for (const item of history) {
    if (!item.fingerprint) continue;
    const existing = historicalFingerprints.get(item.fingerprint);
    if (!existing || item.processedAt < existing.processedAt) historicalFingerprints.set(item.fingerprint, item);
  }
  for (const original of drafts) {
    const doc: AuditDocument = { ...original, reasons: [], matchedDocumentIds: [], duplicateOf: undefined, discrepancyAmount: 0 };
    if (doc.documentId.trim() && doc.vendor.trim() && doc.grandTotal !== null) {
      doc.fingerprint = await digest({
        documentId: doc.documentId.trim().toLowerCase(),
        vendor: doc.vendor.trim().toLowerCase(),
        total: Number(doc.grandTotal.toFixed(2))
      });
      const historical = historicalFingerprints.get(doc.fingerprint);
      const sameBatch = seenFingerprints.get(doc.fingerprint);
      const duplicate = historical ?? sameBatch;
      if (duplicate) {
        doc.duplicateOf = duplicate.id;
        doc.reasons.push('Duplicate Alert: Already processed on ' + new Date(duplicate.processedAt).toLocaleDateString() + ' in ' + duplicate.sourceFile + '.');
      } else {
        seenFingerprints.set(doc.fingerprint, doc);
      }
    }
    const base = baseReasons(doc);
    doc.reasons.push(...base.reasons);
    doc.discrepancyAmount += base.discrepancyAmount;
    incoming.push(doc);
  }

  const matchingPool = [...incoming, ...history];
  const incomingIds = new Set(incoming.map(item => item.id));
  const documentsByReference = new Map<string, AuditDocument[]>();
  for (const item of matchingPool) {
    const reference = cleanReference(item.referenceId || (item.documentType === 'Purchase Order' ? item.documentId : ''));
    if (!reference) continue;
    const grouped = documentsByReference.get(reference) ?? [];
    grouped.push(item);
    documentsByReference.set(reference, grouped);
  }
  for (const doc of incoming) {
    const reference = cleanReference(doc.referenceId || (doc.documentType === 'Purchase Order' ? doc.documentId : ''));
    if (!reference) continue;
    const counterparts = (documentsByReference.get(reference) ?? []).filter(other => other.id !== doc.id);
    for (const other of counterparts) {
      const purchaseOrder = doc.documentType === 'Purchase Order' ? doc : other.documentType === 'Purchase Order' ? other : null;
      const invoice = isInvoiceLike(doc.documentType) ? doc : isInvoiceLike(other.documentType) ? other : null;
      if (purchaseOrder && invoice && purchaseOrder.grandTotal !== null && invoice.grandTotal !== null) {
        const currencyUnverified = purchaseOrder.currency === 'UNK' || invoice.currency === 'UNK';
        const currencyMismatch = !currencyUnverified && purchaseOrder.currency !== invoice.currency;
        const delta = invoice.grandTotal - purchaseOrder.grandTotal;
        const target = incomingIds.has(invoice.id) ? invoice : incomingIds.has(purchaseOrder.id) ? purchaseOrder : null;
        if (currencyUnverified && target) {
          const reason = 'Currency could not be confirmed for the Invoice and Purchase Order. Confirm both currency codes before matching totals.';
          if (!target.reasons.includes(reason)) target.reasons.push(reason);
        } else if (currencyMismatch && target) {
          const reason = 'Currency Mismatch: Invoice uses ' + invoice.currency + ' while Purchase Order uses ' + purchaseOrder.currency + '. Convert or confirm the agreed currency before matching totals.';
          if (!target.reasons.includes(reason)) target.reasons.push(reason);
        } else if (Math.abs(delta) > 0.02 && target) {
          const reason = 'Purchase Order mismatch: Invoice ' + invoice.documentId + ' is ' + money(invoice.grandTotal, invoice.currency) + '; Purchase Order ' + purchaseOrder.documentId + ' is ' + money(purchaseOrder.grandTotal, purchaseOrder.currency) + ' (' + (delta > 0 ? 'over by ' : 'under by ') + money(Math.abs(delta), invoice.currency) + ').';
          if (!target.reasons.includes(reason)) {
            target.reasons.push(reason);
            target.discrepancyAmount = Math.max(target.discrepancyAmount, Math.abs(delta));
          }
        }
      }
      const packingList = doc.documentType === 'Packing List' ? doc : other.documentType === 'Packing List' ? other : null;
      const shippingRecord = doc.documentType === 'Packing List' ? other : other.documentType === 'Packing List' ? doc : null;
      if (packingList && shippingRecord && (isInvoiceLike(shippingRecord.documentType) || shippingRecord.documentType === 'Unknown')) {
        if (packingList.declaredWeight !== null && shippingRecord.declaredWeight !== null) {
          const delta = packingList.declaredWeight - shippingRecord.declaredWeight;
          if (Math.abs(delta) > 0.02) {
            const reason = 'Weight Mismatch: ' + shippingRecord.documentType + ' says ' + shippingRecord.declaredWeight.toLocaleString('en-US') + ' kg, Packing List says ' + packingList.declaredWeight.toLocaleString('en-US') + ' kg (' + (delta > 0 ? '+' : '') + delta.toLocaleString('en-US') + ' kg from document to packing list).';
            const target = incomingIds.has(shippingRecord.id) ? shippingRecord : incomingIds.has(packingList.id) ? packingList : null;
            if (target && !target.reasons.includes(reason)) target.reasons.push(reason);
          }
        }
        if (packingList.quantity !== null && shippingRecord.quantity !== null) {
          const delta = packingList.quantity - shippingRecord.quantity;
          if (Math.abs(delta) > 0.02) {
            const reason = 'Quantity Mismatch: ' + shippingRecord.quantity + ' on ' + shippingRecord.documentType + '; ' + packingList.quantity + ' on Packing List (' + (delta > 0 ? '+' : '') + delta + ' units from document to packing list).';
            const target = incomingIds.has(shippingRecord.id) ? shippingRecord : incomingIds.has(packingList.id) ? packingList : null;
            if (target && !target.reasons.includes(reason)) target.reasons.push(reason);
          }
        }
      }
      if (incomingIds.has(doc.id) && !doc.matchedDocumentIds.includes(other.id)) doc.matchedDocumentIds.push(other.id);
    }
  }

  return incoming.map(doc => ({
    ...doc,
    status: doc.reasons.length ? 'review' : 'approved',
    discrepancyAmount: Number(doc.discrepancyAmount.toFixed(2))
  }));
}

export function disputeMessage(doc: AuditDocument, matches: AuditDocument[]): string {
  const matchedContext = matches.length ? '\nMatched documents: ' + matches.map(item => item.documentType + ' ' + item.documentId).join(', ') : '';
  const reasons = doc.reasons.length ? doc.reasons : ['This document needs a manual confirmation.'];
  const details = reasons.map(reason => '- ' + reason).join('\n');
  return 'Hello,\n\nCould you please review the following document before we proceed?\n\nDocument: ' + (doc.documentId || 'Not detected') +
    '\nSupplier: ' + (doc.vendor || 'Not detected') +
    '\nReference: ' + (doc.referenceId || 'Not detected') +
    '\nGrand Total: ' + money(doc.grandTotal, doc.currency) +
    '\n\nItems to confirm:\n' + details +
    matchedContext + '\n\nPlease confirm the correct figures and share an amended document if needed. Thank you.';
}
