import { digest } from '@/lib/engine/ledger';
const DATABASE = 'lenvik';
const VERSION = 5;
const STORES = ['workers', 'ledger', 'approvals', 'memory', 'snapshots', 'operatorMetrics', 'auditRecords', 'auditBatches', 'auditExports', 'auditSources'];
export function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB is unavailable in this environment'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    request.onupgradeneeded = () => { for (const store of STORES) if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath: 'id' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB'));
  });
}
export async function put(store: string, value: { id: string; [key: string]: unknown }) {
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
export function putRecord(store: string, value: { id: string; [key: string]: unknown }): Promise<void> { return put(store, value); }
