export type FreightDocumentKind = "bill-of-lading" | "commercial-invoice" | "packing-list" | "unknown";
export type FreightDocument = {
  source: string;
  kind: FreightDocumentKind;
  containerNumbers: string[];
  sealNumbers: string[];
  packageCount: number | null;
  grossWeightKg: number | null;
  netWeightKg: number | null;
  invoiceValue: number | null;
  currency: string | null;
  hsCodes: string[];
  incoterms: string[];
  eta: string | null;
  portFreeDays: number | null;
  vendor: string | null;
};
export type FreightCheck = {
  rule: string;
  passed: boolean;
  detail: string;
  sources: string[];
  severity: "error" | "warning" | "passed";
};
export type FreightAudit = {
  status: "passed" | "review" | "blocked";
  checks: FreightCheck[];
  documents: FreightDocument[];
  freeTime: null | { deadline: string; remainingHours: number; remainingDays: number; status: "expired" | "urgent" | "safe" };
  summary: { errors: number; warnings: number; passed: number };
};
const INCOTERMS = new Set(["EXW", "FCA", "CPT", "CIP", "DAP", "DPU", "DDP", "FAS", "FOB", "CFR", "CIF"]);
const LETTER_VALUES: Record<string, number> = {
  A: 10, B: 12, C: 13, D: 14, E: 15, F: 16, G: 17, H: 18, I: 19, J: 20,
  K: 21, L: 23, M: 24, N: 25, O: 26, P: 27, Q: 28, R: 29, S: 30, T: 31,
  U: 32, V: 34, W: 35, X: 36, Y: 37, Z: 38
};
export function iso6346CheckDigit(container: string): { valid: boolean; expected: number | null; actual: number | null; normalized: string; detail: string } {
  const normalized = container.toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z]{3}[UJZ]\d{7}$/.test(normalized)) {
    return { valid: false, expected: null, actual: null, normalized, detail: "Expected 3 owner letters, category U/J/Z, 6 serial digits, and 1 check digit." };
  }
  let sum = 0;
  for (let index = 0; index < 10; index += 1) {
    const character = normalized[index];
    const value = /\d/.test(character) ? Number(character) : LETTER_VALUES[character];
    sum += value * (2 ** index);
  }
  const remainder = sum % 11;
  const expected = remainder === 10 ? 0 : remainder;
  const actual = Number(normalized[10]);
  return {
    valid: expected === actual,
    expected,
    actual,
    normalized,
    detail: expected === actual
      ? `${normalized} passes ISO 6346. Calculated check digit: ${expected}.`
      : `${normalized} fails ISO 6346. Expected check digit ${expected}, received ${actual}.`
  };
}
export function validateHsCode(value: string): boolean {
  return /^\d{6}(?:\d{2}){0,2}\d{0,2}$/.test(value.replace(/[ .-]/g, "")) && /^\d{6,10}$/.test(value.replace(/[ .-]/g, ""));
}
export function validateIncoterm(value: string): boolean {
  return INCOTERMS.has(value.trim().toUpperCase());
}
function firstMatch(text: string, patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}
function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const parsed = Number(value.replace(/[,$€£\s,]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}
function fieldValue(data: Record<string, unknown>, names: string[]): unknown {
  const entries = Object.entries(data);
  for (const name of names) {
    const match = entries.find(([key]) => key.toLowerCase().replace(/[^a-z0-9]/g, "") === name.toLowerCase().replace(/[^a-z0-9]/g, ""));
    if (match) return match[1];
  }
  return undefined;
}
function allMatches(text: string, expression: RegExp): string[] {
  const values = new Set<string>();
  for (const match of text.matchAll(expression)) if (match[0]) values.add(match[0].replace(/\s+/g, "").toUpperCase());
  return [...values];
}
function weightKg(value: string | null): number | null {
  if (!value) return null;
  const match = value.match(/([\d,.]+)\s*(kg|kgs|kilograms?|lb|lbs|pounds?)?/i);
  if (!match) return null;
  const amount = numberValue(match[1]);
  if (amount === null) return null;
  return /^(lb|lbs|pound)/i.test(match[2] || "") ? amount * 0.45359237 : amount;
}
export function parseFreightDocument(input: string | Record<string, unknown>, source = "document"): FreightDocument {
  const text = typeof input === "string" ? input : JSON.stringify(input, null, 2);
  let data: Record<string, unknown> = typeof input === "string" ? {} : input;
  if (typeof input === "string") {
    const trimmed = input.trimStart();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed: unknown = JSON.parse(input);
        if (Array.isArray(parsed)) {
          data = parsed[0] && typeof parsed[0] === "object" ? parsed[0] as Record<string, unknown> : {};
        } else if (parsed && typeof parsed === "object") {
          const record = parsed as Record<string, unknown>;
          const rows = Array.isArray(record.rows) ? record.rows : [];
          data = rows.find(row => row && typeof row === "object") as Record<string, unknown> || record;
        } else {
          data = {};
        }
      } catch { data = {}; }
    }
  }
  const combined = source + " " + text;
  const lower = combined.toLowerCase();
  const kind: FreightDocumentKind = /bill of lading|\bbol\b|\bbl\b/i.test(lower) ? "bill-of-lading"
    : /commercial invoice|invoice/i.test(lower) ? "commercial-invoice"
      : /packing list|packing slip/i.test(lower) ? "packing-list" : "unknown";
  const containers = new Set<string>(allMatches(text, /\b[A-Z]{3}\s?[UJZ]\s?\d{6}\s?\d\b/gi).map(value => value.replace(/\s/g, "")));
  const directContainer = fieldValue(data, ["containerNumber", "containerNo", "container", "equipmentNumber", "containerNumbers"]);
  if (typeof directContainer === "string") containers.add(directContainer.replace(/\s/g, "").toUpperCase());
  else if (Array.isArray(directContainer)) for (const value of directContainer) if (typeof value === "string") containers.add(value.replace(/\s/g, "").toUpperCase());
  const seals = new Set<string>();
  for (const match of text.matchAll(/(?:seal(?:\s*(?:no|number|#))?)\s*[:#-]?\s*([A-Z0-9-]{4,})/gi)) if (match[1]) seals.add(match[1].toUpperCase());
  const directSeal = fieldValue(data, ["sealNumber", "sealNo", "seal", "sealNumbers"]);
  if (typeof directSeal === "string" && directSeal.trim()) seals.add(directSeal.trim().toUpperCase());
  else if (Array.isArray(directSeal)) for (const value of directSeal) if (typeof value === "string" && value.trim()) seals.add(value.trim().toUpperCase());
   const grossRaw = firstMatch(text, [/(?:gross(?:\s+weight)?|gross\s*wt|gw)\s*[:#-]?\s*([\d,.]+\s*(?:kg|kgs|kilograms?|lb|lbs)?)/i]);
  const netRaw = firstMatch(text, [/(?:net(?:\s+weight)?|net\s*wt|nw)\s*[:#-]?\s*([\d,.]+\s*(?:kg|kgs|kilograms?|lb|lbs)?)/i]);
  const directGross = numberValue(fieldValue(data, ["grossWeightKg", "grossWeight", "grossWt"]));
  const directNet = numberValue(fieldValue(data, ["netWeightKg", "netWeight", "netWt"]));
  const packageDirect = numberValue(fieldValue(data, ["packageCount", "packages", "cartons", "cartonCount", "totalPackages"]));
  const packageRaw = firstMatch(text, [/(?:total\s+)?(?:packages|cartons|cases|pieces|pallets)\s*[:#-]?\s*([\d,]+)/i]);
  const invoiceDirect = numberValue(fieldValue(data, ["invoiceValue", "grandTotal", "totalValue", "amountDue", "total"]));
  const invoiceRaw = firstMatch(text, [/(?:invoice\s+total|grand\s+total|amount\s+due|total\s+value|total)\s*[:#-]?\s*[$€£]?\s*([\d,.]+)/i]);
  const currency = typeof fieldValue(data, ["currency"]) === "string"
    ? String(fieldValue(data, ["currency"])).toUpperCase()
    : firstMatch(text, [/\b(USD|EUR|GBP|MYR|SGD|AUD|CAD|JPY)\b/i])?.toUpperCase() ?? null;
  const hsCodes = new Set<string>();
  for (const match of text.matchAll(/(?:hs\s*code|tariff\s*code)\s*[:#-]?\s*(\d{6,10})/gi)) if (match[1]) hsCodes.add(match[1]);
  const directHs = fieldValue(data, ["hsCode", "hs", "tariffCode"]);
  if (typeof directHs === "string") hsCodes.add(directHs.replace(/\D/g, ""));
  const incoterms = new Set<string>();
  for (const match of text.matchAll(/\b(FOB|CIF|EXW|DDP|CFR|FCA|DAP)\b/gi)) if (match[1]) incoterms.add(match[1].toUpperCase());
  const directIncoterm = fieldValue(data, ["incoterm", "incoterms"]);
  if (typeof directIncoterm === "string") incoterms.add(directIncoterm.toUpperCase());
  const eta = typeof fieldValue(data, ["eta", "vesselArrivalDate", "arrivalDate"]) === "string"
    ? String(fieldValue(data, ["eta", "vesselArrivalDate", "arrivalDate"]))
    : firstMatch(text, [/(?:vessel\s+arrival|arrival\s+date|eta)\s*[:#-]?\s*(\d{4}-\d{2}-\d{2})/i]);
  const freeDays = numberValue(fieldValue(data, ["portFreeDays", "freeDays", "freeTimeDays"])) ?? numberValue(firstMatch(text, [/(?:port\s+)?free\s*(?:time\s*)?days\s*[:#-]?\s*(\d+)/i]) || "");
  const vendor = fieldValue(data, ["vendor", "supplier", "shipper", "exporter", "seller"]);
  return {
    source,
    kind,
    containerNumbers: [...containers],
    sealNumbers: [...seals],
    packageCount: packageDirect ?? numberValue(packageRaw),
    grossWeightKg: directGross ?? weightKg(grossRaw),
    netWeightKg: directNet ?? weightKg(netRaw),
    invoiceValue: invoiceDirect ?? numberValue(invoiceRaw),
    currency,
    hsCodes: [...hsCodes],
    incoterms: [...incoterms],
    eta: eta || null,
    portFreeDays: freeDays,
    vendor: typeof vendor === "string" ? vendor : null
  };
}
function addCheck(checks: FreightCheck[], rule: string, passed: boolean, detail: string, sources: string[] = [], severity: FreightCheck["severity"] = "error") {
  checks.push({ rule, passed, detail, sources, severity: passed ? "passed" : severity });
}
export function auditFreightDocuments(documents: FreightDocument[], now = new Date()): FreightAudit {
  const checks: FreightCheck[] = [];
  if (documents.length < 2) addCheck(checks, "document_count >= 2", false, "Upload at least two related shipping documents.", [], "warning");
  const allContainers = [...new Set(documents.flatMap(doc => doc.containerNumbers))];
  for (const container of allContainers) {
    const result = iso6346CheckDigit(container);
    addCheck(checks, "ISO_6346_check_digit", result.valid, result.detail, documents.filter(doc => doc.containerNumbers.includes(container)).map(doc => doc.source));
  }
  const containersByDoc = documents.filter(doc => doc.containerNumbers.length).map(doc => ({ source: doc.source, values: doc.containerNumbers.slice().sort().join(",") }));
  if (containersByDoc.length > 1) {
    const baseline = containersByDoc[0].values;
    addCheck(checks, "BL.container_numbers == invoice.container_numbers == packing_list.container_numbers", containersByDoc.every(item => item.values === baseline), containersByDoc.every(item => item.values === baseline) ? "Container numbers match across documents." : "Container numbers differ across documents: " + containersByDoc.map(item => item.source + " [" + item.values + "]").join("; "), containersByDoc.map(item => item.source));
  }
  const sealsByDoc = documents.filter(doc => doc.sealNumbers.length).map(doc => ({ source: doc.source, values: doc.sealNumbers.slice().sort().join(",") }));
  if (sealsByDoc.length > 1) {
    const baseline = sealsByDoc[0].values;
    addCheck(checks, "BL.seal_numbers == packing_list.seal_numbers", sealsByDoc.every(item => item.values === baseline), sealsByDoc.every(item => item.values === baseline) ? "Seal numbers match across supplied documents." : "Seal number discrepancy: " + sealsByDoc.map(item => item.source + " [" + item.values + "]").join("; "), sealsByDoc.map(item => item.source));
  }
  for (const doc of documents) {
    if (doc.grossWeightKg !== null && doc.netWeightKg !== null) {
      addCheck(checks, "gross_weight_kg >= net_weight_kg", doc.grossWeightKg >= doc.netWeightKg, doc.source + ": gross " + doc.grossWeightKg + " kg, net " + doc.netWeightKg + " kg.", [doc.source]);
    }
    for (const hs of doc.hsCodes) addCheck(checks, "HS_code_length in [6,10]", validateHsCode(hs), doc.source + ": HS code " + hs + (validateHsCode(hs) ? " is a valid length." : " must contain 6 to 10 digits."), [doc.source]);
    for (const term of doc.incoterms) addCheck(checks, "ICC_Incoterm in supported list", validateIncoterm(term), doc.source + ": " + term + (validateIncoterm(term) ? " is supported." : " is not in the supported list."), [doc.source]);
  }
  const weights = documents.filter(doc => doc.grossWeightKg !== null).map(doc => ({ source: doc.source, value: doc.grossWeightKg as number }));
  if (weights.length > 1) {
    const min = Math.min(...weights.map(item => item.value));
    const max = Math.max(...weights.map(item => item.value));
    const variance = min > 0 ? (max - min) / min : max === min ? 0 : 1;
    addCheck(checks, "cross_document_gross_weight_variance <= 1%", variance <= 0.01, variance <= 0.01 ? "Gross weights match within 1% variance." : "Gross weight variance is " + (variance * 100).toFixed(2) + "%: " + weights.map(item => item.source + " " + item.value + " kg").join("; "), weights.map(item => item.source));
  }
  const netWeights = documents.filter(doc => doc.netWeightKg !== null).map(doc => ({ source: doc.source, value: doc.netWeightKg as number }));
  if (netWeights.length > 1) {
    const min = Math.min(...netWeights.map(item => item.value));
    const max = Math.max(...netWeights.map(item => item.value));
    const variance = min > 0 ? (max - min) / min : max === min ? 0 : 1;
    addCheck(checks, "cross_document_net_weight_variance <= 1%", variance <= 0.01, variance <= 0.01 ? "Net weights match within 1% variance." : "Net weight variance is " + (variance * 100).toFixed(2) + "%: " + netWeights.map(item => item.source + " " + item.value + " kg").join("; "), netWeights.map(item => item.source));
  }
  const packageCounts = documents.filter(doc => doc.packageCount !== null).map(doc => ({ source: doc.source, value: doc.packageCount as number }));
  if (packageCounts.length > 1) {
    const same = packageCounts.every(item => item.value === packageCounts[0].value);
    addCheck(checks, "cross_document_package_count_match", same, same ? "Package/carton counts match." : "Package counts differ: " + packageCounts.map(item => item.source + " " + item.value).join("; "), packageCounts.map(item => item.source));
  }
  const invoiceValues = documents.filter(doc => doc.invoiceValue !== null).map(doc => ({ source: doc.source, value: doc.invoiceValue as number, currency: doc.currency }));
  if (invoiceValues.length > 1) {
    const same = invoiceValues.every(item => Math.abs(item.value - invoiceValues[0].value) <= 0.01 && item.currency === invoiceValues[0].currency);
    addCheck(checks, "cross_document_invoice_value_match", same, same ? "Invoice values and currencies match." : "Invoice value or currency differs: " + invoiceValues.map(item => item.source + " " + item.value + " " + (item.currency || "")).join("; "), invoiceValues.map(item => item.source));
  }
  let freeTime: FreightAudit["freeTime"] = null;
  const etaDoc = documents.find(doc => doc.eta && doc.portFreeDays !== null);
  if (etaDoc?.eta && etaDoc.portFreeDays !== null) {
    const etaDate = new Date(etaDoc.eta);
    if (!Number.isNaN(etaDate.getTime()) && etaDoc.portFreeDays >= 0) {
      const deadline = new Date(etaDate.getTime() + etaDoc.portFreeDays * 86400000);
      const remainingHours = (deadline.getTime() - now.getTime()) / 3600000;
      const status = remainingHours < 0 ? "expired" : remainingHours <= 48 ? "urgent" : "safe";
      freeTime = { deadline: deadline.toISOString(), remainingHours, remainingDays: remainingHours / 24, status };
      addCheck(checks, "free_time_remaining_hours > 48", remainingHours > 48, status === "expired" ? "Free time expired at " + deadline.toISOString() : status === "urgent" ? "Free time ends within 48 hours at " + deadline.toISOString() : "Free time remains until " + deadline.toISOString(), [etaDoc.source], status === "safe" ? "passed" : "warning");
    }
  }
  const errors = checks.filter(check => !check.passed && check.severity === "error").length;
  const warnings = checks.filter(check => !check.passed && check.severity === "warning").length;
  const passed = checks.filter(check => check.passed).length;
  return { status: errors ? "blocked" : warnings ? "review" : "passed", checks, documents, freeTime, summary: { errors, warnings, passed } };
}
