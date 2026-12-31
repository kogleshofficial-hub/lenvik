import type { Check, Evaluation, WorkerBlueprint } from './types';\nimport { iso6346CheckDigit, validateHsCode, validateIncoterm } from './freight-validator';
export function isPlainRecord(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
export function safeNumber(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
export function evaluate(blueprint: WorkerBlueprint, payload: Record<string, unknown>, seen: string[] = [], flags: string[] = []): Evaluation {
  const checks: Check[] = [];
  if (!isPlainRecord(payload)) return { status: 'rejected', reasons: ['Payload must be a plain object'], checks: [{ label: 'Payload shape', passed: false, detail: 'Expected a JSON object', severity: 'block' }] };
  const add = (label: string, passed: boolean, detail: string, severity: 'block' | 'review' = 'block') => checks.push({ label, passed, detail, severity });
  const id = payload.id;
  add('Stable identifier', typeof id === 'string' && id.trim().length > 0 && id.length <= 160, 'A non-empty string identifier is required');
  add('Entity name', typeof payload.entity === 'string' && payload.entity.trim().length > 0 && payload.entity.length <= 300, 'A non-empty entity name is required');
  for (const [key, value] of Object.entries(payload)) {
    if (typeof value === 'number' && !Number.isFinite(value)) add(`Finite number: ${key}`, false, `${key} must be finite`);
    if (typeof value === 'number' && value < 0 && /amount|quantity|weight|price|tax|total/i.test(key)) add(`Non-negative value: ${key}`, false, `${key} cannot be negative`);
    if (typeof value === 'number' && Math.abs(value) > Number.MAX_SAFE_INTEGER * 1000) add(`Bounded number: ${key}`, false, `${key} exceeds the configured numeric range`);
    if (typeof value === 'string' && value.length > 10000) add(`Bounded string: ${key}`, false, `${key} exceeds 10000 characters`);
    if (typeof value === 'string' && /(<script|javascript:|onerror\s*=|onload\s*=|\b(SELECT|DROP|DELETE|INSERT|UPDATE)\b.{0,80}\b(TABLE|FROM|INTO)\b)/i.test(value)) add(`Unsafe text: ${key}`, false, 'Executable or query-like text is not accepted as an operational value');
  }
  if ('amount' in payload && !safeNumber(payload.amount)) add('Amount type', false, 'Amount must be a finite number');
  const containers = Array.isArray(payload.containerNumbers)
    ? payload.containerNumbers
    : typeof payload.containerNumber === 'string' ? [payload.containerNumber] : [];
  for (const value of containers) {
    if (typeof value !== 'string') {
      add('ISO_6346_check_digit', false, 'Container number must be text.');
    } else {
      const result = iso6346CheckDigit(value);
      add('ISO_6346_check_digit', result.valid, result.detail);
    }
  }
  if (payload.highRisk === true) {
    add('High-risk claim review', false, 'Payload is flagged high risk and requires a human decision.', 'review');
  }
  if (payload.budget !== undefined || payload.companyDomain !== undefined) {
    const budgetValid = safeNumber(payload.budget) && payload.budget > 0;
    const domainValid = typeof payload.companyDomain === 'string'
      && /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,}$/i.test(payload.companyDomain);
    const leadScore = (budgetValid ? 50 : 0) + (domainValid ? 50 : 0);
    add('Lead completeness score (budget 50, company-domain format 50)', budgetValid && domainValid,
      'Deterministic completeness score ' + leadScore + '/100. Budget ' + (budgetValid ? 'present and positive' : 'missing or invalid') + '; company domain ' + (domainValid ? 'has valid hostname syntax' : 'missing or invalid') + '. Domain ownership and actual spending authority are not independently verified.',
      'review');
  }
  if (payload.orderAgeDays !== undefined) {
    add('Order age is a valid non-negative number', safeNumber(payload.orderAgeDays) && payload.orderAgeDays >= 0, 'Order age in days: ' + String(payload.orderAgeDays));
  }
  if (payload.priorRefundCount !== undefined) {
    add('Prior refund count is a non-negative integer', Number.isInteger(payload.priorRefundCount) && Number(payload.priorRefundCount) >= 0, 'Prior refund count: ' + String(payload.priorRefundCount));
  }
  if (payload.priorRefundCount !== undefined && Number(payload.priorRefundCount) > 0) {
    add('Refund history requires human review', false, 'This customer has prior refund activity. The claim is held for a human decision.', 'review');
  }
  if (payload.grossWeightKg !== undefined || payload.netWeightKg !== undefined) {
    const gross = payload.grossWeightKg;
    const net = payload.netWeightKg;
    add('gross_weight >= net_weight', safeNumber(gross) && safeNumber(net) && gross >= net, 'Gross weight ' + String(gross) + ' kg; net weight ' + String(net) + ' kg.');
  }
  const hsCodes = Array.isArray(payload.hsCodes) ? payload.hsCodes : typeof payload.hsCode === 'string' ? [payload.hsCode] : [];
  for (const value of hsCodes) add('HS_code_length_6_to_10', typeof value === 'string' && validateHsCode(value), 'HS code ' + String(value) + ' must contain 6 to 10 digits.');
  const incoterms = Array.isArray(payload.incoterms) ? payload.incoterms : typeof payload.incoterm === 'string' ? [payload.incoterm] : [];
  for (const term of incoterms) add('ICC_Incoterm_supported', typeof term === 'string' && validateIncoterm(term), 'Incoterm: ' + String(term));
  if (payload.currency !== undefined && (typeof payload.currency !== 'string' || !/^[A-Z]{3}$/.test(payload.currency))) add('Currency format', false, 'Currency must use a three-letter uppercase code');
  if (payload.date !== undefined && (typeof payload.date !== 'string' || Number.isNaN(Date.parse(payload.date)))) add('Date validity', false, 'Date must parse as a valid date string');
  if ('declaredWeightKg' in payload || 'actualWeightKg' in payload) {
    const declared = payload.declaredWeightKg;
    const actual = payload.actualWeightKg;
    add('Cargo weight matches the packing list', safeNumber(declared) && safeNumber(actual) && Math.abs(declared - actual) <= 0.01, `Declared weight ${String(declared)} kg; packing list weight ${String(actual)} kg`);
  }
  for (const rule of blueprint.rules.filter(r => r.enabled !== false)) {
    if (rule.kind === 'threshold') {
      const value = payload[rule.field || 'amount'];
      if (value !== undefined) add(rule.label, safeNumber(value) && value <= (rule.value ?? Number.POSITIVE_INFINITY), safeNumber(value) ? `Observed ${value}; review threshold ${rule.value}` : 'Amount must be a finite number', 'review');
    }
    if (rule.kind === 'duplicate') { const id = String(payload[rule.field || 'id'] ?? ''); const lineIds = Array.isArray(payload.lineItems) ? payload.lineItems.filter(isPlainRecord).map(line => String(line.id ?? '')).filter(Boolean) : []; const lineDuplicate = new Set(lineIds).size !== lineIds.length; add(rule.label, !seen.includes(id) && !lineDuplicate, lineDuplicate ? 'Duplicate line item identifiers found' : 'Identifier must not already exist in the ledger'); }
    if (rule.kind === 'math') {
      const items = payload.lineItems;
      if (items !== undefined) {
        const values = Array.isArray(items) ? items.map(v => typeof v === 'number' ? v : isPlainRecord(v) ? Number(v.quantity) * Number(v.unitPrice) : Number.NaN) : [];
        const sum = values.reduce((a, b) => a + b, 0);
        const subtotal = payload.subtotal;
        const tax = payload.tax;
        const total = payload.total;
        const expectedSubtotal = safeNumber(subtotal) ? subtotal : sum;
        const expectedTotal = safeNumber(subtotal) && safeNumber(tax) ? subtotal + tax : sum;
        const linesMatch = values.length > 0 && values.every(Number.isFinite) && Math.abs(sum - expectedSubtotal) <= 0.01;
        const totalMatches = safeNumber(total) && Math.abs(expectedTotal - total) <= 0.01;
        add(rule.label, linesMatch && totalMatches, `Line items ${sum}; subtotal ${String(subtotal ?? sum)}; tax ${String(tax ?? 0)}; total ${String(total)}`);
      }
    }
    if (rule.kind === 'trust') add(rule.label, !flags.includes(String(payload[rule.field || 'entity'] ?? '')), 'Entity risk register lookup');
    if (rule.kind === 'required') {
      const missing = (blueprint.schema?.filter(s => s.required).map(s => s.field) ?? ['id', 'entity']).filter(key => payload[key] === undefined || payload[key] === null || payload[key] === '');
      add(rule.label, missing.length === 0, missing.length ? `Missing required fields: ${missing.join(', ')}` : 'Required fields are present');
    }
    if (rule.kind === 'currency' && payload.currency !== undefined) add(rule.label, typeof payload.currency === 'string' && /^[A-Z]{3}$/.test(payload.currency), 'Currency must be a three-letter uppercase code');
    if (rule.kind === 'quantity' && payload.quantity !== undefined) add(rule.label, safeNumber(payload.quantity) && payload.quantity >= 0, 'Quantity must be a finite non-negative number');
    if (rule.kind === 'date' && payload.date !== undefined) add(rule.label, typeof payload.date === 'string' && !Number.isNaN(Date.parse(payload.date)), 'Date must parse as a valid date');
    if (rule.kind === 'guardrail') {
      if (rule.id === 'guardrail_tax_id') add(rule.label, typeof payload.taxId === 'string' && payload.taxId.trim().length > 0, 'Tax registration identifier is required');
      if (rule.id === 'guardrail_nested') { const measure = (value: unknown, level = 0): number => !isPlainRecord(value) && !Array.isArray(value) ? level : Math.max(level, ...Object.values(value as Record<string, unknown>).map(child => measure(child, level + 1))); add(rule.label, measure(payload) <= 4, 'Nested record depth must not exceed four'); }
      if (rule.id === 'guardrail_strings') { const unsafe = Object.values(payload).some(value => typeof value === 'string' && /(<script|javascript:|onerror\s*=|onload\s*=|\b(SELECT|DROP|DELETE|INSERT|UPDATE)\b.{0,80}\b(TABLE|FROM|INTO)\b)/i.test(value)); add(rule.label, !unsafe, 'Text fields must not contain active markup or query-like commands'); }
      if (rule.id === 'guardrail_finite') add(rule.label, Object.values(payload).every(value => typeof value !== 'number' || Number.isFinite(value)), 'Every numeric field must be finite');
    }
  }
  const failed = checks.filter(c => !c.passed);
  const rejected = failed.some(c => c.severity !== 'review');
  return { status: rejected ? 'rejected' : failed.length ? 'review' : 'approved', reasons: failed.map(c => c.detail), checks, normalized: payload };
}
export function makeSimulation(blueprint: WorkerBlueprint) {
  return Array.from({ length: 100 }, (_, i) => {
    const amount = 150 + ((i * 137) % 1900); const duplicate = i % 17 === 0 && i > 0; const mismatch = i % 13 === 0;
    const payload = { id: duplicate ? `SIM-${i - 1}` : `SIM-${i}`, entity: `Vendor ${i % 9}`, amount, total: mismatch ? amount + 19 : amount, lineItems: [amount] };
    return { row: i + 1, payload, result: evaluate(blueprint, payload, duplicate ? [`SIM-${i - 1}`] : []) };
  });
}
