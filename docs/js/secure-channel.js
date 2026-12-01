/**
 * Light-weight session security + reliability helpers for the serverless Stage <-> Remote link.
 *
 * Public MQTT brokers let anybody subscribe to wildcard topics, so a guessable 6-char session code is
 * not enough. Every wire payload is therefore AES-GCM encrypted with a key derived from the session
 * code + a random per-session secret that only travels inside the QR code (URL #fragment) or the
 * manually typed full code. The topic carries a short key-derived tag so different secrets never mix.
 *
 * Wire format (MQTT payload): [0x02][12-byte IV][AES-GCM ciphertext+tag]
 *   plaintext = UTF-8 JSON text (starts with "{")  OR  a binary chunk frame (starts with 0x01).
 */

export const SECRET_LEN = 8;
export const SECURE_MAGIC = 0x02;
const SECRET_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const KDF_ITERATIONS = 20000;

const te = new TextEncoder();
const td = new TextDecoder();

export function makeSessionSecret(len = SECRET_LEN) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) out += SECRET_ALPHABET[bytes[i] % SECRET_ALPHABET.length];
  return out;
}

export function normalizeSecret(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Parse whatever a human or a QR code gives us into { sessionId, secret }.
 * Accepts: full URL (…?session=ABC234#k=K7Q9XM2P), "ABC234 K7Q9 XM2P", "ABC234-K7Q9XM2P", or just 6 chars.
 */
export function parsePairInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return { sessionId: '', secret: '' };
  if (/^https?:\/\//i.test(text)) {
    try {
      const u = new URL(text);
      const sessionId = (u.searchParams.get('session') || '').trim().toUpperCase();
      const frag = new URLSearchParams(u.hash.replace(/^#/, ''));
      return { sessionId, secret: normalizeSecret(frag.get('k') || u.searchParams.get('k')) };
    } catch {
      return { sessionId: '', secret: '' };
    }
  }
  const clean = normalizeSecret(text);
  return { sessionId: clean.slice(0, 6), secret: clean.slice(6) };
}

export function formatFullCode(sessionId, secret) {
  return secret ? `${sessionId} ${secret.slice(0, 4)} ${secret.slice(4)}` : sessionId;
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Derive { key, tag } for a session. `tag` is a one-way key-derived label used inside topic names. */
export async function deriveSessionKeys(sessionId, secret) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto unavailable (needs https or localhost)');
  const base = await subtle.importKey('raw', te.encode(`${sessionId}|${secret}`), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: te.encode(`smc-v3|${sessionId}`), iterations: KDF_ITERATIONS },
    base,
    256 + 48
  );
  const raw = new Uint8Array(bits);
  const key = await subtle.importKey('raw', raw.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const tag = toHex(raw.slice(32, 38));
  return { key, tag };
}

export async function encryptPayload(key, plainBytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plainBytes));
  const out = new Uint8Array(1 + 12 + ct.length);
  out[0] = SECURE_MAGIC;
  out.set(iv, 1);
  out.set(ct, 13);
  return out;
}

/** Returns the plaintext bytes, or null if the frame is not ours / was tampered with / wrong key. */
export async function decryptPayload(key, wireBytes) {
  if (!wireBytes || wireBytes.length < 13 + 16 || wireBytes[0] !== SECURE_MAGIC) return null;
  try {
    const iv = wireBytes.subarray(1, 13);
    const ct = wireBytes.subarray(13);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
  } catch {
    return null;
  }
}

export function encodeJsonPlain(obj) {
  return te.encode(typeof obj === 'string' ? obj : JSON.stringify(obj));
}
export function decodeJsonPlain(bytes) {
  return td.decode(bytes);
}

/** Bounded "seen message ids" set used to drop duplicates delivered via several brokers/retries. */
export class SeenIds {
  constructor(max = 600, ttlMs = 5 * 60 * 1000) {
    this.max = max;
    this.ttlMs = ttlMs;
    this.map = new Map();
  }
  /** @returns true if id was already seen (duplicate); records it otherwise. */
  check(id, now = Date.now()) {
    if (!id) return false;
    const prev = this.map.get(id);
    if (prev !== undefined && now - prev < this.ttlMs) return true;
    this.map.delete(id);
    this.map.set(id, now);
    while (this.map.size > this.max) {
      this.map.delete(this.map.keys().next().value);
    }
    return false;
  }
}

/** Exponential backoff with jitter: 1s, 2s, 4s … capped. */
export function backoffDelay(attempt, { base = 1000, cap = 30000, jitter = 0.35 } = {}) {
  const raw = Math.min(cap, base * 2 ** Math.max(0, attempt));
  const spread = raw * jitter;
  return Math.round(raw - spread + Math.random() * spread * 2);
}

/** Commands worth acknowledging/retrying; high-frequency slider streams are fire-and-forget. */
export function commandNeedsAck(payload) {
  const t = payload?.type;
  if (typeof t !== 'string' || !t.startsWith('remote:')) return false;
  if (t === 'remote:links-request' || t === 'remote:resync') return false;
  if (t === 'remote:audio-control' && payload.action === 'volume') return false;
  if (t === 'remote:yt-control' && payload.action === 'volume') return false;
  if (t === 'remote:video-control' && payload.action === 'seek') return false;
  if (t === 'remote:zoom' && !payload.final) return false; // live pinch frames: latest wins, the final one is acked
  return true;
}

/** Compress a sorted list of indices into [start,end] ranges (for compact "missing chunks" replies). */
export function toRanges(indices) {
  const out = [];
  for (const i of indices) {
    const last = out[out.length - 1];
    if (last && i === last[1] + 1) last[1] = i;
    else out.push([i, i]);
  }
  return out;
}
export function fromRanges(ranges, total) {
  const out = [];
  for (const [a, b] of ranges || []) {
    for (let i = Math.max(0, a); i <= Math.min(total - 1, b); i++) out.push(i);
  }
  return out;
}
