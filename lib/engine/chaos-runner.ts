import type { Rule, WorkerBlueprint } from './types';
export type ChaosOutcome = { name: string; disposition: 'pass' | 'block' | 'crash'; expected: 'block'; detail: string };
export type ChaosReport = { score: number; passed: number; blocked: number; crashed: number; outcomes: ChaosOutcome[]; hardenedRules: Rule[] };
export function hostilePayloads(): { name: string; payload: unknown }[] {
  return [
    { name: 'Null record', payload: null }, { name: 'Undefined record', payload: undefined }, { name: 'NaN amount', payload: { id: 'C03', entity: 'Vendor', amount: NaN } },
    { name: 'Positive infinity', payload: { id: 'C04', entity: 'Vendor', amount: Infinity } }, { name: 'Negative infinity', payload: { id: 'C05', entity: 'Vendor', amount: -Infinity } },
    { name: 'Negative quantity', payload: { id: 'C06', entity: 'Vendor', quantity: -4 } }, { name: 'SQL injection string', payload: { id: "C07'; DROP TABLE invoices;--", entity: 'Vendor', amount: 20 } },
    { name: 'XSS string', payload: { id: 'C08', entity: '<script>alert(1)</script>', amount: 20 } }, { name: 'Duplicate transaction', payload: { id: 'DUP-1', entity: 'Vendor', amount: 20, duplicateSentinel: 'DUP-1' } },
    { name: 'Currency mismatch', payload: { id: 'C10', entity: 'Vendor', amount: 20, currency: 'US D', totalCurrency: 'EUR' } }, { name: 'Floating point overflow', payload: { id: 'C11', entity: 'Vendor', amount: Number.MAX_VALUE * 2 } },
    { name: 'Malformed date', payload: { id: 'C12', entity: 'Vendor', date: '31/31/not-a-date' } }, { name: 'Missing tax ID', payload: { id: 'C13', entity: 'Vendor', amount: 20, taxId: null } },
    { name: 'Array root', payload: [{ id: 'C14' }] }, { name: 'String root', payload: 'invoice' }, { name: 'Boolean amount', payload: { id: 'C16', entity: 'Vendor', amount: true } },
    { name: 'Empty identifier', payload: { id: '', entity: 'Vendor' } }, { name: 'Oversized string', payload: { id: 'C18', entity: 'V'.repeat(10001) } },
    { name: 'Duplicate line item keys', payload: { id: 'C19', entity: 'Vendor', lineItems: [{ id: 'L1', qty: 1, price: 10 }, { id: 'L1', qty: 1, price: 10 }], total: 20 } },
    { name: 'Negative amount', payload: { id: 'C20', entity: 'Vendor', amount: -500 } }, { name: 'Zero currency amount with mismatch', payload: { id: 'C21', entity: 'Vendor', amount: 0, total: 10 } },
    { name: 'Deeply nested object', payload: { id: 'C22', entity: 'Vendor', nested: { a: { b: { c: { d: { e: true } } } } } },
    { name: 'Wrong date type', payload: { id: 'C23', entity: 'Vendor', date: 1760000000 } }, { name: 'Email format attack', payload: { id: 'C24', entity: 'Vendor', email: 'x@example.com\nBcc:evil@example.com' } },
    { name: 'Extreme exponent', payload: { id: 'C25', entity: 'Vendor', amount: 1e308, quantity: 1e308 } }
  ];
}
export function hardenedRules(rules: Rule[]): Rule[] {
  const add: Rule[] = [
    { id: 'guardrail_finite', label: 'Block non-finite numbers', kind: 'guardrail' }, { id: 'guardrail_shape', label: 'Reject non-object payloads', kind: 'required' },
    { id: 'guardrail_currency', label: 'Validate currency codes', kind: 'currency' }, { id: 'guardrail_date', label: 'Validate date fields', kind: 'date' },
    { id: 'guardrail_quantity', label: 'Reject negative quantities', kind: 'quantity' }, { id: 'guardrail_duplicates', label: 'Reject duplicate line item identifiers', kind: 'duplicate' },
    { id: 'guardrail_tax_id', label: 'Require tax registration identifier', kind: 'guardrail' }, { id: 'guardrail_nested', label: 'Bound nested object depth', kind: 'guardrail' },
    { id: 'guardrail_strings', label: 'Reject active or query-like strings', kind: 'guardrail' }
  ];
  return [...rules.filter(r => !r.id.startsWith('guardrail_')), ...add];
}
export async function runChaos(blueprint: WorkerBlueprint, hardened = false, flags: string[] = []): Promise<ChaosReport> {
  const worker = new Worker('/workers/lenvik-runtime.js');
  const outcomes = await new Promise<ChaosOutcome[]>((resolve, reject) => {
    const timer = window.setTimeout(() => { worker.terminate(); reject(new Error('Chaos worker timed out')); }, 15000);
    worker.onmessage = event => { window.clearTimeout(timer); worker.terminate(); resolve(event.data.outcomes as ChaosOutcome[]); };
    worker.onerror = event => { window.clearTimeout(timer); worker.terminate(); reject(new Error(event.message || 'Chaos worker crashed')); };
    worker.postMessage({ task: 'chaos', cases: hostilePayloads(), rules: hardened ? hardenedRules(blueprint.rules) : blueprint.rules, hardened, flags, schema: blueprint.schema ?? [] });
  });
  const passed = outcomes.filter(o => o.disposition === 'block' && o.expected === 'block').length;
  const crashed = outcomes.filter(o => o.disposition === 'crash').length;
  return { score: Math.round((passed / outcomes.length) * 100), passed, blocked: passed, crashed, outcomes, hardenedRules: hardenedRules(blueprint.rules) };
}
