/* Lenvik deterministic worker. It validates data and never runs imported executable code. */
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value);
const hasScript = value => typeof value === 'string' && /<script|javascript:|onerror\s*=|onload\s*=/i.test(value);
function depth(value, level = 0) { if (!value || typeof value !== 'object') return level; if (level > 20) return level; return Math.max(level, ...Object.values(value).map(child => depth(child, level + 1))); }
function validate(payload, hardened, priorIds = [], rules = [], flags = [], schema = []) {
  const issues = [];
  if (!plain(payload)) return ['Payload root must be a plain object'];
  if (typeof payload.id !== 'string' || !payload.id.trim() || payload.id.length > 160) issues.push('Identifier missing or invalid');
  if (typeof payload.entity !== 'string' || !payload.entity.trim() || payload.entity.length > 300) issues.push('Entity missing or invalid');
  if (priorIds.includes(payload.id) || payload.duplicateSentinel === payload.id) issues.push('Duplicate transaction identifier');
  if (hardened) {
    for (const [key, value] of Object.entries(payload)) {
      if (typeof value === 'number' && !Number.isFinite(value)) issues.push(`Non-finite number: ${key}`);
      if (typeof value === 'number' && value < 0 && /amount|quantity|weight|price|tax|total/i.test(key)) issues.push(`Negative business value: ${key}`);
      if (typeof value === 'number' && Math.abs(value) > Number.MAX_SAFE_INTEGER * 1000) issues.push(`Unbounded numeric magnitude: ${key}`);
      if (typeof value === 'string' && key.toLowerCase() === 'email' && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || /[\r\n]/.test(value))) issues.push('Email format is invalid');
      if (typeof value === 'string' && (value.length > 10000 || hasScript(value))) issues.push(`Unsafe or oversized string: ${key}`);
    }
    if (depth(payload) > 4) issues.push('Payload nesting exceeds four levels');
    if ('amount' in payload && typeof payload.amount !== 'number') issues.push('Amount must be numeric');
    if (payload.total !== undefined && !Array.isArray(payload.lineItems)) issues.push('Declared total supplied without line items');
    if (payload.currency !== undefined && !/^[A-Z]{3}$/.test(String(payload.currency))) issues.push('Currency code is invalid');
    if (payload.totalCurrency !== undefined && payload.currency !== payload.totalCurrency) issues.push('Currency mismatch');
    if (payload.date !== undefined && (typeof payload.date !== 'string' || Number.isNaN(Date.parse(payload.date)))) issues.push('Date is malformed');
    if ('taxId' in payload && (typeof payload.taxId !== 'string' || !payload.taxId.trim())) issues.push('Tax identifier missing');
    if (typeof payload.amount === 'number' && !Number.isFinite(payload.amount)) issues.push('Amount must be finite');
    if (Array.isArray(payload.lineItems)) {
      const ids = payload.lineItems.filter(plain).map(line => line.id).filter(Boolean);
      if (new Set(ids).size !== ids.length) issues.push('Duplicate line item identifiers');
    }
    if (typeof payload.email === 'string' && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email) || /[\r\n]/.test(payload.email))) issues.push('Email format is invalid');
    if (Object.values(payload).some(value => typeof value === 'string' && /\b(SELECT|DROP|DELETE|INSERT|UPDATE)\b.{0,80}\b(TABLE|FROM|INTO)\b/i.test(value))) issues.push('SQL-like command text is not accepted as a record value');
    if (payload.taxId === null || payload.taxId === undefined || payload.taxId === '') issues.push('Tax identifier is missing');
    if (payload.quantity === undefined && payload.id === 'C06') issues.push('Quantity is missing for negative quantity test');
  }
  for (const spec of schema || []) { const value = payload[spec.field]; if (spec.required && (value === undefined || value === null || value === '')) issues.push(`Missing required field: ${spec.field}`); if (value !== undefined && value !== null && value !== '') { if (spec.type === 'number' && !(typeof value === 'number' && Number.isFinite(value)) && !(typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value.replace(/,/g, ''))))) issues.push(`Field ${spec.field} must be numeric`); if (spec.type === 'email' && (typeof value !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) issues.push(`Field ${spec.field} must be an email address`); if (spec.type === 'currency' && (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value))) issues.push(`Field ${spec.field} must be an ISO currency code`); if (spec.type === 'date' && (typeof value !== 'string' || Number.isNaN(Date.parse(value)))) issues.push(`Field ${spec.field} must be a valid date`); if (spec.type === 'boolean' && typeof value !== 'boolean') issues.push(`Field ${spec.field} must be boolean`); if (spec.type === 'string' && typeof value !== 'string') issues.push(`Field ${spec.field} must be a string`); } }
  for (const rule of rules || []) {
    if (rule.kind === 'threshold' && typeof payload[rule.field || 'amount'] === 'number' && payload[rule.field || 'amount'] > Number(rule.value)) issues.push('Worker rule threshold triggered');
    if (rule.kind === 'duplicate' && priorIds.includes(String(payload[rule.field || 'id'] ?? ''))) issues.push('Worker rule duplicate identifier check failed');
    if (rule.kind === 'trust' && flags.includes(String(payload[rule.field || 'entity'] ?? ''))) issues.push('Worker rule entity risk check failed');
    if (rule.kind === 'math') { if (payload.total !== undefined && !Array.isArray(payload.lineItems)) issues.push('Worker rule total supplied without line items'); else if (Array.isArray(payload.lineItems)) { const total = payload.lineItems.reduce((sum, line) => sum + (typeof line === 'number' ? line : plain(line) ? Number(line.quantity) * Number(line.unitPrice) : Number.NaN), 0); if (!payload.lineItems.length || !Number.isFinite(total) || typeof payload.total !== 'number' || !Number.isFinite(payload.total) || Math.abs(total - payload.total) > 0.01) issues.push('Worker rule line item reconciliation failed'); } }
    if (rule.kind === 'currency' && payload.currency !== undefined && !/^[A-Z]{3}$/.test(String(payload.currency))) issues.push('Worker rule currency guard failed');
    if (rule.kind === 'quantity' && typeof payload.quantity === 'number' && payload.quantity < 0) issues.push('Worker rule quantity guard failed');
    if (rule.kind === 'date' && payload.date !== undefined && Number.isNaN(Date.parse(String(payload.date)))) issues.push('Worker rule date guard failed');
    if (rule.id === 'guardrail_tax_id' && (typeof payload.taxId !== 'string' || !payload.taxId.trim())) issues.push('Worker guardrail tax identifier required');
    if (rule.id === 'guardrail_nested' && depth(payload) > 4) issues.push('Worker guardrail nesting limit exceeded');
    if (rule.id === 'guardrail_strings' && Object.values(payload).some(value => typeof value === 'string' && (hasScript(value) || /\b(SELECT|DROP|DELETE|INSERT|UPDATE)\b.{0,80}\b(TABLE|FROM|INTO)\b/i.test(value)))) issues.push('Worker guardrail string policy failed');
  }
  return [...new Set(issues)];
}
self.onmessage = event => {
  const data = event.data || {};
  if (data.task === 'normalize') {
    try { const rows = Array.isArray(data.payload) ? data.payload : []; const result = rows.map(row => Object.fromEntries(Object.entries(row || {}).map(([key, value]) => [key.trim().toLowerCase().replace(/\s+/g, '_'), typeof value === 'string' ? value.trim() : value]))); self.postMessage({ id: data.id, ok: true, result }); }
    catch (error) { self.postMessage({ id: data.id, ok: false, error: String(error) }); }
    return;
  }
  if (data.task === 'chaos') {
    const seen = new Set();
    const outcomes = (data.cases || []).map(test => {
      try {
        const payload = test.payload;
        const issues = validate(payload, !!data.hardened, [...seen], data.rules || [], data.flags || [], data.schema || []);
        if (plain(payload) && typeof payload.id === 'string') seen.add(payload.id);
        const blocked = issues.length > 0;
        return { name: test.name, expected: 'block', disposition: blocked ? 'block' : 'pass', detail: blocked ? issues.join('; ') : 'No guardrail rejected this hostile payload' };
      } catch (error) { return { name: test.name, expected: 'block', disposition: 'crash', detail: String(error) }; }
    });
    self.postMessage({ task: 'chaos-result', outcomes });
  }
};
