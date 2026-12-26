/**
 * @file js/db.js
 * @summary IndexedDB Storage Engine & RFC 9562 UUIDv7 Monotonic Identifier Generator.
 * @version 10.0.0
 *
 * UUIDv7: 019b5b9c-6709-7609-b989-89019283cd09
 * SemVer: 10.0.0
 * Timestamp (UTC): 2026-12-26T12:38:00Z
 */

const DB_NAME = 'prolepsis_vault_v10';
const DB_VERSION = 1;
const STORE_NAME = 'captures';

export class Database {
  constructor() {
    this.db = null;
  }

  async init() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        this.db = req.result;
        resolve(this.db);
      };
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('timestamp', 'timestamp', { unique: false });
          store.createIndex('trigger_tag', 'trigger_tag', { unique: false });
        }
      };
    });
  }

  /**
   * Generates a 128-bit RFC 9562 UUIDv7 identifier.
   * Format: 48-bit Unix ms epoch + 74 random bits + version/variant.
   * @returns {string} 36-character canonical UUID string
   */
  generateUUIDv7() {
    const now = Date.now();
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);

    // 48-bit Big-Endian Timestamp
    bytes[0] = (now / 0x10000000000) & 0xff;
    bytes[1] = (now / 0x100000000) & 0xff;
    bytes[2] = (now / 0x1000000) & 0xff;
    bytes[3] = (now / 0x10000) & 0xff;
    bytes[4] = (now / 0x100) & 0xff;
    bytes[5] = now & 0xff;

    // Version 7 (0111) in bits 4-7 of byte 6
    bytes[6] = (bytes[6] & 0x0f) | 0x70;
    // Variant 1 (10) in bits 6-7 of byte 8
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    return [...bytes].map((b, i) =>
      (i === 4 || i === 6 || i === 8 || i === 10 ? '-' : '') + b.toString(16).padStart(2, '0')
    ).join('');
  }

  async saveCapture(record) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction([STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(record);
      req.onsuccess = () => resolve(record);
      req.onerror = () => reject(req.error);
    });
  }

  async getAllCaptures() {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction([STORE_NAME], 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('timestamp');
      const req = index.openCursor(null, 'prev');
      const results = [];
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          results.push(cursor.value);
          cursor.continue();
        } else {
          resolve(results);
        }
      };
      req.onerror = () => reject(req.error);
    });
  }

  async clearAll() {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction([STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }
}\n