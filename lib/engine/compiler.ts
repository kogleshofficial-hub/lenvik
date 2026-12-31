import type { Rule, WorkerBlueprint } from './types';
const numberFrom = (s: string) => Number(s.replace(/,/g, ''));
export function compileIntent(intent: string): WorkerBlueprint {
  const text = intent.trim();
  const lower = text.toLowerCase();
  const rules: Rule[] = [];
  const amount = text.match(/(?:over|above|greater than|exceed(?:s|ing)?)\s*\$?([\d,]+(?:\.\d{1,2})?)/i);
  if (amount) rules.push({ id: 'threshold', label: `Review amounts above ${numberFrom(amount[1])}`, kind: 'threshold', field: 'amount', value: numberFrom(amount[1]) });
  if (/duplicate|already processed|same invoice/i.test(lower)) rules.push({ id: 'duplicate', label: 'Block duplicate transaction identifiers', kind: 'duplicate', field: 'id' });
  if (/total|line item|reconcil|math|purchase order/i.test(lower)) rules.push({ id: 'math', label: 'Reconcile line items against document total', kind: 'math' });
  if (/vendor|customer|trust|flagged|risk/i.test(lower)) rules.push({ id: 'trust', label: 'Check entity trust and risk flags', kind: 'trust', field: 'entity' });
  if (/missing|required|tax|vat|email|date|invoice/i.test(lower)) rules.push({ id: 'required', label: 'Require key business fields', kind: 'required' });
  if (/currency|usd|eur|gbp|myr/i.test(lower)) rules.push({ id: 'currency', label: 'Validate currency consistency', kind: 'currency' });
  if (!rules.length) rules.push({ id: 'required', label: 'Check required fields and payload types', kind: 'required' });
  const department = /invoice|purchase order|vendor|payment/i.test(lower) ? 'Finance' : /freight|weight|bill of lading/i.test(lower) ? 'Logistics' : /ticket|support|sla/i.test(lower) ? 'Customer Support' : /lead|sales|territory/i.test(lower) ? 'Sales' : /refund|return|shopify/i.test(lower) ? 'E-Commerce' : /stock|supplier|inventory/i.test(lower) ? 'Supply Chain' : /contract|clause|renewal/i.test(lower) ? 'Legal & Compliance' : 'Operations';
  return { id: crypto.randomUUID(), name: text.length > 48 ? `${text.slice(0, 45)}...` : text || 'Untitled worker', intent: text, department, rules, createdAt: Date.now(), makerChecker: false, schema: [{ field: 'id', type: 'string', required: true }, { field: 'entity', type: 'string', required: true }, { field: 'amount', type: 'number', required: true }, { field: 'date', type: 'date', aliases: ['invoice date', 'document date'] }, { field: 'taxId', type: 'string', aliases: ['vat number', 'tax number', 'gst number'] }] };
}
export const templates = [
  { name: 'Invoice three-way check', department: 'Finance', intent: 'When an invoice arrives, reconcile line items against the purchase order total, block duplicate invoice IDs, and require vendor trust approval.', payload: { id: 'INV-1048', entity: 'Northstar Supply', amount: 1240, total: 1240, lineItems: [500, 740], currency: 'USD', tax: 0 } },
  { name: 'Freight document reconciler', department: 'Logistics', intent: 'When a bill of lading arrives, reconcile declared cargo weight with the packing list and pause mismatches for review.', payload: { id: 'BL-2041', entity: 'Meridian Freight', amount: 8200, declaredWeight: 1280, packingWeight: 1280, currency: 'USD' } },
  { name: 'Inbound lead router', department: 'Sales', intent: 'Score inbound leads, check company fit, and route qualified leads to the correct territory owner.', payload: { id: 'LEAD-881', entity: 'Aster Labs', amount: 42000, score: 86, territory: 'APAC' } },
  { name: 'VIP ticket triage', department: 'Support', intent: 'When a support ticket arrives, check VIP status and escalate tickets near their SLA deadline.', payload: { id: 'TKT-320', entity: 'Aster Labs', amount: 0, vip: true, slaMinutes: 18 } },
  { name: 'Refund risk gate', department: 'E-Commerce', intent: 'When a refund request is above $250, check customer trust and flag duplicate requests for manager approval.', payload: { id: 'REF-778', entity: 'Aster Labs', amount: 380, trust: 72 } },
  { name: 'Stockout reorder', department: 'Supply Chain', intent: 'When inventory is below reorder threshold, check supplier price movement and prepare a purchase order.', payload: { id: 'SKU-420', entity: 'Northstar Supply', amount: 1600, stock: 8, reorderPoint: 12, priceChange: 2.4 } },
  { name: 'Expense policy audit', department: 'HR & Operations', intent: 'When an expense claim arrives, require receipt evidence, block duplicate claims, and review high value expenses.', payload: { id: 'EXP-115', entity: 'Jordan Lee', amount: 186, receipt: true } },
  { name: 'Contract renewal monitor', department: 'Legal', intent: 'When a contract renewal is approaching, flag missing renewal dates and route clause risk for legal review.', payload: { id: 'CTR-091', entity: 'Meridian Freight', amount: 0, renewalDays: 21, clauseRisk: 'medium' } }
];
