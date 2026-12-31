import type { FieldSpec, FieldType } from './types';
import { digest } from './ledger';
const aliases: Record<string, string[]> = {
  id: ['invoice id', 'document id', 'transaction id', 'reference', 'ref', 'number', 'record id'],
  entity: ['vendor', 'supplier', 'merchant', 'customer', 'company', 'counterparty'],
  amount: ['total', 'grand total', 'gross amount', 'net amount', 'value', 'sum'],
  date: ['invoice date', 'document date', 'issued at', 'created date'],
  taxId: ['vat id', 'vat number', 'gst number', 'tin', 'tax number', 'tax registration'],
  email: ['email address', 'contact email', 'e-mail']
};
export function normalizeKey(key: string) { return key.toLowerCase().replace(/[^a-z0-9]/g, ''); }
export function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i === 0 ? j : j === 0 ? i : 0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}
function typeMatches(value: unknown, type: FieldType): boolean {
  if (value === null || value === undefined || value === '') return false;
  if (type === 'number') return (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value.replace(/,/g, ''))));
  if (type === 'date') return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value) && !Number.isNaN(Date.parse(value));
  if (type === 'email') return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  if (type === 'currency') return typeof value === 'string' && /^[A-Z]{3}$/.test(value);
  if (type === 'boolean') return typeof value === 'boolean';
  return typeof value === 'string' && value.trim().length > 0;
}
export type MappingCandidate = { source: string; target: string; score: number; typeMatch: boolean; method: string };
export type HealingDecision = { target: string; status: 'auto-patched' | 'approval' | 'rejected'; selected?: MappingCandidate; candidates: MappingCandidate[]; diagnostic: string; patchHash?: string };
export async function healSchema(record: Record<string, unknown>, schema: FieldSpec[]): Promise<HealingDecision[]> {
  const decisions: HealingDecision[] = [];
  for (const spec of schema) {
    if (record[spec.field] !== undefined && typeMatches(record[spec.field], spec.type)) continue;
    const sourceFields = Object.keys(record);
    const candidates = sourceFields.map(source => {
      const key = normalizeKey(source); const target = normalizeKey(spec.field);
      const exact = key === target; const aliasNames = [...(aliases[spec.field] ?? []), ...(spec.aliases ?? [])].map(normalizeKey);
      const alias = aliasNames.includes(key) || aliasNames.includes(target) && key === normalizeKey(spec.field);
      const distance = levenshtein(key, target); const similarity = 1 - distance / Math.max(1, key.length, target.length);
      const method = exact ? 'exact normalized key' : alias ? 'alias dictionary' : 'Levenshtein similarity';
      const lexical = exact ? 1 : alias ? 0.95 : Math.max(0, similarity * 0.84);
      const typeMatch = typeMatches(record[source], spec.type);
      const score = Number((typeMatch ? lexical : lexical * 0.42).toFixed(2));
      return { source, target: spec.field, score, typeMatch, method };
    }).filter(c => c.score > 0.25).sort((a, b) => b.score - a.score || a.source.localeCompare(b.source));
    const best = candidates[0]; const second = candidates[1];
    const ambiguous = !!best && !!second && best.score - second.score <= 0.1;
    if (best && best.score >= 0.9 && best.typeMatch && !ambiguous) {
      const patch = { from: best.source, to: spec.field, value: record[best.source], score: best.score, schemaField: spec };
      decisions.push({ target: spec.field, status: 'auto-patched', selected: best, candidates, diagnostic: `Mapped ${best.source} to ${spec.field} using ${best.method}`, patchHash: await digest(patch) });
    } else if (best && (best.score >= 0.65 || ambiguous)) {
      decisions.push({ target: spec.field, status: 'approval', selected: best, candidates, diagnostic: ambiguous ? 'Multiple candidate fields are within 0.10 confidence. Human mapping is required.' : `Confidence ${best.score.toFixed(2)} is below the auto-patch threshold.` });
    } else if (spec.required) {
      decisions.push({ target: spec.field, status: 'rejected', candidates, diagnostic: `Required field ${spec.field} is missing. No safe candidate reached 0.65 confidence.` });
    }
  }
  return decisions;
}
