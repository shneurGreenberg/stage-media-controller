import test from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK_SIZE, makeSessionCode, splitBufferIntoChunks, StageHost } from '../docs/js/p2p.js';

test('makeSessionCode generates 6-char unambiguous uppercase pairing codes', () => {
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const code = makeSessionCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
    seen.add(code);
  }
  assert.ok(seen.size >= 38);
});

test('splitBufferIntoChunks handles empty, exact boundary, and multi-chunk buffers accurately', () => {
  const empty = new ArrayBuffer(0);
  const r0 = splitBufferIntoChunks(empty, 16);
  assert.equal(r0.totalChunks, 1);
  assert.equal(r0.totalBytes, 0);
  assert.equal(r0.chunks[0].byteLength, 0);

  const exact = new Uint8Array(CHUNK_SIZE * 2);
  for (let i = 0; i < exact.length; i++) exact[i] = i % 251;
  const r2 = splitBufferIntoChunks(exact.buffer, CHUNK_SIZE);
  assert.equal(r2.totalChunks, 2);
  assert.equal(r2.chunks[0].byteLength, CHUNK_SIZE);
  assert.equal(r2.chunks[1].byteLength, CHUNK_SIZE);

  // Reassemble non-multiple buffer and check byte-for-byte equality
  const odd = new Uint8Array(CHUNK_SIZE * 2 + 137);
  for (let i = 0; i < odd.length; i++) odd[i] = (i * 7) % 256;
  const rOdd = splitBufferIntoChunks(odd.buffer, CHUNK_SIZE);
  assert.equal(rOdd.totalChunks, 3);
  const combined = new Uint8Array(odd.length);
  let offset = 0;
  for (const ch of rOdd.chunks) {
    const view = new Uint8Array(ch);
    combined.set(view, offset);
    offset += view.length;
  }
  assert.deepEqual(combined, odd);
});

test('StageHost reassembles chunked binary transfers and replies with asset:ready', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = {}; // no PeerJS needed for protocol test
  let receivedAsset = null;
  const sent = [];

  try {
    const host = new StageHost('TEST99', {
      onAssetReceived: async (assetId, blob) => {
        receivedAsset = { assetId, text: await blob.text(), type: blob.type };
      },
    });
    const fakeConn = { send: (m) => sent.push(m), isOpen: () => true };

    const payload = new TextEncoder().encode('שלום לבמה - בדיקת העברה בחלקים!'.repeat(50));
    const { chunks, totalChunks, totalBytes } = splitBufferIntoChunks(payload.buffer, 64);

    await host._handleMessage(
      { type: 'asset:start', assetId: 'slide_1', mimeType: 'text/plain', totalChunks, totalBytes },
      fakeConn
    );
    for (let i = 0; i < chunks.length; i++) {
      await host._handleMessage({ type: 'asset:chunk', assetId: 'slide_1', index: i, data: chunks[i] }, fakeConn);
    }
    await host._handleMessage({ type: 'asset:end', assetId: 'slide_1' }, fakeConn);

    assert.ok(receivedAsset);
    assert.equal(receivedAsset.assetId, 'slide_1');
    assert.equal(receivedAsset.text, new TextDecoder().decode(payload));
    assert.deepEqual(sent, [{ type: 'asset:ready', assetId: 'slide_1' }]);
    host.destroy();
  } finally {
    globalThis.window = originalWindow;
  }
});
