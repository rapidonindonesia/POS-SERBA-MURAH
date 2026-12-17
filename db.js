const DB_NAME = 'SerbaMurahPOS_DB';
const DB_VERSION = 2;

const LocalDB = {
  db: null,

  async init() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('queue_trx')) db.createObjectStore('queue_trx', { keyPath: 'id_transaksi' });
        if (!db.objectStoreNames.contains('queue_shift')) db.createObjectStore('queue_shift', { keyPath: 'shift_id' });
        if (!db.objectStoreNames.contains('queue_konversi')) db.createObjectStore('queue_konversi', { keyPath: 'id_log' });
        if (!db.objectStoreNames.contains('history_trx')) db.createObjectStore('history_trx', { keyPath: 'id_transaksi' });
      };
      req.onsuccess = (e) => { this.db = e.target.result; resolve(this.db); };
      req.onerror = (e) => reject(e.target.error);
    });
  },

  async setKV(key, val) {
    const tx = this.db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(val, key);
    return new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = rej; });
  },

  async getKV(key) {
    const tx = this.db.transaction('kv', 'readonly');
    const req = tx.objectStore('kv').get(key);
    return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = rej; });
  },

  async put(storeName, obj) {
    const tx = this.db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(obj);
    return new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = rej; });
  },

  async getAll(storeName) {
    const tx = this.db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    return new Promise((res, rej) => { req.onsuccess = () => res(req.result || []); req.onerror = rej; });
  },

  async del(storeName, key) {
    const tx = this.db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    return new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = rej; });
  }
};
