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
  packBinaryChunkFrame,
  unpackBinaryChunkFrame,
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
    assert.deepEqual(sent.filter((m) => m.type !== 'asset:state'), [{ type: 'asset:ready', assetId: 'wss_slide' }]);
    // asset:start is answered with the resumable-transfer state (everything missing at first)
    const startState = sent.find((m) => m.type === 'asset:state');
    assert.equal(startState.known, true);
    assert.equal(startState.received, 0);
    assert.deepEqual(startState.missing, [[0, totalChunks - 1]]);

    // Test asset:cancel cleans up aborted background transfer cleanly
    await host._handleMessage({ type: 'asset:start', assetId: 'bg_abort', mimeType: 'text/plain', totalChunks: 5, totalBytes: 500 }, fakeConn);
    assert.equal(host.incomingTransfers.has('bg_abort'), true);
    await host._handleMessage({ type: 'asset:cancel', assetId: 'bg_abort' }, fakeConn);
    assert.equal(host.incomingTransfers.has('bg_abort'), false);
    assert.ok(BG_WSS_CHUNK_SIZE < WSS_CHUNK_SIZE);

    // Test fast raw-binary MQTT chunk framing (zero Base64 bloat!)
    const binPayload = new TextEncoder().encode('שידור בינארי מהיר ללא Base64! '.repeat(30));
    const binSplit = splitBufferIntoChunks(binPayload.buffer, 128);
    await host._onMqttPayload(
      JSON.stringify({ type: 'asset:start', _cid: 'rem1', assetId: 'bin_slide', mimeType: 'text/plain', totalChunks: binSplit.totalChunks, totalBytes: binSplit.totalBytes }),
      null
    );
    for (let i = 0; i < binSplit.chunks.length; i++) {
      const frame = packBinaryChunkFrame({ type: 'asset:chunk', _cid: 'rem1', assetId: 'bin_slide', index: i }, binSplit.chunks[i]);
      const unpacked = unpackBinaryChunkFrame(frame);
      assert.equal(unpacked.assetId, 'bin_slide');
      assert.equal(unpacked.index, i);
      await host._onMqttPayload(null, frame);
    }
    await host._onMqttPayload(JSON.stringify({ type: 'asset:end', _cid: 'rem1', assetId: 'bin_slide' }), null);
    assert.equal(received.length, 2);
    assert.equal(received[1].assetId, 'bin_slide');
    assert.equal(received[1].text, new TextDecoder().decode(binPayload));

    // Test missing-chunk detection & recovery (protects against QoS-0 drops over MQTT)
    sent.length = 0;
    await host._handleMessage(
      { type: 'asset:start', assetId: 'drop_test', mimeType: 'text/plain', totalChunks: 3, totalBytes: 9 },
      fakeConn
    );
    await host._handleMessage({ type: 'asset:chunk', assetId: 'drop_test', index: 0, data: new TextEncoder().encode('AAA') }, fakeConn);
    await host._handleMessage({ type: 'asset:chunk', assetId: 'drop_test', index: 2, data: new TextEncoder().encode('CCC') }, fakeConn);
    await host._handleMessage({ type: 'asset:end', assetId: 'drop_test' }, fakeConn);
    assert.deepEqual(sent.filter((m) => m.type === 'asset:missing'), [{ type: 'asset:missing', assetId: 'drop_test', missing: [1] }]);
    const st = sent.filter((m) => m.type === 'asset:state').pop();
    assert.deepEqual(st.missing, [[1, 1]]);
    // an unknown transfer (e.g. stage reloaded) is reported as such, so the phone restarts it
    sent.length = 0;
    await host._handleMessage({ type: 'asset:probe', assetId: 'nope' }, fakeConn);
    assert.equal(sent[0].known, false);
    assert.equal(received.length, 2); // Not finalized yet!

    // Retransmit missing chunk 1 + end -> completes cleanly!
    sent.length = 0;
    await host._handleMessage({ type: 'asset:chunk', assetId: 'drop_test', index: 1, data: new TextEncoder().encode('BBB') }, fakeConn);
    await host._handleMessage({ type: 'asset:end', assetId: 'drop_test' }, fakeConn);
    assert.equal(received.length, 3);
    assert.equal(received[2].text, 'AAABBBCCC');
    assert.deepEqual(sent.filter((m) => m.type !== 'asset:state'), [{ type: 'asset:ready', assetId: 'drop_test' }]);

    host.destroy();
  } finally {
    globalThis.WebSocket = origWs;
  }
});

test('StageHost deduplicates repeated reconnects from the same persistent deviceId across brokers', async () => {
  const origWs = globalThis.WebSocket;
  globalThis.WebSocket = undefined;
  const counts = [];
  try {
    const host = new StageHost('DEDUP1', {
      onRemoteCountChange: (n) => counts.push(n),
    });
    const fakeBrokerA = { connected: true, publish: () => true };
    const fakeBrokerB = { connected: true, publish: () => true };

    // Same phone sends hello 7 times across different brokers -> MUST stay exactly 1 connected remote!
    for (let i = 0; i < 7; i++) {
      await host._onMqttText(
        JSON.stringify({ type: 'mqtt:hello', _cid: 'dev_phone_abc' }),
        i % 2 === 0 ? fakeBrokerA : fakeBrokerB,
        i % 2
      );
    }
    assert.equal(host.connections.size, 1);
    assert.deepEqual(counts, [1]);

    // Second distinct phone joins -> count becomes 2
    await host._onMqttText(JSON.stringify({ type: 'mqtt:hello', _cid: 'dev_phone_xyz' }), fakeBrokerA, 0);
    assert.equal(host.connections.size, 2);

    // First phone closes tab -> mqtt:bye removes it cleanly back to 1
    await host._onMqttText(JSON.stringify({ type: 'mqtt:bye', _cid: 'dev_phone_abc' }), fakeBrokerA, 0);
    assert.equal(host.connections.size, 1);

    host.destroy();
  } finally {
    globalThis.WebSocket = origWs;
  }
});
