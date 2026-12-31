import { digest, stableStringify } from './ledger';
import type { EntityMemory, WorkerBlueprint } from './types';
import { isPlainRecord } from './runtime';
export type MakerCheckerResult = { maker: Record<string, unknown>; checker: { verdict: 'agree' | 'disagree'; recomputedTotal: number | null; entityTrust: number; dailySpend: number; duplicateHash: boolean; policyViolations: string[] }; status: 'approved' | 'blocked'; reasons: string[]; inputHash: string };
function independentLineTotal(raw: unknown): number | null {
  if (!isPlainRecord(raw) || !Array.isArray(raw.lineItems) || raw.lineItems.length === 0) return null;
  let total = 0;
  for (const line of raw.lineItems) {
    if (typeof line === 'number') { if (!Number.isFinite(line)) return null; total += line; }
    else if (isPlainRecord(line)) { const q = Number(line.quantity); const p = Number(line.unitPrice); if (!Number.isFinite(q) || !Number.isFinite(p) || q < 0 || p < 0) return null; total += q * p; }
    else return null;
  }
  return Number.isFinite(total) ? Number(total.toFixed(4)) : null;
}
export async function runMakerChecker(worker: WorkerBlueprint, raw: Record<string, unknown>, memory: EntityMemory[], seenHashes: string[], dailySpendLimit = 10000): Promise<MakerCheckerResult> {
  const inputHash = await digest(raw);
  const makerTotal = Array.isArray(raw.lineItems) ? (raw.lineItems as any[]).reduce((sum, line) => sum + (typeof line === 'number' ? line : Number(line?.quantity) * Number(line?.unitPrice)), 0) : null;
  const maker = { id: raw.id, entity: raw.entity, amount: raw.amount, computedTotal: makerTotal, proposedAction: 'prepare-for-downstream-approval', currency: raw.currency };
  const trust = memory.find(m => m.entity === String(raw.entity)); const entityTrust = trust?.flagged ? 0 : trust?.trustScore ?? 0;
  const dateKey = new Date().toISOString().slice(0, 10); const dailySpend = trust?.dailySpend?.[dateKey] ?? 0;
  const recomputedTotal = independentLineTotal(raw);
  const policyViolations: string[] = [];
  if (seenHashes.includes(inputHash)) policyViolations.push('Duplicate SHA-256 input hash');
  if (!trust) policyViolations.push('Entity has no registered Company Memory trust record');
  if (entityTrust < 50) policyViolations.push(`Entity trust score ${entityTrust} is below 50`);
  if (dailySpend + (typeof raw.amount === 'number' ? raw.amount : 0) > dailySpendLimit) policyViolations.push('Daily cumulative spend limit would be exceeded');
  if (raw.amount !== undefined && (typeof raw.amount !== 'number' || !Number.isFinite(raw.amount) || raw.amount < 0)) policyViolations.push('Amount must be a finite non-negative number');
  if (raw.currency !== undefined && (typeof raw.currency !== 'string' || !/^[A-Z]{3}$/.test(raw.currency))) policyViolations.push('Currency must be a three-letter uppercase code');
  if (raw.total !== undefined && !Array.isArray(raw.lineItems)) policyViolations.push('Declared total supplied without line items');
  if (Array.isArray(raw.lineItems) && recomputedTotal === null) policyViolations.push('Checker could not independently recompute line items');
  if (typeof raw.amount === 'number' && typeof raw.total === 'number' && Math.abs(raw.amount - raw.total) > 0.01) policyViolations.push('Maker payment amount differs from declared total');
  if (recomputedTotal !== null && (typeof raw.total !== 'number' || Math.abs(recomputedTotal - raw.total) > 0.01)) policyViolations.push('Independent line-item recomputation does not match declared total');
  const makerAgrees = makerTotal === null ? recomputedTotal === null : recomputedTotal !== null && Math.abs(makerTotal - recomputedTotal) <= 0.0001;
  if (!makerAgrees) policyViolations.push('Maker and checker disagree on line-item total');
  const checker = { verdict: policyViolations.length ? 'disagree' as const : 'agree' as const, recomputedTotal, entityTrust, dailySpend, duplicateHash: seenHashes.includes(inputHash), policyViolations };
  const reasons = [...new Set(policyViolations)];
  if (typeof raw.id !== 'string' || !raw.id.trim()) reasons.push('Maker proposal is missing a stable record identifier');
  if (typeof raw.entity !== 'string' || !raw.entity.trim()) reasons.push('Maker proposal is missing an entity name');
  return { maker, checker, status: reasons.length ? 'blocked' : 'approved', reasons, inputHash };
}
export function makerCheckerEqual(a: unknown, b: unknown) { return stableStringify(a) === stableStringify(b); }
