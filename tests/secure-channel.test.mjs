import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeSessionSecret,
  normalizeSecret,
  parsePairInput,
  formatFullCode,
  deriveSessionKeys,
  encryptPayload,
  decryptPayload,
  encodeJsonPlain,
  decodeJsonPlain,
  SeenIds,
  backoffDelay,
  commandNeedsAck,
  toRanges,
  fromRanges,
} from '../docs/js/secure-channel.js';

test('secret has 8 unambiguous chars and the full code round-trips through manual entry parsing', () => {
  const secret = makeSessionSecret();
  assert.match(secret, /^[A-HJ-NP-Z2-9]{8}$/);
  const full = formatFullCode('ABC234', secret);
  for (const typed of [full, full.toLowerCase(), full.replace(/ /g, '-'), full.replace(/ /g, '')]) {
    assert.deepEqual(parsePairInput(typed), { sessionId: 'ABC234', secret });
  }
  const url = `https://x.github.io/app/remote.html?session=ABC234&b=1#k=${secret}`;
  assert.deepEqual(parsePairInput(url), { sessionId: 'ABC234', secret });
  // 6-char only: no secret -> caller must refuse
  assert.deepEqual(parsePairInput('abc234'), { sessionId: 'ABC234', secret: '' });
  assert.equal(normalizeSecret('  k7q9-xm2p '), 'K7Q9XM2P');
});

test('AES-GCM channel: same session+secret decrypts, other secret/session or tampering is rejected', async () => {
  const a = await deriveSessionKeys('ABC234', 'K7Q9XM2P');
  const a2 = await deriveSessionKeys('ABC234', 'K7Q9XM2P');
  const wrong = await deriveSessionKeys('ABC234', 'K7Q9XM2Q');
  const other = await deriveSessionKeys('ZZZ999', 'K7Q9XM2P');
  assert.equal(a.tag, a2.tag);
  assert.notEqual(a.tag, wrong.tag);
  assert.notEqual(a.tag, other.tag);

  const msg = { type: 'remote:go-live', text: 'שלום' };
  const wire = await encryptPayload(a.key, encodeJsonPlain(msg));
  assert.equal(wire[0], 0x02);
  assert.deepEqual(JSON.parse(decodeJsonPlain(await decryptPayload(a2.key, wire))), msg);
  assert.equal(await decryptPayload(wrong.key, wire), null);
  const tampered = wire.slice();
  tampered[tampered.length - 1] ^= 1;
  assert.equal(await decryptPayload(a.key, tampered), null);
  assert.equal(await decryptPayload(a.key, new Uint8Array([1, 2, 3])), null);
});

test('SeenIds drops duplicates, expires them and stays bounded', () => {
  const seen = new SeenIds(3, 1000);
  assert.equal(seen.check('a', 0), false);
  assert.equal(seen.check('a', 10), true);
  assert.equal(seen.check('a', 2000), false); // expired
  seen.check('b', 2001); seen.check('c', 2002); seen.check('d', 2003);
  assert.ok(seen.map.size <= 3);
  assert.equal(seen.check('', 0), false);
});

test('backoffDelay grows exponentially, is capped and jittered', () => {
  const opts = { base: 1000, cap: 30000, jitter: 0 };
  assert.equal(backoffDelay(0, opts), 1000);
  assert.equal(backoffDelay(3, opts), 8000);
  assert.equal(backoffDelay(20, opts), 30000);
  for (let i = 0; i < 50; i++) {
    const d = backoffDelay(2, { base: 1000, cap: 30000, jitter: 0.35 });
    assert.ok(d >= 4000 * 0.65 - 1 && d <= 4000 * 1.35 + 1);
  }
});

test('only real commands need an ack; high-frequency/idempotent ones do not', () => {
  assert.equal(commandNeedsAck({ type: 'remote:go-live' }), true);
  assert.equal(commandNeedsAck({ type: 'remote:links-op', op: {} }), true);
  assert.equal(commandNeedsAck({ type: 'remote:links-request' }), false);
  assert.equal(commandNeedsAck({ type: 'remote:audio-control', action: 'volume' }), false);
  assert.equal(commandNeedsAck({ type: 'remote:audio-control', action: 'pause' }), true);
  assert.equal(commandNeedsAck({ type: 'remote:video-control', action: 'seek' }), false);
  assert.equal(commandNeedsAck({ type: 'remote:zoom', final: false }), false);
  assert.equal(commandNeedsAck({ type: 'remote:zoom', final: true }), true);
  assert.equal(commandNeedsAck({ type: 'asset:chunk' }), false);
  assert.equal(commandNeedsAck(null), false);
});

test('chunk range helpers round-trip', () => {
  assert.deepEqual(toRanges([0, 1, 2, 5, 7, 8]), [[0, 2], [5, 5], [7, 8]]);
  assert.deepEqual(fromRanges([[0, 2], [5, 5], [7, 8]], 20), [0, 1, 2, 5, 7, 8]);
  assert.deepEqual(fromRanges([[0, 99]], 3), [0, 1, 2]); // clamped to total
  assert.deepEqual(toRanges([]), []);
});
