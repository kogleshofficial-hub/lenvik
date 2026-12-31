"use client";

import { useEffect, useState } from "react";

export type DocumentCheck = {
  label: string;
  passed: boolean;
  detail?: string;
};

type DocumentCardProps = {
  payload: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  status?: "ready" | "checking" | "approved" | "review" | "rejected";
  checks?: DocumentCheck[];
  scanning?: boolean;
  scanStep?: number;
  blockedMessage?: string | null;
};

const numberValue = (value: unknown, fallback = 0) =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

function money(value: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value);
  } catch {
    return "$" + value.toFixed(2);
  }
}

export default function DocumentCard({
  payload,
  onChange,
  status = "ready",
  checks = [],
  scanning = false,
  scanStep = -1,
  blockedMessage
}: DocumentCardProps) {
  const [view, setView] = useState<"visual" | "json">("visual");
  const [rawText, setRawText] = useState(JSON.stringify(payload, null, 2));
  useEffect(() => { setRawText(JSON.stringify(payload, null, 2)); }, [payload]);
  const items = Array.isArray(payload.lineItems) ? payload.lineItems : [];
  const lineValues = items.map((item) => {
    if (typeof item === "number") return item;
    if (item && typeof item === "object" && "amount" in item) {
      return numberValue((item as { amount?: unknown }).amount);
    }
    return 0;
  });
  const lineSum = lineValues.reduce((sum, value) => sum + value, 0);
  const currency = typeof payload.currency === "string" ? payload.currency : "USD";
  const subtotal = numberValue(payload.subtotal, lineSum);
  const tax = numberValue(payload.tax, 0);
  const total = numberValue(payload.total, numberValue(payload.amount, subtotal + tax));
  const identifier = String(payload.invoiceId ?? payload.bolNumber ?? payload.refundId ?? payload.id ?? "");
  const vendor = String(payload.vendor ?? payload.entity ?? "");
  const isShipment = "declaredWeightKg" in payload || "actualWeightKg" in payload;
  const stamp = scanning ? "CHECKING" : status === "approved" ? "VERIFIED" : status === "review" ? "NEEDS APPROVAL" : status === "rejected" ? "BLOCKED" : "READY";

  const update = (key: string, value: unknown) => {
    const next = { ...payload, [key]: value };
    if (key === "total") next.amount = value;
    if (key === "vendor") next.entity = value;
    if (key === "invoiceId" || key === "bolNumber" || key === "refundId") next.id = value;
    onChange(next);
  };

  const updateLine = (index: number, value: number) => {
    const next = [...lineValues];
    next[index] = value;
    onChange({ ...payload, lineItems: next });
  };

  return (
    <section className="document-card-shell">
      <div className="document-view-toggle" role="group" aria-label="Document view">
        <button type="button" className={view === "visual" ? "active" : ""} onClick={() => setView("visual")}>Visual Card</button>
        <button type="button" className={view === "json" ? "active" : ""} onClick={() => setView("json")}>Raw JSON</button>
      </div>
      {view === "json" ? (
        <textarea
          className="field mono document-json"
          rows={12}
          aria-label="Raw record JSON"
          value={rawText}
          onChange={(event) => {
            setRawText(event.target.value);
            try {
              const parsed = JSON.parse(event.target.value) as Record<string, unknown>;
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) onChange(parsed);
            } catch {
              return;
            }
          }}
        />
      ) : (
        <article className="paper-document">
          <div className="paper-topline">
            <div>
              <span className="paper-kicker">{isShipment ? "SHIPMENT RECORD" : "SUPPLIER DOCUMENT"}</span>
              <h3>{isShipment ? "Shipment verification" : "Invoice review"}</h3>
            </div>
            <span className={"paper-stamp " + (status === "approved" ? "stamp-good" : status === "rejected" ? "stamp-bad" : status === "review" ? "stamp-warn" : "")}>{stamp}</span>
          </div>
          <div className="paper-meta">
            <label>Vendor / Supplier<input value={vendor} onChange={(event) => update("vendor", event.target.value)} /></label>
            <label>Document number<input value={identifier} onChange={(event) => update(isShipment ? "bolNumber" : "invoiceId", event.target.value)} /></label>
            <label>Currency<input value={currency} maxLength={3} onChange={(event) => update("currency", event.target.value.toUpperCase())} /></label>
          </div>
          {isShipment ? (
            <div className="paper-shipment-grid">
              <label>Declared weight (kg)<input type="number" value={numberValue(payload.declaredWeightKg)} onChange={(event) => update("declaredWeightKg", Number(event.target.value))} /></label>
              <label>Packing list weight (kg)<input type="number" value={numberValue(payload.actualWeightKg)} onChange={(event) => update("actualWeightKg", Number(event.target.value))} /></label>
              <label>Container<input value={String(payload.containerId ?? "")} onChange={(event) => update("containerId", event.target.value)} /></label>
            </div>
          ) : (
            <>
              <div className="paper-lines-head"><span>LINE ITEMS</span><span>AMOUNT</span></div>
              {lineValues.map((value, index) => (
                <div className="paper-line" key={index}>
                  <span>Item {index + 1}</span>
                  <label><span className="sr-only">Line item {index + 1} amount</span><input type="number" step="0.01" value={value} onChange={(event) => updateLine(index, Number(event.target.value))} /></label>
                </div>
              ))}
              <div className="paper-totals">
                <label>Subtotal<input type="number" step="0.01" value={subtotal} onChange={(event) => update("subtotal", Number(event.target.value))} /></label>
                <label>Tax<input type="number" step="0.01" value={tax} onChange={(event) => update("tax", Number(event.target.value))} /></label>
                <label className="paper-total">Invoice total<input type="number" step="0.01" value={total} onChange={(event) => update("total", Number(event.target.value))} /></label>
              </div>
              <div className="paper-computed">Line items: {money(lineSum, currency)} · Subtotal + tax: {money(subtotal + tax, currency)}</div>
            </>
          )}
          {checks.length > 0 && (
            <div className="paper-checks" aria-live="polite">
              <div className="paper-checks-title">VERIFICATION CHECKLIST</div>
              {checks.map((check, index) => {
                const visible = !scanning || index <= scanStep;
                if (!visible) return null;
                return (
                  <div className={"paper-check " + (check.passed ? "check-pass" : "check-fail")} key={check.label}>
                    <b>{check.passed ? "✓" : "!"}</b>
                    <div><strong>{check.label}</strong>{check.detail && <small>{check.detail}</small>}</div>
                  </div>
                );
              })}
            </div>
          )}
          {blockedMessage && <div className="paper-alert" role="alert">{blockedMessage}</div>}
        </article>
      )}
    </section>
  );
}
