// Couche d'accès bas niveau à IndexedDB (la base de données locale du navigateur).
// IndexedDB conserve les données après fermeture de l'app et redémarrage de l'iPhone.

const DB_NAME = 'forge-db';
const DB_VERSION = 3; // v2 : nutrition (foods, logs) · v3 : repas favoris
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    // Appelé à la création de la base, ou quand DB_VERSION augmente (migrations futures)
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('exercises')) db.createObjectStore('exercises', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('programs')) db.createObjectStore('programs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('sessions')) {
        const s = db.createObjectStore('sessions', { keyPath: 'id' });
        s.createIndex('startedAt', 'startedAt');
        s.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('foods')) db.createObjectStore('foods', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('favorites')) db.createObjectStore('favorites', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('logs')) {
        const l = db.createObjectStore('logs', { keyPath: 'id' });
        l.createIndex('date', 'date');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// Exécute une opération dans une transaction et ne rend la main
// qu'une fois la transaction terminée (= écrite sur le disque).
function run(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const os = tx.objectStore(store);
    let result;
    const req = fn(os);
    if (req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export const getAll = store => run(store, 'readonly', os => os.getAll());
export const put = (store, value) => run(store, 'readwrite', os => os.put(value));
export const putMany = (store, values) =>
  values.length ? run(store, 'readwrite', os => { values.forEach(v => os.put(v)); }) : Promise.resolve();
export const setKV = (key, value) => put('kv', { key, value });
export const get = (store, key) => run(store, 'readonly', os => os.get(key));
export const del = (store, key) => run(store, 'readwrite', os => os.delete(key));
export const clear = store => run(store, 'readwrite', os => os.clear());
export const getKV = async key => (await get('kv', key))?.value;
