// Cards and settings live in this browser's IndexedDB. Nothing is uploaded.
const open = new Promise((res, rej) => {
  const r = indexedDB.open('pocket-cards', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('cards', { keyPath: 'id' }); r.result.createObjectStore('settings'); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function run(store, mode, fn) {
  const tx = (await open).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  return new Promise((res, rej) => {
    tx.oncomplete = () => res(req.result);
    tx.onerror = tx.onabort = () => rej(tx.error || req.error);
  });
}
export const allCards = async () => (await run('cards', 'readonly', s => s.getAll())).sort((a, b) => a.createdAt - b.createdAt);
export const getCard = id => run('cards', 'readonly', s => s.get(id));
export const putCard = c => run('cards', 'readwrite', s => s.put(c));
export const removeCard = id => run('cards', 'readwrite', s => s.delete(id));
export const getSetting = k => run('settings', 'readonly', s => s.get(k));
export const putSetting = (k, v) => run('settings', 'readwrite', s => s.put(v, k));
export const removeSetting = k => run('settings', 'readwrite', s => s.delete(k));
