export type DisplayCheck = { label: string; passed: boolean; detail: string };

export function currencyText(value: number, currency = 'USD') {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value);
  } catch {
    return currency + ' ' + value.toFixed(2);
  }
}

export function visualChecks(
  payload: Record<string, unknown>,
  checks: Array<{ label: string; passed: boolean; detail: string }>
): { checks: DisplayCheck[]; blockedMessage: string | null } {
  const lineItems = Array.isArray(payload.lineItems)
    ? payload.lineItems.map(value => {
        if (typeof value === 'number') return value;
        if (value && typeof value === 'object') {
          const row = value as Record<string, unknown>;
          if (typeof row.amount === 'number') return row.amount;
          if (typeof row.quantity === 'number' && typeof row.unitPrice === 'number') return row.quantity * row.unitPrice;
        }
        return Number.NaN;
      })
    : [];
  const lineSum = lineItems.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
  const subtotal = typeof payload.subtotal === 'number' ? payload.subtotal : lineSum;
  const tax = typeof payload.tax === 'number' ? payload.tax : 0;
  const total = typeof payload.total === 'number'
    ? payload.total
    : typeof payload.amount === 'number' ? payload.amount : subtotal + tax;
  const currency = typeof payload.currency === 'string' ? payload.currency : 'USD';
  const failed = checks.filter(check => !check.passed);
  const weightRule = checks.find(check => /weight|cargo/i.test(check.label));
  const mathRule = checks.find(check => /math|line item|total/i.test(check.label));
  const duplicateRule = checks.find(check => /duplicate/i.test(check.label));
  const trustRule = checks.find(check => /trust|entity/i.test(check.label));
  const isShipment = 'declaredWeightKg' in payload || 'actualWeightKg' in payload;
  const mathPassed = mathRule
    ? mathRule.passed
    : Math.abs(lineSum - subtotal) <= 0.01 && Math.abs(subtotal + tax - total) <= 0.01;
  const duplicatePassed = duplicateRule ? duplicateRule.passed : !failed.some(check => /duplicate/i.test(check.detail));
  const trustPassed = trustRule ? trustRule.passed : true;
  const weightPassed = weightRule ? weightRule.passed : Number(payload.declaredWeightKg) === Number(payload.actualWeightKg);
  const lineBreakdown = lineItems.length
    ? lineItems.map(value => currencyText(value, currency)).join(' + ')
    : currencyText(lineSum, currency);
  const shown: DisplayCheck[] = [
    isShipment
      ? { label: weightPassed ? 'Shipment weights agree' : 'Shipment weight mismatch', passed: weightPassed, detail: 'Declared ' + String(payload.declaredWeightKg) + ' kg; packing list ' + String(payload.actualWeightKg) + ' kg.' }
      : { label: mathPassed ? 'Line-item math verified' : 'Line-item math mismatch', passed: mathPassed, detail: lineBreakdown + ' + ' + currencyText(tax, currency) + ' = ' + currencyText(total, currency) },
    { label: duplicatePassed ? 'Duplicate check passed' : 'Duplicate document number found', passed: duplicatePassed, detail: duplicatePassed ? 'No matching number was found in the existing ledger.' : 'This number already exists in the ledger.' },
    { label: trustPassed ? 'Vendor trust verified' : 'Vendor needs a trust review', passed: trustPassed, detail: trustPassed ? 'No active vendor risk flag was found.' : 'The vendor is flagged for human review.' },
    { label: 'Required document details', passed: !failed.some(check => /require|identifier|entity/i.test(check.label)), detail: 'The record was checked for required fields.' }
  ];
  let blockedMessage: string | null = null;
  if (isShipment && !weightPassed) {
    blockedMessage = 'Blocked: Declared weight is ' + String(payload.declaredWeightKg) + ' kg, but the packing list says ' + String(payload.actualWeightKg) + ' kg.';
  } else if (!mathPassed && total > subtotal + tax) {
    blockedMessage = 'Blocked: Total says ' + currencyText(total, currency) + ', but items + tax equal ' +
      currencyText(subtotal + tax, currency) + ' (' + currencyText(total - subtotal - tax, currency) + ' overcharge caught).';
  } else if (!duplicatePassed) {
    blockedMessage = 'Blocked: This document number has already appeared in the ledger.';
  } else if (!mathPassed) {
    blockedMessage = 'Blocked: The line items, subtotal, tax, and invoice total do not agree.';
  }
  return { checks: shown, blockedMessage };
}
