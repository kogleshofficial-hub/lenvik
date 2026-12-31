import { digest } from '@/lib/engine/ledger';
const DATABASE = 'lenvik';
const VERSION = 7;
const STORES = ['workers', 'ledger', 'approvals', 'memory', 'snapshots', 'operatorMetrics', 'auditRecords', 'auditBatches', 'auditExports', 'auditSources', 'builderDrafts', 'trustedVendors', 'freightReceipts', 'workspaceTelemetry', 'providerKeys', 'providerKeyMaterial'];
export function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable in this environment'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => { for (const store of STORES) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath: 'id' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB'));
  });
}
export async function put<T extends { id: string }>(store: string, value: T) {
  const db = await openDb();
  return new Promise<void>((resolve, reject) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(value); tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => { const error = tx.error; db.close(); reject(error); }; tx.onabort = () => { const error = tx.error; db.close(); reject(error); }; });
}
export async function getAll<T>(store: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => { const tx = db.transaction(store, 'readonly'); const req = tx.objectStore(store).getAll(); req.onsuccess = () => resolve(req.result as T[]); req.onerror = () => reject(req.error); tx.oncomplete = () => db.close(); });
}
export async function captureSnapshot(reason: string, ruleDiff = 'No explicit rule diff supplied') {
  const db = await openDb();
  const state = await new Promise<{ workers: unknown[]; memory: unknown[] }>((resolve, reject) => {
    const tx = db.transaction(['workers', 'memory'], 'readonly'); const a = tx.objectStore('workers').getAll(); const b = tx.objectStore('memory').getAll();
    tx.oncomplete = () => resolve({ workers: a.result, memory: b.result }); tx.onerror = () => reject(tx.error);
  });
  const snapshot = { id: crypto.randomUUID(), at: Date.now(), reason, workers: state.workers, memory: state.memory, workerCount: state.workers.length, memoryCount: state.memory.length, ruleDiff, rootHash: await digest(state) };
  await new Promise<void>((resolve, reject) => { const tx = db.transaction('snapshots', 'readwrite'); tx.objectStore('snapshots').add(snapshot); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
  db.close(); return snapshot;
}
export async function restoreSnapshot(snapshotId: string) {
  const db = await openDb();
  const snapshot = await new Promise<any>((resolve, reject) => { const tx = db.transaction('snapshots', 'readonly'); const req = tx.objectStore('snapshots').get(snapshotId); req.onsuccess = () => req.result ? resolve(req.result) : reject(new Error('Snapshot not found')); req.onerror = () => reject(req.error); });
  const expected = await digest({ workers: snapshot.workers, memory: snapshot.memory });
  if (expected !== snapshot.rootHash) { db.close(); throw new Error('Snapshot integrity check failed. Restore refused.'); }
  const rollback = { id: crypto.randomUUID(), at: Date.now(), worker: 'Workspace rollback', status: 'rollback', summary: `Restored snapshot ${snapshotId}`, payload: { snapshotId }, hash: expected };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['workers', 'memory', 'ledger'], 'readwrite');
    const workers = tx.objectStore('workers'); const memory = tx.objectStore('memory'); workers.clear(); memory.clear();
    for (const worker of snapshot.workers) workers.put(worker); for (const entry of snapshot.memory) memory.put(entry);
    tx.objectStore('ledger').put(rollback); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  });
  db.close(); return rollback;
}
export function getRecords<T>(store: string): Promise<T[]> { return getAll<T>(store); }
export function putRecord<T extends { id: string }>(store: string, value: T): Promise<void> { return put(store, value); }

export async function deleteRecord(store: string, id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).delete(id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { const error = tx.error; db.close(); reject(error); };
    tx.onabort = () => { const error = tx.error; db.close(); reject(error); };
  });
}
export type WorkspaceTelemetryEvent = {
  id: string;
  at: number;
  status: "success" | "waiting_approval" | "blocked" | "error";
  failedRule: boolean;
  amount: number;
  currency: string | null;
};
export async function recordWorkspaceTelemetry(event: WorkspaceTelemetryEvent): Promise<void> {
  const prevented = event.status === "blocked" && event.failedRule;
  await put("workspaceTelemetry", {
    id: event.id,
    at: event.at,
    preventedBadRecord: prevented,
    potentialErrorValue: prevented && Number.isFinite(event.amount) ? Math.max(0, event.amount) : 0,
    currency: event.currency || "Unspecified",
    status: event.status
  });
}
export async function getTelemetrySummary(): Promise<{ runs: number; preventedBadRecords: number; valuesByCurrency: Record<string, number> }> {
  const rows = await getAll<{ preventedBadRecord?: boolean; potentialErrorValue?: number; currency?: string }>("workspaceTelemetry");
  const valuesByCurrency: Record<string, number> = {};
  for (const row of rows) {
    if (!row.preventedBadRecord) continue;
    const currency = row.currency || "Unspecified";
    valuesByCurrency[currency] = (valuesByCurrency[currency] || 0) + (Number.isFinite(row.potentialErrorValue) ? Number(row.potentialErrorValue) : 0);
  }
  return { runs: rows.length, preventedBadRecords: rows.filter(row => row.preventedBadRecord).length, valuesByCurrency };
}
const EXPORTABLE_STORES = STORES.filter(store => store !== "providerKeys" && store !== "providerKeyMaterial");
export async function exportWorkspaceData(): Promise<{ format: string; version: number; exportedAt: string; stores: Record<string, unknown[]> }> {
  const entries = await Promise.all(EXPORTABLE_STORES.map(async store => [store, await getAll(store)] as const));
  return { format: "lenvik.workspace", version: 1, exportedAt: new Date().toISOString(), stores: Object.fromEntries(entries) };
}
export async function importWorkspaceData(input: unknown): Promise<number> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Workspace export must be a JSON object.");
  const payload = input as { format?: unknown; version?: unknown; stores?: unknown };
  if (payload.format !== "lenvik.workspace" || payload.version !== 1 || !payload.stores || typeof payload.stores !== "object" || Array.isArray(payload.stores)) {
    throw new Error("Unsupported workspace export format or version.");
  }
  const stores = payload.stores as Record<string, unknown>;
  let imported = 0;
  for (const store of EXPORTABLE_STORES) {
    const values = stores[store];
    if (values === undefined) continue;
    if (!Array.isArray(values)) throw new Error("Invalid records in store: " + store);
    const currentIds = new Set((await getAll<{ id: string }>(store)).map(item => item.id));
    for (const value of values) {
      if (!value || typeof value !== "object" || Array.isArray(value) || typeof (value as { id?: unknown }).id !== "string") continue;
      const record = value as { id: string };
      if (currentIds.has(record.id)) continue;
      await put(store, record);
      currentIds.add(record.id);
      imported += 1;
    }
  }
  return imported;
}
