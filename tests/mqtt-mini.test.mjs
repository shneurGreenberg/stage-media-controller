import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeRemainingLength,
  decodeRemainingLength,
  buildConnectPacket,
  buildSubscribePacket,
  buildPublishPacket,
  buildPingReqPacket,
  parsePackets,
} from '../docs/js/mqtt-mini.js';

test('MQTT remaining length encodes and decodes 1-byte, 2-byte, and 3-byte values', () => {
  for (const n of [0, 1, 127, 128, 16383, 16384, 65535, 250000]) {
    const enc = new Uint8Array(encodeRemainingLength(n));
    const dec = decodeRemainingLength(enc, 0);
    assert.equal(dec.length, n);
    assert.equal(dec.nextOffset, enc.length);
  }
});

test('MQTT packet builders produce valid binary frames and parsePackets decodes fragmented Hebrew payloads', () => {
  const conn = buildConnectPacket('stage_ABC123', 25);
  assert.equal(conn[0], 0x10);

  const sub = buildSubscribePacket(7, ['smctrl/v2/ABC123/to-stage']);
  assert.equal(sub[0], 0x82);

  assert.deepEqual(Array.from(buildPingReqPacket()), [0xc0, 0x00]);

  // Build two PUBLISH packets concatenated and split across an arbitrary byte boundary
  const p1 = buildPublishPacket('smctrl/v2/ABC123/broadcast', JSON.stringify({ msg: 'שלום מרוסיה!' }));
  const p2 = buildPublishPacket('smctrl/v2/ABC123/broadcast', JSON.stringify({ n: 42 }));
  const connack = new Uint8Array([0x20, 0x02, 0x00, 0x00]);
  const suback = new Uint8Array([0x90, 0x03, 0x00, 0x01, 0x00]);

  const combined = new Uint8Array(connack.length + suback.length + p1.length + p2.length);
  let off = 0;
  for (const part of [connack, suback, p1, p2]) {
    combined.set(part, off);
    off += part.length;
  }

  // Feed first half, then second half (simulating fragmented WebSocket/TCP frames)
  const splitAt = connack.length + suback.length + 12;
  const first = parsePackets(combined.subarray(0, splitAt));
  assert.equal(first.packets.length, 2);
  assert.equal(first.packets[0].type, 'connack');
  assert.equal(first.packets[1].type, 'suback');
  assert.ok(first.remaining.length > 0);

  const merged = new Uint8Array(first.remaining.length + (combined.length - splitAt));
  merged.set(first.remaining, 0);
  merged.set(combined.subarray(splitAt), first.remaining.length);

  const second = parsePackets(merged);
  assert.equal(second.packets.length, 2);
  assert.equal(second.remaining.length, 0);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(second.packets[0].payload)), { msg: 'שלום מרוסיה!' });
  assert.deepEqual(JSON.parse(new TextDecoder().decode(second.packets[1].payload)), { n: 42 });
});
