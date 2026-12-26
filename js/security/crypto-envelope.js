/**
 * @file js/security/crypto-envelope.js
 * @summary Zero-Knowledge WebCrypto AES-256-GCM Envelope Encryption Manager.
 * @version 10.0.0
 *
 * UUIDv7: 019ad08c-0a15-77b3-82a0-482181729011
 * SemVer: 10.0.0
 * Timestamp (UTC): 2026-12-26T12:38:00Z
 */

export class CryptoEnvelopeManager {
  constructor() {
    this.keyDerivationIterations = 100000;
    this.ivByteLength = 12; // 96 bits
    this.saltByteLength = 16;
  }

  async deriveKey(passphrase, salt) {
    const encoder = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode(passphrase),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );

    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt,
        iterations: this.keyDerivationIterations,
        hash: 'SHA-256'
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async seal(plaintext, key) {
    const iv = new Uint8Array(this.ivByteLength);
    crypto.getRandomValues(iv);

    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      plaintext
    );

    const packed = new Uint8Array(iv.byteLength + ciphertext.byteLength);
    packed.set(iv, 0);
    packed.set(new Uint8Array(ciphertext), iv.byteLength);
    return packed;
  }

  async unseal(sealedEnvelope, key) {
    const iv = sealedEnvelope.subarray(0, this.ivByteLength);
    const ciphertext = sealedEnvelope.subarray(this.ivByteLength);

    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );
    return new Uint8Array(decrypted);
  }
}\n