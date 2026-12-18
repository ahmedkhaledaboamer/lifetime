// Attachment files live in IndexedDB in this browser; the document only records the file's name, size and id.
const DB = 'apexaora.ltf-erp.files'; const STORE = 'files';
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
async function tx<T>(mode: IDBTransactionMode, fn: (st: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => { const t = db.transaction(STORE, mode); const rq = fn(t.objectStore(STORE)); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); t.oncomplete = () => db.close(); });
}
export const putFile = (id: string, blob: Blob) => tx('readwrite', (st) => st.put(blob, id));
export const getFile = (id: string) => tx<Blob | undefined>('readonly', (st) => st.get(id) as IDBRequest<Blob | undefined>);
export const deleteFile = (id: string) => tx('readwrite', (st) => st.delete(id));
