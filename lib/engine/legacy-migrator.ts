import { compileIntent } from './compiler';
import type { WorkerBlueprint } from './types';
export type LegacyMigration = { worker: WorkerBlueprint; source: 'n8n' | 'make' | 'zapier' | 'generic'; trigger: string; actions: string[]; conditions: string[]; expressions: string[]; glueNodesRemoved: string[]; sourceNodeCount: number; connectionEdges: string[]; warnings: string[] };
const stringify = (value: unknown) => typeof value === 'string' ? value : JSON.stringify(value ?? {});
export function migrateLegacy(raw: string): LegacyMigration {
  const root = JSON.parse(raw) as Record<string, any>;
  const n8n = Array.isArray(root.nodes); const make = Array.isArray(root.flow) || Array.isArray(root.blueprint?.flow); const zapier = Array.isArray(root.steps) || Array.isArray(root.zaps);
  const source = n8n ? 'n8n' : make ? 'make' : zapier ? 'zapier' : 'generic';
  const nodes: any[] = n8n ? root.nodes : make ? (root.flow ?? root.blueprint.flow) : (root.steps ?? root.zaps ?? root.modules ?? []);
  const names = nodes.map((node, index) => String(node.name ?? node.type ?? node.module ?? node.app ?? node.action ?? `Step ${index + 1}`));
  const triggerNode = nodes.find(node => /trigger|webhook|watch|new record|schedule/i.test(`${node.type ?? ''} ${node.name ?? ''} ${node.app ?? ''}`));
  const trigger = triggerNode ? String(triggerNode.name ?? triggerNode.type) : 'Manual input';
  const conditions = nodes.filter(node => /if|filter|router|switch|path|condition/i.test(`${node.type ?? ''} ${node.name ?? ''} ${node.operation ?? ''}`)).map(node => `${node.name ?? node.type}: ${stringify(node.parameters ?? node.config ?? node.filter)}`);
  const actions = nodes.filter(node => /http|request|stripe|shopify|slack|erp|webhook|send|create|update/i.test(`${node.type ?? ''} ${node.name ?? ''} ${node.app ?? ''}`)).map(node => String(node.name ?? node.type ?? node.app));
  const connectionEdges: string[] = []; const graph = root.connections ?? root.blueprint?.connections ?? {};
  for (const [from, outputs] of Object.entries(graph)) { const branches = (outputs as any)?.main ?? []; for (const branch of branches) for (const edge of Array.isArray(branch) ? branch : []) if (edge?.node) connectionEdges.push(`${from} -> ${String(edge.node)}`); }
  if (source === 'make' || source === 'zapier') for (let i = 0; i < names.length - 1; i++) connectionEdges.push(`${names[i]} -> ${names[i + 1]}`);
  const serialized = JSON.stringify(root); const expressions = [...new Set(serialized.match(/\{\{\$json(?:\.[A-Za-z0-9_]+|\[[^\]]+\])\}\}/g) ?? [])];
  const glueNodesRemoved = names.filter(name => /^(set|merge|no.?op|transform|iterator|aggregator)$/i.test(name.trim())); const businessNodes = names.filter(name => !glueNodesRemoved.includes(name));
  const intent = `Import ${source.toUpperCase()} workflow with ${businessNodes.length} operational steps. Validate required fields, protect duplicate records, reconcile financial totals, and route failed conditions for human review. Trigger: ${trigger}.`;
  const worker = compileIntent(intent); worker.name = String(root.name ?? root.metadata?.name ?? `${source.toUpperCase()} imported worker`);
  worker.rules = [...worker.rules, { id: 'legacy-guardrail-schema', label: 'Imported workflow required field guardrail', kind: 'required' }, { id: 'legacy-guardrail-duplicates', label: 'Imported workflow duplicate identifier guardrail', kind: 'duplicate' }];
  return { worker, source, trigger, actions, conditions, expressions, glueNodesRemoved, sourceNodeCount: nodes.length, connectionEdges, warnings: ['Legacy expressions are preserved as inert mapping metadata. No imported code is executed.', 'External actions require a separately configured connector or webhook.'] };
}
export function exportLegacy(worker: WorkerBlueprint) {
  return { name: worker.name, nodes: [{ name: 'Webhook Trigger', type: 'trigger.webhook', parameters: {} }, { name: 'Lenvik Deterministic Verification', type: 'lenvik.verify', parameters: { rules: worker.rules } }, { name: 'Approval Gate', type: 'approval.manual', parameters: {} }], connections: { 'Webhook Trigger': { main: [[{ node: 'Lenvik Deterministic Verification', type: 'main', index: 0 }]] }, 'Lenvik Deterministic Verification': { main: [[{ node: 'Approval Gate', type: 'main', index: 0 }]] } }, metadata: { exportedBy: 'Lenvik', sourceWorkerId: worker.id } };
}
export const legacyFixtures = [
  { name: 'n8n Stripe to ERP', raw: JSON.stringify({ name: 'Stripe to ERP', nodes: [{ name: 'Stripe Webhook', type: 'n8n-nodes-base.webhook' }, { name: 'Normalize Event', type: 'n8n-nodes-base.set' }, { name: 'Check Amount', type: 'n8n-nodes-base.if', parameters: { conditions: { amount: '{{$json["amount"]}}' } } }, { name: 'ERP HTTP Request', type: 'n8n-nodes-base.httpRequest' }], connections: { 'Stripe Webhook': { main: [[{ node: 'Normalize Event' }]] }, 'Normalize Event': { main: [[{ node: 'Check Amount' }]] }, 'Check Amount': { main: [[{ node: 'ERP HTTP Request' }]] } } }) },
  { name: 'Make Shopify Refund Flow', raw: JSON.stringify({ name: 'Shopify Refund', flow: [{ module: 'shopify:watchOrders', name: 'Watch Orders' }, { module: 'builtin:filter', name: 'Refund above threshold', filter: 'amount > 250' }, { module: 'shopify:createRefund', name: 'Create Refund' }, { module: 'http:Make a request', name: 'Notify ERP' }] }) },
  { name: 'Zapier Lead Router', raw: JSON.stringify({ name: 'Lead Router', steps: [{ app: 'webhook', action: 'Catch Hook' }, { app: 'formatter', action: 'Normalize lead' }, { app: 'filter', action: 'Company fit condition' }, { app: 'salesforce', action: 'Create Lead', input: { email: '{{$json["email"]}}' } }] }) }
];
