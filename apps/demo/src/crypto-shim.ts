// The two node:crypto calls the API's auth module makes, for the browser build.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export function createHash(algorithm: string) {
  if (algorithm !== 'sha256') throw new Error(`unsupported hash ${algorithm}`);
  const parts: Uint8Array[] = [];
  return {
    update(data: string) {
      parts.push(new TextEncoder().encode(data));
      return this;
    },
    digest(encoding: 'hex') {
      if (encoding !== 'hex') throw new Error(`unsupported encoding ${encoding}`);
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        all.set(p, at);
        at += p.length;
      }
      return bytesToHex(sha256(all));
    },
  };
}

export function randomBytes(n: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return {
    toString(encoding: 'base64url' | 'hex') {
      if (encoding === 'hex') return bytesToHex(bytes);
      return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },
  };
}
