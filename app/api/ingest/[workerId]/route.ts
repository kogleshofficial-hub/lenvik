import { NextRequest, NextResponse } from 'next/server';
export const runtime = 'edge';
const MAX_BYTES = 256_000;
const MAX_AGE_SECONDS = 300;
const seenNonces = new Map<string, number>();
const encoder = new TextEncoder();
function toHex(bytes: ArrayBuffer) { return [...new Uint8Array(bytes)].map(v => v.toString(16).padStart(2, '0')).join(''); }
function safeEqual(a: string, b: string) { if (a.length !== b.length) return false; let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i); return diff === 0; }
async function hmac(secret: string, message: string) { const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(message))); }
function validate(payload: unknown): string[] {
  const errors: string[] = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return ['Payload must be a JSON object'];
  const row = payload as Record<string, unknown>;
  if (typeof row.id !== 'string' || !row.id.trim() || row.id.length > 160) errors.push('A valid id string is required');
  if (row.amount !== undefined && (typeof row.amount !== 'number' || !Number.isFinite(row.amount) || row.amount < 0)) errors.push('amount must be a finite non-negative number');
  if (row.currency !== undefined && (typeof row.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency))) errors.push('currency must be a three-letter uppercase code');
  if (row.date !== undefined && (typeof row.date !== 'string' || Number.isNaN(Date.parse(row.date)))) errors.push('date must be a valid date string');
  if (row.lineItems !== undefined) {
    if (!Array.isArray(row.lineItems) || row.lineItems.length === 0) errors.push('lineItems must be a non-empty array');
    else {
      let sum = 0;
      for (const item of row.lineItems) {
        let value: number;
        if (typeof item === 'number') value = item;
        else if (item && typeof item === 'object') {
          const line = item as Record<string, unknown>;
          value = Number(line.quantity) * Number(line.unitPrice);
        } else { errors.push('Each line item must be a number or an object'); continue; }
        if (!Number.isFinite(value) || value < 0) errors.push('Line item values must be finite and non-negative');
        sum += value;
      }
      if (!Number.isFinite(sum)) errors.push('Line item sum overflowed');
      if (row.total !== undefined && (typeof row.total !== 'number' || !Number.isFinite(row.total) || Math.abs(sum - row.total) > 0.01)) errors.push('Line item math does not match total');
    }
  }
  if (typeof row.total === 'number' && (!Number.isFinite(row.total) || row.total < 0)) errors.push('total must be finite and non-negative');
  return errors;
}
export async function POST(request: NextRequest, { params }: { params: Promise<{ workerId: string }> }) {
  const { workerId } = await params;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(workerId)) return NextResponse.json({ ok: false, error: 'Invalid worker identifier' }, { status: 400 });
  const secret = process.env.LENVIK_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: 'Webhook gateway is not configured. Set LENVIK_WEBHOOK_SECRET in the deployment environment.' }, { status: 503 });
  const timestamp = request.headers.get('x-lenvik-timestamp') || '';
  const nonce = request.headers.get('x-lenvik-nonce') || '';
  const signature = (request.headers.get('x-lenvik-signature') || '').replace(/^sha256=/i, '').toLowerCase();
  if (!/^\d{10}$/.test(timestamp) || !/^[a-f0-9-]{16,80}$/i.test(nonce) || !/^[a-f0-9]{64}$/.test(signature)) return NextResponse.json({ ok: false, error: 'Missing or malformed authentication headers' }, { status: 401 });
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > MAX_AGE_SECONDS) return NextResponse.json({ ok: false, error: 'Timestamp outside the 300 second acceptance window' }, { status: 401 });
  const raw = await request.text();
  if (encoder.encode(raw).byteLength > MAX_BYTES) return NextResponse.json({ ok: false, error: 'Payload too large' }, { status: 413 });
  const expected = await hmac(secret, `${timestamp}.${nonce}.${workerId}.${raw}`);
  if (!safeEqual(expected, signature)) return NextResponse.json({ ok: false, error: 'HMAC signature verification failed' }, { status: 401 });
  const nonceKey = `${workerId}:${nonce}`;
  for (const [key, expires] of seenNonces) if (expires <= now) seenNonces.delete(key);
  if (seenNonces.has(nonceKey)) return NextResponse.json({ ok: false, error: 'Replay detected for this nonce' }, { status: 409 });
  seenNonces.set(nonceKey, now + MAX_AGE_SECONDS);
  if (seenNonces.size > 5000) seenNonces.delete(seenNonces.keys().next().value as string);
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return NextResponse.json({ ok: false, error: 'Malformed JSON body' }, { status: 400 }); }
  const diagnostics = validate(payload);
  if (diagnostics.length) return NextResponse.json({ ok: false, error: 'Payload validation failed', diagnostics }, { status: 422 });
  const payloadHash = toHex(await crypto.subtle.digest('SHA-256', encoder.encode(raw)));
  const acceptedAt = new Date().toISOString();
  const receiptBody = `${workerId}.${payloadHash}.${acceptedAt}`;
  const receipt = { workerId, payloadHash, acceptedAt, mode: 'authenticated-edge-validation', signature: `sha256=${await hmac(secret, receiptBody)}`, receiptBody };
  return NextResponse.json({ ok: true, receipt, note: 'Edge validates authenticated intake. It does not access browser IndexedDB or execute the browser worker.' }, { status: 202 });
}
export async function GET(_request: NextRequest, { params }: { params: Promise<{ workerId: string }> }) { const { workerId } = await params; if (!/^[a-zA-Z0-9_-]{1,80}$/.test(workerId)) return NextResponse.json({ ok: false, error: 'Invalid worker identifier' }, { status: 400 }); return NextResponse.json({ ok: true, workerId, method: 'GET', mode: 'HMAC-SHA256 protected POST required' }); }
