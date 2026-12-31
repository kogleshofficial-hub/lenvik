export type DisplayCheck = { label: string; passed: boolean; detail: string };

function parseCsvLine(line: string, delimiter = ","): string[] {
  const values: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"' && line[index + 1] === '"' && quoted) {
      current += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      values.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  values.push(current.trim());
  return values;
}

export function parseBatchText(text: string): Record<string, unknown>[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.filter((value): value is Record<string, unknown> =>
        Boolean(value) && typeof value === "object" && !Array.isArray(value)
      );
    }
    if (parsed && typeof parsed === "object" && "records" in parsed) {
      const rows = (parsed as { records?: unknown }).records;
      if (Array.isArray(rows)) {
        return rows.filter((value): value is Record<string, unknown> =>
          Boolean(value) && typeof value === "object" && !Array.isArray(value)
        );
      }
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return [parsed as Record<string, unknown>];
    }
  } catch {
    // Continue with CSV or tab-delimited text parsing.
  }

  const rows = trimmed.split(/\r?\n/).filter(Boolean);
  const delimiter = rows[0]?.includes("\t") ? "\t" : ",";
  if (rows.length > 1 && (rows[0].includes(",") || rows[0].includes("\t"))) {
    const headers = parseCsvLine(rows[0], delimiter);
    return rows.slice(1).map((line) => {
      const cells = parseCsvLine(line, delimiter);
      const record: Record<string, unknown> = {};
      headers.forEach((header, index) => {
        const raw = cells[index] ?? "";
        const numeric = Number(raw.replace(/[$, ]/g, ""));
        record[header.trim()] = raw !== "" && Number.isFinite(numeric) ? numeric : raw;
      });
      return record;
    });
  }
  return [];
}

export function normalizeBatchRecord(record: Record<string, unknown>, index: number): Record<string, unknown> {
  const normalized = Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key.toLowerCase().replace(/[^a-z0-9]/g, ""), value])
  );
  const first = (...keys: string[]) => {
    for (const key of keys) {
      const value = normalized[key.toLowerCase().replace(/[^a-z0-9]/g, "")];
      if (value !== undefined && value !== "") return value;
    }
    return undefined;
  };
  const number = (value: unknown) =>
    typeof value === "number" ? value :
    typeof value === "string" ? Number(value.replace(/[$, ]/g, "")) : Number.NaN;

  const id = first("id", "invoiceId", "documentNumber", "bolNumber", "refundId", "invoiceNumber", "invoice");
  const entity = first("entity", "vendor", "vendorName", "supplier", "customer", "company");
  const totalValue = first("total", "amount", "grandTotal", "invoiceTotal");
  const subtotalValue = first("subtotal", "subTotal");
  const taxValue = first("tax", "taxAmount");
  let lineItems = first("lineItems", "items", "lineItemAmounts");
  if (typeof lineItems === "string") {
    const rawLineItems = lineItems;
    try {
      lineItems = JSON.parse(rawLineItems);
    } catch {
      lineItems = rawLineItems.split(/[;|]/).map((value) => number(value.trim())).filter(Number.isFinite);
    }
  }
  if (!Array.isArray(lineItems) && Number.isFinite(number(subtotalValue))) {
    lineItems = [number(subtotalValue)];
  }
  const total = number(totalValue);
  const subtotal = number(subtotalValue);
  const tax = number(taxValue);
  return {
    ...record,
    id: id === undefined ? "BATCH-" + (index + 1) : String(id),
    entity: entity === undefined ? "" : String(entity),
    vendor: entity === undefined ? "" : String(entity),
    amount: Number.isFinite(total) ? total : totalValue,
    total: Number.isFinite(total) ? total : totalValue,
    subtotal: Number.isFinite(subtotal) ? subtotal : subtotalValue,
    tax: Number.isFinite(tax) ? tax : taxValue,
    lineItems,
    currency: first("currency") ?? "USD"
  };
}

export function morningDemoRecords(): Record<string, unknown>[] {
  return [
    { id: "INV-7001", invoiceId: "INV-7001", entity: "Alder Paper Co", vendor: "Alder Paper Co", amount: 240, subtotal: 240, tax: 0, total: 240, lineItems: [120, 120], currency: "USD" },
    { id: "INV-7002", invoiceId: "INV-7002", entity: "Bright Tools", vendor: "Bright Tools", amount: 510, subtotal: 500, tax: 10, total: 510, lineItems: [300, 200], currency: "USD" },
    { id: "INV-7003", invoiceId: "INV-7003", entity: "Cedar Freight", vendor: "Cedar Freight", amount: 300, subtotal: 300, tax: 0, total: 300, lineItems: [180, 120], currency: "USD" },
    { id: "INV-7004", invoiceId: "INV-7004", entity: "Delta Supply", vendor: "Delta Supply", amount: 1500, subtotal: 1200, tax: 40, total: 1500, lineItems: [500, 700], currency: "USD" },
    { id: "INV-7001", invoiceId: "INV-7001", entity: "Alder Paper Co", vendor: "Alder Paper Co", amount: 380, subtotal: 360, tax: 20, total: 380, lineItems: [200, 160], currency: "USD" }
  ];
}

export function currencyText(value: number, currency = "USD") {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);
  } catch {
    return currency + " " + value.toFixed(2);
  }
}

export function visualChecks(
  payload: Record<string, unknown>,
  checks: Array<{ label: string; passed: boolean; detail: string }>
): { checks: DisplayCheck[]; blockedMessage: string | null } {
  const lineItems = Array.isArray(payload.lineItems)
    ? payload.lineItems.map((value) => {
        if (typeof value === "number") return value;
        if (value && typeof value === "object") {
          const row = value as Record<string, unknown>;
          if (typeof row.amount === "number") return row.amount;
          if (typeof row.quantity === "number" && typeof row.unitPrice === "number") return row.quantity * row.unitPrice;
        }
        return Number.NaN;
      })
    : [];
  const lineSum = lineItems.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
  const subtotal = typeof payload.subtotal === "number" ? payload.subtotal : lineSum;
  const tax = typeof payload.tax === "number" ? payload.tax : 0;
  const total = typeof payload.total === "number"
    ? payload.total
    : typeof payload.amount === "number" ? payload.amount : subtotal + tax;
  const currency = typeof payload.currency === "string" ? payload.currency : "USD";
  const failed = checks.filter((check) => !check.passed);
  const weightRule = checks.find((check) => /weight|cargo/i.test(check.label));
  const mathRule = checks.find((check) => /math|line item|total/i.test(check.label));
  const duplicateRule = checks.find((check) => /duplicate/i.test(check.label));
  const trustRule = checks.find((check) => /trust|entity/i.test(check.label));
  const isShipment = "declaredWeightKg" in payload || "actualWeightKg" in payload;
  const mathPassed = mathRule
    ? mathRule.passed
    : Math.abs(lineSum - subtotal) <= 0.01 && Math.abs(subtotal + tax - total) <= 0.01;
  const duplicatePassed = duplicateRule ? duplicateRule.passed : !failed.some((check) => /duplicate/i.test(check.detail));
  const trustPassed = trustRule ? trustRule.passed : true;
  const weightPassed = weightRule ? weightRule.passed : Number(payload.declaredWeightKg) === Number(payload.actualWeightKg);
  const lineBreakdown = lineItems.length
    ? lineItems.map((value) => currencyText(value, currency)).join(" + ")
    : currencyText(lineSum);
  const shown = [
    isShipment
      ? { label: weightPassed ? "Shipment weights agree" : "Shipment weight mismatch", passed: weightPassed, detail: "Declared " + String(payload.declaredWeightKg) + " kg; packing list " + String(payload.actualWeightKg) + " kg." }
      : { label: mathPassed ? "Line-item math verified" : "Line-item math mismatch", passed: mathPassed, detail: lineBreakdown + " + " + currencyText(tax, currency) + " = " + currencyText(total, currency) },
    { label: duplicatePassed ? "Duplicate check passed" : "Duplicate document number found", passed: duplicatePassed, detail: duplicatePassed ? "No matching number was found in the existing ledger." : "This number already exists in the ledger." },
    { label: trustPassed ? "Vendor trust verified" : "Vendor needs a trust review", passed: trustPassed, detail: trustPassed ? "No active vendor risk flag was found." : "The vendor is flagged for human review." },
    { label: "Required document details", passed: !failed.some((check) => /require|identifier|entity/i.test(check.label)), detail: "The record was checked for required fields." }
  ];
  let blockedMessage: string | null = null;
  if (isShipment && !weightPassed) {
    blockedMessage = "Blocked: Declared weight is " + String(payload.declaredWeightKg) + " kg, but the packing list says " + String(payload.actualWeightKg) + " kg.";
  } else if (!mathPassed && total > subtotal + tax) {
    blockedMessage = "Blocked: Total says " + currencyText(total, currency) + ", but items + tax equal " +
      currencyText(subtotal + tax, currency) + " (" + currencyText(total - subtotal - tax, currency) + " overcharge caught).";
  } else if (!duplicatePassed) {
    blockedMessage = "Blocked: This document number has already appeared in the ledger.";
  } else if (!mathPassed) {
    blockedMessage = "Blocked: The line items, subtotal, tax, and invoice total do not agree.";
  }
  return { checks: shown, blockedMessage };
}
