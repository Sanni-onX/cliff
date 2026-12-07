const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAP = new Map([...ALPHABET].map((c, i) => [c, i]));

export function isBase58(s: string): boolean {
  if (s.length === 0) return false;
  for (const c of s) if (!MAP.has(c)) return false;
  return true;
}

/** Decode base58 → bytes. Returns null on invalid input. */
export function decodeBase58(s: string): Uint8Array | null {
  if (!isBase58(s)) return null;
  const bytes: number[] = [0];
  for (const c of s) {
    let carry = MAP.get(c)!;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i]! * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const c of s) {
    if (c !== '1') break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

export type InputShape = 'signature' | 'address' | 'text';

/** Classify a raw omnibox input by shape only (no network). */
export function classifyInput(raw: string): InputShape {
  const s = raw.trim();
  if (/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(s)) {
    const b = decodeBase58(s);
    if (b && b.length === 64) return 'signature';
  }
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) {
    const b = decodeBase58(s);
    if (b && b.length === 32) return 'address';
  }
  return 'text';
}

export function shortAddr(a: string, head = 4, tail = 4): string {
  if (a.length <= head + tail + 1) return a;
  return `${a.slice(0, head)}…${a.slice(-tail)}`;
}
