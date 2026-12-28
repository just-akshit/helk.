import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOB_VERSION,
  decryptBlob,
  decryptPayload,
  deriveKey,
  encryptBlob,
  encryptPayload,
  generateSalt,
  isEncryptedEnvelope,
} from '../src/crypto.ts';

test('deriveKey caches per (passphrase, salt) and returns non-extractable AES-GCM key', async () => {
  const salt = generateSalt();
  const k1 = await deriveKey('correct horse battery staple', salt);
  const k2 = await deriveKey('correct horse battery staple', salt);
  assert.equal(k1, k2);
  assert.equal(k1.extractable, false);
  assert.equal(k1.algorithm.name, 'AES-GCM');
});

test('encryptPayload / decryptPayload round-trip JSON and preserve null tombstones', async () => {
  const salt = generateSalt();
  const key = await deriveKey('my-pass', salt);

  const payload = { id: 'n1', body: 'Secret margin note', page: 42 };
  const env = await encryptPayload(key, 'note', 'n1', payload);
  assert.equal(isEncryptedEnvelope(env), true);

  const out = await decryptPayload(key, 'note', 'n1', env);
  assert.deepEqual(out, payload);

  // Tombstones pass through unencrypted.
  assert.equal(await encryptPayload(key, 'note', 'n1', null), null);
  assert.equal(await decryptPayload(key, 'note', 'n1', null), null);
});

test('decryptPayload throws on missing key, wrong passphrase, tampered byte, and AAD swap', async () => {
  const salt = generateSalt();
  const key = await deriveKey('right-pass', salt);
  const wrongKey = await deriveKey('wrong-pass', salt);

  const env = await encryptPayload(key, 'note', 'n1', { body: 'Top secret' });
  assert.ok(env);

  // Missing key when encrypted envelope arrives.
  await assert.rejects(() => decryptPayload(null, 'note', 'n1', env), /Sync passphrase required/);

  // Wrong passphrase fails GCM tag verification.
  await assert.rejects(() => decryptPayload(wrongKey, 'note', 'n1', env));

  // Swapped kind|id fails AAD verification.
  await assert.rejects(() => decryptPayload(key, 'note', 'n2', env));
  await assert.rejects(() => decryptPayload(key, 'book', 'n1', env));

  // Tampered ciphertext byte fails GCM tag verification.
  const raw = Buffer.from(env.ct, 'base64');
  raw[0] ^= 0xff;
  await assert.rejects(() =>
    decryptPayload(key, 'note', 'n1', { ...env, ct: raw.toString('base64') }),
  );
});

test('encryptBlob / decryptBlob round-trip binary framing and reject tampering / wrong key', async () => {
  const salt = generateSalt();
  const key = await deriveKey('blob-pass', salt);
  const wrongKey = await deriveKey('other-pass', salt);

  const plain = new TextEncoder().encode('%PDF-1.4 encrypted book contents');
  const framed = await encryptBlob(key, plain);
  assert.equal(framed[0], BLOB_VERSION);
  assert.equal(framed.byteLength, 1 + 12 + plain.byteLength + 16);

  const out = await decryptBlob(key, framed);
  assert.deepEqual(out, plain);

  await assert.rejects(() => decryptBlob(wrongKey, framed));

  const tampered = new Uint8Array(framed);
  tampered[tampered.length - 1] ^= 0x01;
  await assert.rejects(() => decryptBlob(key, tampered));
});
