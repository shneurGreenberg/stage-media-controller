/**
 * Ultra-lightweight, zero-dependency MQTT v3.1.1 over native browser WebSocket (WSS).
 * Designed specifically for reliable real-time Stage <-> Remote communication worldwide,
 * including Russia without VPN (uses non-Cloudflare global/CN/EU WSS brokers).
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodeRemainingLength(len) {
  const out = [];
  let x = len;
  do {
    let digit = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) digit |= 0x80;
    out.push(digit);
  } while (x > 0);
  return out;
}

export function decodeRemainingLength(bytes, offset) {
  let mult = 1;
  let value = 0;
  let idx = offset;
  let byte;
  do {
    if (idx >= bytes.length) return null;
    byte = bytes[idx++];
    value += (byte & 127) * mult;
    mult *= 128;
    if (mult > 128 * 128 * 128 * 128) throw new Error('Malformed MQTT remaining length');
  } while ((byte & 128) !== 0);
  return { length: value, nextOffset: idx };
}

function encodeString(str) {
  const utf8 = textEncoder.encode(str);
  const out = new Uint8Array(2 + utf8.length);
  out[0] = (utf8.length >> 8) & 0xff;
  out[1] = utf8.length & 0xff;
  out.set(utf8, 2);
  return out;
}

function concatBytes(...parts) {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function buildConnectPacket(clientId, keepAliveSec = 30) {
  const protoName = encodeString('MQTT');
  const flags = new Uint8Array([
    0x04, // Protocol Level 4 (MQTT 3.1.1)
    0x02, // Clean Session
    (keepAliveSec >> 8) & 0xff,
    keepAliveSec & 0xff,
  ]);
  const cid = encodeString(clientId);
  const body = concatBytes(protoName, flags, cid);
  const rem = new Uint8Array(encodeRemainingLength(body.length));
  return concatBytes(new Uint8Array([0x10]), rem, body);
}

export function buildSubscribePacket(packetId, topics) {
  const pid = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const topicParts = topics.map((t) => concatBytes(encodeString(t), new Uint8Array([0x00])));
  const body = concatBytes(pid, ...topicParts);
  const rem = new Uint8Array(encodeRemainingLength(body.length));
  return concatBytes(new Uint8Array([0x82]), rem, body);
}

export function buildPublishPacket(topic, payloadBytes) {
  const tBytes = encodeString(topic);
  const pBytes = payloadBytes instanceof Uint8Array ? payloadBytes : textEncoder.encode(String(payloadBytes));
  const body = concatBytes(tBytes, pBytes);
  const rem = new Uint8Array(encodeRemainingLength(body.length));
  return concatBytes(new Uint8Array([0x30]), rem, body);
}

export function buildPingReqPacket() {
  return new Uint8Array([0xc0, 0x00]);
}

export function parsePackets(buffer) {
  const packets = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const header = buffer[offset];
    const type = header >> 4;
    const rem = decodeRemainingLength(buffer, offset + 1);
    if (!rem) break;
    const packetEnd = rem.nextOffset + rem.length;
    if (packetEnd > buffer.length) break;

    const payload = buffer.subarray(rem.nextOffset, packetEnd);
    if (type === 2) {
      // CONNACK
      packets.push({ type: 'connack', returnCode: payload[1] ?? 0 });
    } else if (type === 3) {
      // PUBLISH
      const qos = (header >> 1) & 0x03;
      const tLen = (payload[0] << 8) | payload[1];
      const topic = textDecoder.decode(payload.subarray(2, 2 + tLen));
      const dataOffset = 2 + tLen + (qos > 0 ? 2 : 0);
      const data = payload.subarray(dataOffset);
      packets.push({ type: 'publish', topic, payload: data });
    } else if (type === 9) {
      packets.push({ type: 'suback' });
    } else if (type === 13) {
      packets.push({ type: 'pingresp' });
    }

    offset = packetEnd;
  }
  return { packets, remaining: offset > 0 ? buffer.subarray(offset) : buffer };
}

export class MiniMqttClient {
  constructor(url, { clientId, topics = [], onOpen, onMessage, onClose }) {
    this.url = url;
    this.clientId = clientId || `smc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    this.topics = topics;
    this.onOpen = onOpen;
    this.onMessage = onMessage;
    this.onClose = onClose;

    this.ws = null;
    this.connected = false;
    this.closed = false;
    this._rxBuf = new Uint8Array(0);
    this._pingTimer = null;
    this.lastRx = 0; // ms timestamp of the last packet received (zombie-socket detection)
    this._packetId = 1;
  }

  connect(timeoutMs = 7000) {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('Client closed'));
      let settled = false;
      const done = (ok, err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (ok) resolve(this);
        else reject(err || new Error('MQTT connect failed'));
      };

      const timer = setTimeout(() => {
        try { this.ws?.close(); } catch {}
        done(false, new Error('timeout'));
      }, timeoutMs);

      try {
        this.ws = new WebSocket(this.url, 'mqtt');
        this.ws.binaryType = 'arraybuffer';
      } catch (err) {
        return done(false, err);
      }

      this.ws.onopen = () => {
        try {
          // 120s keepAlive -> brokers keep the socket alive up to ~3 min while mobile OS throttles background tabs!
          this.ws.send(buildConnectPacket(this.clientId, 120));
        } catch (err) {
          done(false, err);
        }
      };

      this.ws.onmessage = (ev) => {
        const chunk = ev.data instanceof ArrayBuffer ? new Uint8Array(ev.data) : new Uint8Array(0);
        if (chunk.length === 0) return;
        this.lastRx = Date.now();
        const buf = this._rxBuf.length === 0 ? chunk : concatBytes(this._rxBuf, chunk);
        const { packets, remaining } = parsePackets(buf);
        this._rxBuf = remaining.length > 0 ? remaining.slice() : new Uint8Array(0);

        for (const pkt of packets) {
          if (pkt.type === 'connack') {
            if (pkt.returnCode !== 0) {
              done(false, new Error(`CONNACK error ${pkt.returnCode}`));
              this.close();
              return;
            }
            this.connected = true;
            this.lastRx = Date.now();
            this._pingTimer = setInterval(() => {
              if (!this.connected || this.ws?.readyState !== 1) return;
              // Zombie socket (NAT/proxy dropped it silently): no packet at all for 3 ping periods -> reset it.
              if (Date.now() - this.lastRx > 62000) {
                try { this.ws.close(); } catch {}
                return;
              }
              try { this.ws.send(buildPingReqPacket()); } catch {}
            }, 20000);
            if (this.topics.length) {
              this.ws.send(buildSubscribePacket(this._packetId++, this.topics));
            } else {
              this.onOpen?.();
              done(true);
            }
          } else if (pkt.type === 'suback') {
            this.onOpen?.();
            done(true);
          } else if (pkt.type === 'publish') {
            // Fast binary path: skip UTF-8 decoding for binary chunk frames (0x01) and encrypted frames (0x02)
            if (pkt.payload.length > 0 && (pkt.payload[0] === 0x01 || pkt.payload[0] === 0x02)) {
              this.onMessage?.(pkt.topic, null, pkt.payload);
            } else {
              try {
                const text = textDecoder.decode(pkt.payload);
                this.onMessage?.(pkt.topic, text, pkt.payload);
              } catch {
                // ignore malformed UTF-8
              }
            }
          }
        }
      };

      this.ws.onerror = () => {
        done(false, new Error('socket-error'));
      };

      this.ws.onclose = () => {
        const wasConnected = this.connected;
        this.connected = false;
        clearInterval(this._pingTimer);
        if (!settled) done(false, new Error('socket-closed'));
        if (wasConnected && !this.closed) this.onClose?.();
      };
    });
  }

  publish(topic, objOrString) {
    if (!this.connected || !this.ws || this.ws.readyState !== 1) return false;
    const str = typeof objOrString === 'string' ? objOrString : JSON.stringify(objOrString);
    try {
      this.ws.send(buildPublishPacket(topic, str));
      return true;
    } catch {
      return false;
    }
  }

  publishBinary(topic, bytes) {
    if (!this.connected || !this.ws || this.ws.readyState !== 1) return false;
    try {
      const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      this.ws.send(buildPublishPacket(topic, u8));
      return true;
    } catch {
      return false;
    }
  }

  get bufferedAmount() {
    return this.ws?.bufferedAmount || 0;
  }

  close() {
    this.closed = true;
    this.connected = false;
    clearInterval(this._pingTimer);
    try { this.ws?.close(); } catch {}
  }
}
