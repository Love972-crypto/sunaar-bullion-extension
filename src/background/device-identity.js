import { bytesToBase64Url, canonicalJson, sha256Base64Url } from '../core/protocol.js';

const DB_NAME = 'sunaar-bullion-secure';
const STORE_NAME = 'device-identity';
const KEY_ID = 'primary';

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readRecord() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).get(KEY_ID);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
  });
}

async function writeRecord(record) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record, KEY_ID);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

async function createIdentity() {
  const generated = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const privateJwk = await crypto.subtle.exportKey('jwk', generated.privateKey);
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', generated.publicKey);
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const deviceId = `dev_${(await sha256Base64Url(canonicalJson(publicKeyJwk))).slice(0, 24)}`;
  const record = { deviceId, publicKeyJwk, privateKey, createdAt: new Date().toISOString() };
  await writeRecord(record);
  return record;
}

export async function getDeviceIdentity() {
  return (await readRecord()) ?? createIdentity();
}

export async function signEnvelope(envelope) {
  const identity = await getDeviceIdentity();
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    identity.privateKey,
    new TextEncoder().encode(canonicalJson(envelope)),
  );
  return { signature: bytesToBase64Url(signature), deviceId: identity.deviceId };
}
