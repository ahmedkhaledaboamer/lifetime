// ZATCA phase 2 style QR stamp: invoice hash, previous invoice hash and an ECDSA signature, built with the browser's Web Crypto.
// Demo only: the key pair is generated in this browser (P-256). A live system signs with the cryptographic stamp
// certificate ZATCA issues at onboarding (secp256k1) and sends each invoice to ZATCA for clearance or reporting.
const KEY = 'apexaora.ltf-erp.zatca-demo-key';
const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const;
let pair: Promise<CryptoKeyPair> | null = null;

function keys(): Promise<CryptoKeyPair> {
  if (pair) return pair;
  pair = (async () => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved?.priv && saved?.pub) {
        const privateKey = await crypto.subtle.importKey('jwk', saved.priv, ALG, false, ['sign']);
        const publicKey = await crypto.subtle.importKey('jwk', saved.pub, ALG, true, ['verify']);
        return { privateKey, publicKey } as CryptoKeyPair;
      }
    } catch { /* make a new key below */ }
    const kp = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
    try { localStorage.setItem(KEY, JSON.stringify({ priv: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: await crypto.subtle.exportKey('jwk', kp.publicKey) })); } catch { /* storage full */ }
    return kp;
  })();
  return pair;
}

const enc = new TextEncoder();
const b64 = (u: Uint8Array) => { let s = ''; u.forEach((b) => (s += String.fromCharCode(b))); return btoa(s); };
export async function sha256b64(text: string) { return b64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)))); }
/** Tag-length-value encoding, Base64: tag n+1 for the n-th field. */
export function tlvBytes(fields: (string | Uint8Array)[]) {
  const out: number[] = [];
  fields.forEach((f, i) => { const b = typeof f === 'string' ? enc.encode(f) : f; out.push(i + 1, b.length, ...b); });
  return b64(new Uint8Array(out));
}
/** ZATCA's hash for the first invoice in a chain: Base64 of the SHA-256 of "0". */
export const FIRST_PIH = 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';

export interface Stamp { qr: string; hash: string; pih: string; signature: string; verified: boolean }
/** Signs the invoice hash and returns the QR payload: seller, VAT number, time, total, VAT, hash, signature, public key. */
export async function zatcaStamp(fields: [string, string, string, string, string], canonical: string, previousCanonical?: string): Promise<Stamp> {
  const hash = await sha256b64(canonical);
  const pih = previousCanonical ? await sha256b64(previousCanonical) : FIRST_PIH;
  const kp = await keys();
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, enc.encode(hash)));
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', kp.publicKey));
  const verified = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, sig, enc.encode(hash));
  return { qr: tlvBytes([...fields, hash, b64(sig), spki]), hash, pih, signature: b64(sig), verified };
}
