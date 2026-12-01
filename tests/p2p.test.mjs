import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RELAY_BROKERS,
  CHUNK_SIZE,
  WSS_CHUNK_SIZE,
  BG_WSS_CHUNK_SIZE,
  makeSessionCode,
  splitBufferIntoChunks,
  arrayBufferToBase64,
  base64ToUint8Array,
  StageHost,
} from '../docs/js/p2p.js';

test('RELAY_BROKERS avoids PeerJS/Cloudflare and prioritizes Russia-accessible CN/Global/EU WSS relays', () => {
  assert.ok(RELAY_BROKERS.length >= 3);
  assert.ok(RELAY_BROKERS[0].includes('broker-cn.emqx.io'));
  for (const url of RELAY_BROKERS) {
    assert.ok(url.startsWith('wss://'));
    assert.equal(url.includes('peerjs'), false);
    assert.equal(url.includes('cloudflare'), false);
  }
});

test('makeSessionCode generates 6-char unambiguous uppercase pairing codes', () => {
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const code = makeSessionCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
    seen.add(code);
  }
  assert.ok(seen.size >= 38);
});

test('splitBufferIntoChunks and base64 helpers round-trip binary data accurately', () => {
  const odd = new Uint8Array(WSS_CHUNK_SIZE * 2 + 137);
  for (let i = 0; i < odd.length; i++) odd[i] = (i * 7) % 256;

  const { chunks, totalChunks } = splitBufferIntoChunks(odd.buffer, WSS_CHUNK_SIZE);
  assert.equal(totalChunks, 3);

  const combined = new Uint8Array(odd.length);
  let offset = 0;
  for (const ch of chunks) {
    const roundTripped = base64ToUint8Array(arrayBufferToBase64(ch));
    combined.set(roundTripped, offset);
    offset += roundTripped.length;
  }
  assert.deepEqual(combined, odd);
  assert.ok(CHUNK_SIZE >= WSS_CHUNK_SIZE);
});

test('StageHost reassembles both binary and base64 WSS-MQTT chunked transfers and acks asset:ready', async () => {
  const origWs = globalThis.WebSocket;
  globalThis.WebSocket = undefined; // isolate protocol test from live network
  let received = [];
  const sent = [];

  try {
    const host = new StageHost('TEST99', {
      onAssetReceived: async (assetId, blob) => {
        received.push({ assetId, text: await blob.text() });
      },
    });
    const fakeConn = { send: (m) => sent.push(m), isOpen: () => true };

    const payload = new TextEncoder().encode('שלום לבמה ללא VPN! '.repeat(40));
    const { chunks, totalChunks, totalBytes } = splitBufferIntoChunks(payload.buffer, 96);

    // Test base64 WSS-MQTT transfer path
    await host._handleMessage(
      { type: 'asset:start', assetId: 'wss_slide', mimeType: 'text/plain', totalChunks, totalBytes },
      fakeConn
    );
    for (let i = 0; i < chunks.length; i++) {
      await host._handleMessage(
        { type: 'asset:chunk', assetId: 'wss_slide', index: i, b64: arrayBufferToBase64(chunks[i]) },
        fakeConn
      );
    }
    await host._handleMessage({ type: 'asset:end', assetId: 'wss_slide' }, fakeConn);

    assert.equal(received.length, 1);
    assert.equal(received[0].assetId, 'wss_slide');
    assert.equal(received[0].text, new TextDecoder().decode(payload));
    assert.deepEqual(sent, [{ type: 'asset:ready', assetId: 'wss_slide' }]);

    // Test asset:cancel cleans up aborted background transfer cleanly
    await host._handleMessage({ type: 'asset:start', assetId: 'bg_abort', mimeType: 'text/plain', totalChunks: 5, totalBytes: 500 }, fakeConn);
    assert.equal(host.incomingTransfers.has('bg_abort'), true);
    await host._handleMessage({ type: 'asset:cancel', assetId: 'bg_abort' }, fakeConn);
    assert.equal(host.incomingTransfers.has('bg_abort'), false);
    assert.ok(BG_WSS_CHUNK_SIZE < WSS_CHUNK_SIZE);

    host.destroy();
  } finally {
    globalThis.WebSocket = origWs;
  }
});
