import { templates, compileIntent } from './compiler';
import { evaluate } from './runtime';
import { digest } from './ledger';
import type { WorkerBlueprint } from './types';
export async function benchmarkBlueprint(worker: WorkerBlueprint) {
  const seen: string[] = [];
  const outcomes = Array.from({ length: 100 }, (_, i) => {
    const amount = 100 + i * 17; const duplicate = i > 0 && i % 20 === 0; const id = duplicate ? `BENCH-${i - 1}` : `BENCH-${i}`;
    const total = i > 0 && i % 13 === 0 ? amount + 12 : amount;
    const payload = { id, entity: `Vendor ${i % 11}`, amount, total, lineItems: [amount], currency: 'USD' };
    const result = evaluate(worker, payload, seen); seen.push(id); return result.status;
  });
  const approved = outcomes.filter(x => x === 'approved').length; const review = outcomes.filter(x => x === 'review').length; const rejected = outcomes.filter(x => x === 'rejected').length;
  return { sampleSize: 100, approved, review, rejected, deterministicPassRate: Number((approved).toFixed(2)), detectedExceptions: review + rejected };
}
export function exchangeBlueprints() { return templates.map((template, index) => { const blueprint = compileIntent(template.intent); blueprint.id = `exchange-${index + 1}`; blueprint.createdAt = 0; return { blueprint, template }; }); }
export async function exportSignedBlueprint(worker: WorkerBlueprint) { const body = { format: 'lenvik.blueprint.v1', exportedAt: new Date().toISOString(), worker }; return { ...body, integrity: { algorithm: 'SHA-256', digest: await digest(body) } }; }
export async function importSignedBlueprint(raw: string): Promise<WorkerBlueprint> {
  const parsed = JSON.parse(raw); if (parsed.format !== 'lenvik.blueprint.v1' || !parsed.worker || parsed.integrity?.algorithm !== 'SHA-256') throw new Error('Unsupported or unsigned Lenvik package');
  const { integrity, ...body } = parsed; const actual = await digest(body); if (actual !== integrity.digest) throw new Error('Blueprint integrity hash mismatch. Import refused.');
  const worker = parsed.worker as WorkerBlueprint; if (!Array.isArray(worker.rules) || typeof worker.intent !== 'string' || typeof worker.id !== 'string') throw new Error('Blueprint schema is invalid'); return worker;
}
