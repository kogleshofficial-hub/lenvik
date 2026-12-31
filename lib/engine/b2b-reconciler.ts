import { digest, stableStringify } from './ledger';
export type TradeTerms = { orderId: string; quantity: number; unitPrice: number; freightWeight: number; paymentDays: number; currency: string };
export type ReconcilePolicy = { quantityTolerance: number; priceTolerance: number; weightTolerance: number; paymentDayTolerance: number };
export type BilateralResult = { status: 'settled' | 'counter-proposed' | 'halted'; rounds: { round: number; buyer: TradeTerms; supplier: TradeTerms; differences: string[]; action: string }[]; finalTerms?: TradeTerms; receipt?: unknown; reason?: string };
const validateTerms = (terms: TradeTerms, party: string) => { const errors: string[] = []; if (!terms.orderId.trim()) errors.push(`${party}: order identifier is required`); if (!Number.isFinite(terms.quantity) || terms.quantity < 0) errors.push(`${party}: quantity must be finite and non-negative`); if (!Number.isFinite(terms.unitPrice) || terms.unitPrice < 0) errors.push(`${party}: unit price must be finite and non-negative`); if (!Number.isFinite(terms.freightWeight) || terms.freightWeight < 0) errors.push(`${party}: freight weight must be finite and non-negative`); if (!Number.isInteger(terms.paymentDays) || terms.paymentDays < 0) errors.push(`${party}: payment days must be a non-negative integer`); if (!/^[A-Z]{3}$/.test(terms.currency)) errors.push(`${party}: currency must be a three-letter uppercase code`); return errors; };
const diff = (a: TradeTerms, b: TradeTerms, policy: ReconcilePolicy) => {
  const hard: string[] = []; const soft: string[] = [];
  if (a.orderId !== b.orderId) hard.push('Order identifiers differ'); if (a.currency !== b.currency) hard.push('Currency codes differ');
  if (Math.abs(a.quantity - b.quantity) > policy.quantityTolerance) hard.push('Quantity discrepancy exceeds policy tolerance'); else if (a.quantity !== b.quantity) soft.push('Quantity counter-proposal required');
  if (Math.abs(a.unitPrice - b.unitPrice) > policy.priceTolerance) hard.push('Unit price discrepancy exceeds policy tolerance'); else if (a.unitPrice !== b.unitPrice) soft.push('Unit price counter-proposal required');
  if (Math.abs(a.freightWeight - b.freightWeight) > policy.weightTolerance) hard.push('Freight weight discrepancy exceeds policy tolerance'); else if (a.freightWeight !== b.freightWeight) soft.push('Freight weight counter-proposal required');
  if (Math.abs(a.paymentDays - b.paymentDays) > policy.paymentDayTolerance) hard.push('Payment terms discrepancy exceeds policy tolerance'); else if (a.paymentDays !== b.paymentDays) soft.push('Payment terms counter-proposal required');
  return { hard, soft };
};
async function signReceipt(terms: TradeTerms) {
  const keys = await Promise.all([crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']), crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])]);
  const bytes = new TextEncoder().encode(stableStringify(terms));
  const signatures = await Promise.all(keys.map(async (key, index) => ({ party: index === 0 ? 'buyer' : 'supplier', publicKey: await crypto.subtle.exportKey('jwk', key.publicKey), signature: [...new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, bytes))].map(v => v.toString(16).padStart(2, '0')).join('') })));
  const receipt = { protocol: 'Lenvik bilateral settlement v1', terms, termsHash: await digest(terms), signedAt: new Date().toISOString(), signatures };
  return receipt;
}
export async function verifyBilateralReceipt(receipt: any): Promise<boolean> {
  if (!receipt?.terms || !Array.isArray(receipt.signatures) || receipt.signatures.length !== 2) return false;
  const bytes = new TextEncoder().encode(stableStringify(receipt.terms));
  for (const party of receipt.signatures) {
    try { const key = await crypto.subtle.importKey('jwk', party.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']); const signature = new Uint8Array(String(party.signature).match(/.{1,2}/g)?.map((x: string) => parseInt(x, 16)) ?? []); if (!await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, bytes)) return false; } catch { return false; }
  }
  return await digest(receipt.terms) === receipt.termsHash;
}
export async function reconcileBilateral(buyer: TradeTerms, supplier: TradeTerms, buyerPolicy: ReconcilePolicy, supplierPolicy: ReconcilePolicy): Promise<BilateralResult> {
  const invalid = [...validateTerms(buyer, 'Buyer'), ...validateTerms(supplier, 'Supplier')]; if (invalid.length) return { status: 'halted', rounds: [{ round: 1, buyer: { ...buyer }, supplier: { ...supplier }, differences: invalid, action: 'Halted due to invalid participant terms' }], reason: invalid.join('; ') };
  const policy: ReconcilePolicy = { quantityTolerance: Math.min(buyerPolicy.quantityTolerance, supplierPolicy.quantityTolerance), priceTolerance: Math.min(buyerPolicy.priceTolerance, supplierPolicy.priceTolerance), weightTolerance: Math.min(buyerPolicy.weightTolerance, supplierPolicy.weightTolerance), paymentDayTolerance: Math.min(buyerPolicy.paymentDayTolerance, supplierPolicy.paymentDayTolerance) };
  const rounds: BilateralResult['rounds'] = []; let b = { ...buyer }; let s = { ...supplier };
  for (let round = 1; round <= 3; round++) {
    const current = diff(b, s, policy); rounds.push({ round, buyer: { ...b }, supplier: { ...s }, differences: [...current.hard, ...current.soft], action: current.hard.length ? 'Halted due to hard discrepancy' : current.soft.length ? 'Counter-proposed terms within shared tolerance' : 'All terms match' });
    if (current.hard.length) return { status: 'halted', rounds, reason: current.hard.join('; ') };
    if (!current.soft.length) { const receipt = await signReceipt(b); return { status: round === 1 ? 'settled' : 'counter-proposed', rounds, finalTerms: b, receipt }; }
    const midpoint = (x: number, y: number) => Number(((x + y) / 2).toFixed(4));
    b = { ...b, quantity: midpoint(b.quantity, s.quantity), unitPrice: midpoint(b.unitPrice, s.unitPrice), freightWeight: midpoint(b.freightWeight, s.freightWeight), paymentDays: Math.round(midpoint(b.paymentDays, s.paymentDays)) };
    s = { ...s, quantity: b.quantity, unitPrice: b.unitPrice, freightWeight: b.freightWeight, paymentDays: b.paymentDays };
  }
  return { status: 'halted', rounds, reason: 'Negotiation did not converge within three deterministic rounds' };
}
