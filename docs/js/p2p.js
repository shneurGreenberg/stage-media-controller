/**
 * Bulletproof Multi-Broker Real-Time Transport (VPN-proof, Russia-proof, Zero Split-Brain):
 *  Layer 1: Same-browser BroadcastChannel (0ms local tab sync)
 *  Layer 2: Simultaneous Multi-Broker MQTT-over-WSS (CN EMQX + Global EMQX + EU HiveMQ)
 *           - StageHost stays connected to ALL reachable brokers simultaneously, so even if
 *             Stage PC is on VPN (EU/US) and Phone is in Russia without VPN (CN), they ALWAYS meet!
 *           - RemoteClient races all brokers in parallel and locks onto the first end-to-end
 *             broker that receives `mqtt:welcome`, with auto-heal on phone wake/network change
 *             and manual forceReconnect() via Wi-Fi pill tap or pull-to-refresh.
 *           - Raw binary MQTT chunk framing + broker-safe packet sizing + missing-chunk recovery.
 *  Layer 3: Automatic Native WebRTC dual DataChannel upgrade (`stage` control + `stage-bulk` media)
 *           for zero head-of-line blocking and LAN-speed transfers when network permits.
 */
import { MiniMqttClient } from './mqtt-mini.js';
import {
  deriveSessionKeys,
  encryptPayload,
  decryptPayload,
  encodeJsonPlain,
  decodeJsonPlain,
  normalizeSecret,
  SeenIds,
  backoffDelay,
  commandNeedsAck,
  toRanges,
  fromRanges,
} from './secure-channel.js';

export const RELAY_BROKERS = [
  'wss://broker-cn.emqx.io:8084/mqtt', // China/Alibaba Cloud — works cleanly in Russia without VPN
  'wss://broker.emqx.io:8084/mqtt',    // Global EMQX
  'wss://broker.hivemq.com:8884/mqtt', // EU/Germany HiveMQ
];

export const CHUNK_SIZE = 64 * 1024;        // Raw binary chunk size over direct WebRTC DataChannel
export const WSS_CHUNK_SIZE = 22 * 1024;    // Broker-safe urgent RAW binary chunk size over WSS/MQTT
export const BG_WSS_CHUNK_SIZE = 16 * 1024; // Gentle idle/auto-upload background binary chunk size
const HIGH_WATER_MARK = 192 * 1024;
const BG_HIGH_WATER_MARK = 32 * 1024;
const URGENT_WSS_CHUNK_DELAY_MS = 14;       // Prevents public MQTT broker burst rate-limit kicks (~1.4 MB/s)
const BG_IDLE_CHUNK_DELAY_MS = 38;          // Smooth background upload without congesting live taps
const BG_USER_QUIET_MS = 2200;
const ASSET_ACK_TIMEOUT_MS = 45000;
const BINARY_FRAME_MAGIC = 0x01;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.sipnet.ru:3478' },
    { urls: 'stun:stun.voip.blackberry.com:3478' },
    { urls: 'stun:stun.nextcloud.com:443' },
    { urls: 'stun:stun.l.google.com:19302' },
    // TURN relay fallback (from commit e63dfe0): lets the WebRTC upgrade succeed behind CGNAT / symmetric NAT.
    // MQTT relay stays the always-on fallback, so a dead TURN server can never break the connection.
    {
      urls: [
        'turn:turn.evan-brass.net',
        'turn:turn.evan-brass.net?transport=tcp',
        'turns:turn.evan-brass.net:443?transport=tcp',
      ],
      username: 'guest',
      credential: 'password',
    },
    {
      urls: ['turn:freeturn.net:3478', 'turn:freeturn.net:3478?transport=tcp', 'turns:freeturn.net:5349'],
      username: 'free',
      credential: 'free',
    },
  ],
  iceCandidatePoolSize: 2,
};
export { RTC_CONFIG };

export function makeSessionCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 6; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function splitBufferIntoChunks(buffer, chunkSize = CHUNK_SIZE) {
  const totalBytes = buffer.byteLength;
  const totalChunks = Math.max(1, Math.ceil(totalBytes / chunkSize));
  const chunks = [];
  for (let i = 0; i < totalChunks; i++) {
    const start = i * chunkSize;
    chunks.push(buffer.slice(start, Math.min(start + chunkSize, totalBytes)));
  }
  return { chunks, totalChunks, totalBytes };
}

export function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function base64ToUint8Array(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Compact binary chunk frame for BOTH WebRTC DataChannel & raw binary MQTT PUBLISH:
 * [1-byte magic 0x01][4-byte uint32 BE header length][UTF-8 JSON header][raw chunk bytes]
 */
export function packBinaryChunkFrame(headerObj, chunkBuf) {
  const hBytes = textEncoder.encode(JSON.stringify(headerObj));
  const payload = chunkBuf instanceof Uint8Array ? chunkBuf : new Uint8Array(chunkBuf);
  const frame = new Uint8Array(5 + hBytes.length + payload.byteLength);
  frame[0] = BINARY_FRAME_MAGIC;
  new DataView(frame.buffer).setUint32(1, hBytes.length);
  frame.set(hBytes, 5);
  frame.set(payload, 5 + hBytes.length);
  return frame;
}

export function unpackBinaryChunkFrame(raw) {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (bytes.byteLength < 5 || bytes[0] !== BINARY_FRAME_MAGIC) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hLen = view.getUint32(1);
  if (5 + hLen > bytes.byteLength) return null;
  const header = JSON.parse(textDecoder.decode(bytes.subarray(5, 5 + hLen)));
  const data = bytes.slice(5 + hLen);
  return { ...header, data };
}

function topicRoot(sessionId) {
  return `smctrl/v2/${sessionId}`;
}

const DEVICE_ID_STORAGE_KEY = 'smc_remote_device_id';
const LAST_BROKER_KEY = 'smc_last_broker';
const CMD_TTL_MS = 12000;             // queued/retried important commands expire after this
const TRANSFER_IDLE_TIMEOUT_MS = 70000; // fail a file transfer only if NOTHING progresses for this long
const TRANSFER_KEEP_MS = 5 * 60 * 1000; // stage keeps partial uploads this long so a reconnect can resume
/** Opt-in connection log: run localStorage.setItem('smc_debug','1') in the page console, then reload. */
const dbg = (...a) => {
  try {
    if (localStorage.getItem('smc_debug') === '1') console.debug('[smc]', ...a);
  } catch {}
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * MQTT client whose payloads are AES-GCM encrypted (see secure-channel.js). Same API as MiniMqttClient:
 * publish(topic, obj) / publishBinary(topic, bytes) encrypt in order; incoming frames are decrypted
 * (undecryptable frames from strangers are silently dropped) before reaching onMessage(topic, text|null, bytes).
 */
export class SecureMqttClient extends MiniMqttClient {
  constructor(url, opts, sec) {
    const userOnMessage = opts.onMessage;
    super(url, { ...opts, onMessage: null });
    this._sec = sec;
    this._userOnMessage = userOnMessage;
    this._tx = Promise.resolve();
    this._rx = Promise.resolve();
    this.onMessage = (topic, _text, raw) => {
      this._rx = this._rx
        .then(async () => {
          const plain = await decryptPayload(this._sec.key, raw);
          if (!plain || plain.length === 0) return;
          if (plain[0] === BINARY_FRAME_MAGIC) this._userOnMessage?.(topic, null, plain);
          else this._userOnMessage?.(topic, decodeJsonPlain(plain), plain);
        })
        .catch(() => {});
    };
  }

  _enqueue(topic, plain) {
    if (!this.connected || !this.ws || this.ws.readyState !== 1) return false;
    this._tx = this._tx
      .then(async () => {
        if (!this.connected) return;
        const wire = await encryptPayload(this._sec.key, plain);
        super.publishBinary(topic, wire);
      })
      .catch(() => {});
    return true;
  }

  publish(topic, objOrString) {
    return this._enqueue(topic, encodeJsonPlain(objOrString));
  }

  publishBinary(topic, bytes) {
    return this._enqueue(topic, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  }
}

/**
 * Stable per-device logical identity persisted in localStorage.
 * Ensures switching apps, reloading, or reconnecting on another broker NEVER creates
 * ghost duplicate remotes on Stage ("7 remotes connected" bug!).
 */
export function getPersistentDeviceId() {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (existing && /^[a-z0-9_-]{6,32}$/i.test(existing)) return existing;
      const fresh = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, fresh);
      return fresh;
    }
  } catch {
    // private browsing fallback
  }
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Stage Display Host:
 * Connects to ALL reachable WSS-MQTT brokers simultaneously (zero VPN/region split-brain!)
 * + local BroadcastChannel + automatic WebRTC DataChannel acceleration.
 */
export class StageHost {
  constructor(sessionId, { secret = '', getHeartbeat = null, onRemoteCountChange, onCommand, onAssetReceived, onStatusChange }) {
    this.sessionId = sessionId.toUpperCase();
    this.secret = normalizeSecret(secret);
    this.getHeartbeat = getHeartbeat;
    this._sec = null;
    this._seen = new SeenIds();
    this._brokerAttempts = new Map(); // brokerIndex -> consecutive failures (drives exponential backoff)
    this._hbTimer = null;
    this._sweepTimer = null;
    this.onRemoteCountChange = onRemoteCountChange;
    this.onCommand = onCommand;
    this.onAssetReceived = onAssetReceived;
    this.onStatusChange = onStatusChange;

    this.connections = new Map(); // id -> { send(msg), isOpen(), dc?, dcBulk?, pc?, mqttClient?, brokerIndex? }
    this.incomingTransfers = new Map();
    this.bc = null;
    this.mqttClients = new Map(); // brokerIndex -> MiniMqttClient
    this.mqtt = null;             // primary connected broker reference (for legacy callers)
    this.brokerIndex = 0;
    this._readyNotified = false;
    this.destroyed = false;
    this._retryTimers = new Map();
    this._pruneTimer = null;

    this._onOnline = () => this._ensureAllBrokers(true);
    this._onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        this._ensureAllBrokers(true);
      }
    };
    // Tab closing/reloading: tell phones right away so their indicator is accurate instead of waiting for a timeout.
    this._onPageHide = (ev) => {
      if (!ev?.persisted) this.broadcast({ type: 'stage:offline' });
    };

    this._initBroadcastChannel();
    if (typeof WebSocket !== 'undefined') {
      this._secReady = deriveSessionKeys(this.sessionId, this.secret)
        .then((sec) => {
          if (this.destroyed) return;
          this._sec = sec;
          this._connectAllBrokers();
        })
        .catch(() => this.onStatusChange?.('error', { reason: 'crypto' }));
      if (typeof window !== 'undefined') {
        window.addEventListener('online', this._onOnline);
        window.addEventListener('pagehide', this._onPageHide);
      }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this._onVisible);
    }
    this._hbTimer = setInterval(() => this._sendHeartbeat(), 6000);
    this._sweepTimer = setInterval(() => this._sweepTransfers(), 30000);
  }

  _root() {
    return `smctrl/v3/${this.sessionId}/${this._sec?.tag || 'x'}`;
  }

  /** Liveness + revision beacon: phones detect a silent stage within seconds and resync if they missed an update. */
  _sendHeartbeat() {
    if (this.destroyed || this.connections.size === 0) return;
    let extra = {};
    try { extra = this.getHeartbeat?.() || {}; } catch {}
    this.broadcast({ type: 'stage:hb', ...extra, t: Date.now() });
  }

  _sweepTransfers() {
    const now = Date.now();
    for (const [id, t] of this.incomingTransfers.entries()) {
      if (now - (t.lastAt || 0) > TRANSFER_KEEP_MS) this.incomingTransfers.delete(id); // frees partial chunks
    }
  }

  /** Health snapshot for diagnostics/UI: which brokers are currently connected. */
  getBrokerStatus() {
    return RELAY_BROKERS.map((url, idx) => ({
      url,
      connected: Boolean(this.mqttClients.get(idx)?.connected),
      failures: this._brokerAttempts.get(idx) || 0,
    }));
  }

  _initBroadcastChannel() {
    if (typeof BroadcastChannel === 'undefined') return;
    this.bc = new BroadcastChannel(`smctrl-bc-${this.sessionId}`);
    this.bc.onmessage = (ev) => {
      const data = ev.data;
      if (!data || !data._fromRemote) return;
      const clientId = `bc:${data._clientId}`;

      if (data.type === 'bc:hello') {
        const key = String(data._clientId);
        if (!this.connections.has(key)) {
          this.connections.set(key, {
            transport: 'bc',
            remoteId: key,
            send: (payload) => this.bc.postMessage({ ...payload, _fromStage: true, _toClientId: data._clientId }),
            isOpen: () => true,
            lastSeen: Date.now(),
          });
          this.onRemoteCountChange?.(this.connections.size);
        } else {
          const existing = this.connections.get(key);
          existing.transport = 'bc';
          existing.send = (payload) => this.bc.postMessage({ ...payload, _fromStage: true, _toClientId: data._clientId });
          existing.lastSeen = Date.now();
        }
        this.bc.postMessage({ type: 'bc:welcome', _fromStage: true, _toClientId: data._clientId });
        this.onCommand?.({ type: 'remote:joined' }, this.connections.get(key));
        return;
      }

      if (data.type === 'bc:bye') {
        const key = String(data._clientId);
        if (this.connections.delete(key)) {
          this.onRemoteCountChange?.(this.connections.size);
        }
        return;
      }

      const conn = this.connections.get(String(data._clientId));
      if (conn) {
        conn.lastSeen = Date.now();
        this._handleMessage(data, conn);
      }
    };
  }

  _connectAllBrokers() {
    for (let idx = 0; idx < RELAY_BROKERS.length; idx++) {
      this._connectSingleBroker(idx);
    }

    // Prune truly gone MQTT remotes cleanly every 10s (> 45s without heartbeat/activity)
    clearInterval(this._pruneTimer);
    this._pruneTimer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [id, conn] of this.connections.entries()) {
        if (conn.transport === 'mqtt' && now - (conn.lastSeen || 0) > 45000) {
          try { conn.pc?.close(); } catch {}
          this.connections.delete(id);
          changed = true;
        }
      }
      if (changed) this.onRemoteCountChange?.(this.connections.size);
    }, 10000);
  }

  _ensureAllBrokers(resetBackoff = false) {
    if (this.destroyed || !this._sec) return;
    for (let idx = 0; idx < RELAY_BROKERS.length; idx++) {
      const existing = this.mqttClients.get(idx);
      if (!existing || !existing.connected) {
        if (resetBackoff) this._brokerAttempts.set(idx, 0); // network came back / tab visible: retry now
        this._connectSingleBroker(idx);
      }
    }
  }

  async _connectSingleBroker(idx) {
    if (this.destroyed) return;
    clearTimeout(this._retryTimers.get(idx));
    const prev = this.mqttClients.get(idx);
    if (prev) {
      if (prev.connected) return;
      try { prev.close(); } catch {}
      this.mqttClients.delete(idx);
    }

    const toStageTopic = `${this._root()}/to-stage`;
    const cid = `stg_${this.sessionId}_${idx}_${Math.random().toString(36).slice(2, 6)}`;

    const client = new SecureMqttClient(RELAY_BROKERS[idx], {
      clientId: cid,
      topics: [toStageTopic],
      onMessage: (_topic, text, raw) => this._onMqttPayload(text, raw, client, idx),
      onClose: () => {
        if (this.destroyed) return;
        if (this.mqttClients.get(idx) === client) {
          this.mqttClients.delete(idx);
        }
        if (this.mqtt === client) {
          const fallback = Array.from(this.mqttClients.entries()).find(([, c]) => c.connected);
          this.mqtt = fallback ? fallback[1] : null;
          if (fallback) this.brokerIndex = fallback[0];
        }
        if (this.mqttClients.size === 0) {
          this.onStatusChange?.('reconnecting');
        }
        // Dropped broker: retry quickly once (sockets get reset by NAT/proxies), then back off exponentially.
        const attempt = this._brokerAttempts.get(idx) || 0;
        this._brokerAttempts.set(idx, attempt + 1);
        clearTimeout(this._retryTimers.get(idx));
        this._retryTimers.set(idx, setTimeout(() => this._connectSingleBroker(idx), attempt === 0 ? 800 : backoffDelay(attempt - 1)));
      },
    }, this._sec);

    try {
      await client.connect(6000);
      if (this.destroyed) {
        client.close();
        return;
      }
      this.mqttClients.set(idx, client);
      this._brokerAttempts.set(idx, 0);
      if (!this.mqtt || !this.mqtt.connected) {
        this.mqtt = client;
        this.brokerIndex = idx;
      }
      if (!this._readyNotified) {
        this._readyNotified = true;
        this.onStatusChange?.('ready', { brokerIndex: idx });
      } else if (this.mqttClients.size === 1) {
        this.onStatusChange?.('ready', { brokerIndex: idx });
      }
    } catch {
      try { client.close(); } catch {}
      if (this.destroyed) return;
      if (this.mqttClients.size === 0) {
        this.onStatusChange?.('reconnecting');
      }
      const attempt = this._brokerAttempts.get(idx) || 0;
      this._brokerAttempts.set(idx, attempt + 1);
      clearTimeout(this._retryTimers.get(idx));
      this._retryTimers.set(idx, setTimeout(() => this._connectSingleBroker(idx), backoffDelay(attempt)));
    }
  }

  _getLiveMqttForConn(conn) {
    if (conn.mqttClient?.connected) return conn.mqttClient;
    if (this.mqtt?.connected) return this.mqtt;
    for (const c of this.mqttClients.values()) {
      if (c.connected) return c;
    }
    return null;
  }

  _ensureMqttRemote(remoteId, mqttClient = null, brokerIdx = this.brokerIndex) {
    const key = String(remoteId);
    let conn = this.connections.get(key);
    if (!conn) {
      const replyTopic = `${this._root()}/to-remote/${remoteId}`;
      conn = {
        transport: 'mqtt',
        remoteId: key,
        dc: null,
        dcBulk: null,
        pc: null,
        mqttClient: mqttClient || this.mqtt,
        brokerIndex: brokerIdx,
        lastSeen: Date.now(),
        send: (payload) => {
          if (conn.dc && conn.dc.readyState === 'open') {
            try {
              conn.dc.send(JSON.stringify(payload));
              return;
            } catch {
              // fallback to MQTT
            }
          }
          const mq = this._getLiveMqttForConn(conn);
          mq?.publish(replyTopic, payload);
        },
        isOpen: () => Boolean(this._getLiveMqttForConn(conn) || conn.dc?.readyState === 'open'),
      };
      this.connections.set(key, conn);
      this.onRemoteCountChange?.(this.connections.size);
    } else {
      conn.transport = 'mqtt';
      if (mqttClient && mqttClient.connected) {
        conn.mqttClient = mqttClient;
        conn.brokerIndex = brokerIdx;
      }
    }
    conn.lastSeen = Date.now();
    return conn;
  }

  async _onMqttPayload(text, raw, mqttClient = null, brokerIdx = this.brokerIndex) {
    if (text === null && raw instanceof Uint8Array && raw[0] === BINARY_FRAME_MAGIC) {
      let msg;
      try {
        msg = unpackBinaryChunkFrame(raw);
      } catch {
        return;
      }
      if (!msg || !msg._cid) return;
      const conn = this._ensureMqttRemote(String(msg._cid), mqttClient, brokerIdx);
      await this._handleMessage(msg, conn);
      return;
    }
    if (typeof text === 'string') {
      await this._onMqttText(text, mqttClient, brokerIdx);
    }
  }

  async _onMqttText(text, mqttClient = null, brokerIdx = this.brokerIndex) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || !msg._cid) return;
    const remoteId = String(msg._cid);

    if (msg.type === 'mqtt:bye') {
      const existing = this.connections.get(remoteId);
      if (existing) {
        try { existing.pc?.close(); } catch {}
        this.connections.delete(remoteId);
        this.onRemoteCountChange?.(this.connections.size);
      }
      return;
    }

    const conn = this._ensureMqttRemote(remoteId, mqttClient, brokerIdx);

    if (msg.type === 'mqtt:hello') {
      // A fresh hello means the phone restarted its connection cycle and dropped its WebRTC link; our side of that
      // link can look "open" for ~30s (SCTP timeout) and would swallow the reply. Drop it and answer over MQTT.
      if (conn.dc || conn.dcBulk || conn.pc) {
        for (const ch of [conn.dc, conn.dcBulk]) { try { ch?.close(); } catch {} }
        try { conn.pc?.close(); } catch {}
        conn.dc = null; conn.dcBulk = null; conn.pc = null;
      }
      conn.send({ type: 'mqtt:welcome', sessionId: this.sessionId, brokerIndex: brokerIdx });
      // The same hello arrives once per broker the phone is racing on: sync the app state only once per round.
      if (!msg._mid || !this._seen.check(msg._mid)) {
        this.onCommand?.({ type: 'remote:joined' }, conn);
      }
      return;
    }

    if (msg.type === 'mqtt:ping') {
      conn.send({ type: 'mqtt:pong', ts: msg.ts || Date.now() });
      return;
    }

    // Native WebRTC DataChannel upgrade signaling
    if (msg.type === 'rtc:offer' && typeof RTCPeerConnection !== 'undefined') {
      this._handleRtcOffer(conn, msg.sdp);
      return;
    }
    if (msg.type === 'rtc:ice' && conn.pc && msg.candidate) {
      try { await conn.pc.addIceCandidate(msg.candidate); } catch {}
      return;
    }

    await this._handleMessage(msg, conn);
  }

  async _handleRtcOffer(conn, sdp) {
    try {
      if (conn.pc) {
        try { conn.pc.close(); } catch {}
      }
      const pc = new RTCPeerConnection(RTC_CONFIG);
      conn.pc = pc;
      const replyTopic = `${this._root()}/to-remote/${conn.remoteId}`;

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          this._getLiveMqttForConn(conn)?.publish(replyTopic, { type: 'rtc:ice', candidate: ev.candidate });
        }
      };

      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        dc.binaryType = 'arraybuffer';
        if (dc.label === 'stage-bulk') {
          conn.dcBulk = dc;
          dc.onmessage = (mEv) => this._handleRtcData(mEv.data, conn);
          dc.onclose = () => { if (conn.dcBulk === dc) conn.dcBulk = null; };
        } else {
          conn.dc = dc;
          dc.onmessage = (mEv) => this._handleRtcData(mEv.data, conn);
          dc.onclose = () => { if (conn.dc === dc) conn.dc = null; };
        }
      };

      await pc.setRemoteDescription(sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this._getLiveMqttForConn(conn)?.publish(replyTopic, { type: 'rtc:answer', sdp: pc.localDescription });
    } catch {
      // Silent fallback: MQTT WSS relay remains 100% active
    }
  }

  async _handleRtcData(raw, conn) {
    conn.lastSeen = Date.now();
    if (typeof raw === 'string') {
      try {
        await this._handleMessage(JSON.parse(raw), conn);
      } catch {
        // ignore
      }
      return;
    }
    if (raw instanceof ArrayBuffer) {
      const bytes = new Uint8Array(raw);
      if (bytes.byteLength >= 5 && bytes[0] === BINARY_FRAME_MAGIC) {
        const unpacked = unpackBinaryChunkFrame(bytes);
        if (unpacked) await this._handleMessage(unpacked, conn);
        return;
      }
      const view = new DataView(raw);
      if (raw.byteLength < 4) return;
      const hLen = view.getUint32(0);
      if (4 + hLen > raw.byteLength) return;
      const header = JSON.parse(textDecoder.decode(new Uint8Array(raw, 4, hLen)));
      const chunkBytes = raw.slice(4 + hLen);
      await this._handleMessage({ ...header, data: chunkBytes }, conn);
    }
  }

  async _handleMessage(msg, conn) {
    if (!msg || typeof msg !== 'object') return;

    // At-least-once delivery from the phone + dedupe here = every command takes effect exactly once,
    // even when retried or delivered through several brokers/transports.
    if (msg._mid) {
      conn.send({ type: 'cmd:ack', mid: msg._mid });
      if (this._seen.check(msg._mid)) return;
    }

    const replyState = (assetId, transfer) => {
      if (!transfer) {
        conn.send({ type: 'asset:state', assetId, known: false });
        return;
      }
      const missing = [];
      for (let i = 0; i < transfer.totalChunks; i++) if (!transfer.chunks[i]) missing.push(i);
      conn.send({
        type: 'asset:state',
        assetId,
        known: true,
        total: transfer.totalChunks,
        received: transfer.received,
        missing: toRanges(missing).slice(0, 400),
      });
    };

    if (msg.type === 'asset:start') {
      const totalChunks = Math.max(0, Number(msg.totalChunks) || 0);
      const totalBytes = Number(msg.totalBytes) || 0;
      const existing = this.incomingTransfers.get(msg.assetId);
      // Same asset + same shape = the phone is RESUMING after a reconnect: keep the chunks we already have.
      if (existing && existing.totalChunks === totalChunks && existing.totalBytes === totalBytes) {
        existing.lastAt = Date.now();
      } else {
        this.incomingTransfers.set(msg.assetId, {
          mimeType: msg.mimeType || 'application/octet-stream',
          totalChunks,
          totalBytes,
          chunks: new Array(totalChunks),
          received: 0,
          retries: 0,
          lastAt: Date.now(),
        });
      }
      replyState(msg.assetId, this.incomingTransfers.get(msg.assetId));
      return;
    }

    if (msg.type === 'asset:probe') {
      const t = this.incomingTransfers.get(msg.assetId);
      if (t) t.lastAt = Date.now();
      replyState(msg.assetId, t);
      return;
    }

    if (msg.type === 'asset:chunk') {
      const transfer = this.incomingTransfers.get(msg.assetId);
      if (!transfer) return;
      const idx = Number(msg.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= transfer.totalChunks) return;
      if (!transfer.chunks[idx]) transfer.received += 1;
      transfer.chunks[idx] = msg.b64 ? base64ToUint8Array(msg.b64) : msg.data;
      transfer.lastAt = Date.now();
      return;
    }

    if (msg.type === 'asset:cancel') {
      this.incomingTransfers.delete(msg.assetId);
      return;
    }

    if (msg.type === 'asset:end') {
      const transfer = this.incomingTransfers.get(msg.assetId);
      if (!transfer) {
        replyState(msg.assetId, null); // start was lost or stage reloaded: phone restarts the handshake
        return;
      }
      transfer.lastAt = Date.now();
      const missing = [];
      for (let i = 0; i < transfer.totalChunks; i++) {
        if (!transfer.chunks[i]) missing.push(i);
      }
      if (missing.length > 0) {
        replyState(msg.assetId, transfer);
        conn.send({ type: 'asset:missing', assetId: msg.assetId, missing: missing.slice(0, 48) }); // legacy phones
        return;
      }
      this.incomingTransfers.delete(msg.assetId);
      const blob = new Blob(transfer.chunks, { type: transfer.mimeType });
      await this.onAssetReceived?.(msg.assetId, blob);
      conn.send({ type: 'asset:ready', assetId: msg.assetId });
      return;
    }

    if (msg.type === 'asset:blob') {
      await this.onAssetReceived?.(msg.assetId, msg.blob);
      conn.send({ type: 'asset:ready', assetId: msg.assetId });
      return;
    }

    this.onCommand?.(msg, conn);
  }

  broadcast(payload) {
    // Send over local BroadcastChannel, active WebRTC DataChannels, and each distinct MQTT broker with active remotes
    const sentBrokers = new Set();
    const bcastTopic = `${this._root()}/broadcast`;
    for (const conn of this.connections.values()) {
      try {
        if (conn.transport === 'bc') {
          conn.send(payload);
        } else if (conn.dc && conn.dc.readyState === 'open') {
          conn.dc.send(JSON.stringify(payload));
        } else if (conn.transport === 'mqtt') {
          const mq = this._getLiveMqttForConn(conn);
          if (mq?.connected && !sentBrokers.has(mq)) {
            mq.publish(bcastTopic, payload);
            sentBrokers.add(mq);
          }
        }
      } catch {
        // ignore closed channel
      }
    }
  }

  destroy() {
    this.destroyed = true;
    for (const t of this._retryTimers.values()) clearTimeout(t);
    this._retryTimers.clear();
    clearInterval(this._pruneTimer);
    clearInterval(this._hbTimer);
    clearInterval(this._sweepTimer);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this._onPageHide);
    if (typeof window !== 'undefined') window.removeEventListener('online', this._onOnline);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this._onVisible);
    try { this.bc?.close(); } catch {}
    for (const c of this.mqttClients.values()) {
      try { c.close(); } catch {}
    }
    this.mqttClients.clear();
    this.mqtt = null;
    for (const conn of this.connections.values()) {
      try { conn.pc?.close(); } catch {}
    }
    this.connections.clear();
    this.incomingTransfers.clear();
  }
}

/**
 * Mobile Remote Client:
 * - Instant local BroadcastChannel probe + parallel multi-broker WSS-MQTT handshake
 *   (locks onto the first broker that receives `mqtt:welcome` -> works WITH or WITHOUT VPN!)
 * - Automatic wake/network-switch health check + manual `forceReconnect()`
 * - Dual WebRTC DataChannel acceleration + raw binary MQTT chunks with missing-chunk recovery
 */
export class RemoteClient {
  constructor(sessionId, { brokerIndex = 0, secret = '', onStatusChange, onMessage }) {
    this.sessionId = sessionId.toUpperCase();
    this.secret = normalizeSecret(secret);
    this._sec = null;
    this._secReady = this.secret
      ? deriveSessionKeys(this.sessionId, this.secret).then((sec) => { this._sec = sec; return sec; })
      : Promise.resolve(null);
    this._pending = new Map();       // mid -> { payload, tries, first, nextAt } important commands awaiting an ack
    this._cmdSeq = 0;
    this._ackTimer = null;
    this._brokerHealth = new Map();  // idx -> { fails, lastFailAt }
    this._reconnectAttempt = 0;
    this._probeStartTimers = [];
    this._stateWaiters = new Map();  // assetId -> fn(asset:state)
    this.preferredBroker = Number.isInteger(Number(brokerIndex)) ? Number(brokerIndex) : 0;
    this.onStatusChange = onStatusChange;
    this.onMessage = onMessage;

    // Persistent per-device logical identity -> Stage NEVER counts this phone twice (or 7 times!)
    this.clientId = getPersistentDeviceId();
    this.transport = null; // 'bc' | 'mqtt'
    this.bc = null;
    this.mqtt = null;
    this.brokerIndex = this.preferredBroker;
    this._probeClients = new Map(); // brokerIdx -> MiniMqttClient while racing for welcome
    this.pc = null;
    this.dc = null;
    this.dcBulk = null;
    this.connected = false;
    this.stageResponded = false;
    this.destroyed = false;
    this.pendingAssetResolvers = new Map();
    this.pendingMissingHandlers = new Map();
    this.inflightTransfers = new Map();
    this._activeBgTransfer = null;
    this._urgentActiveCount = 0;
    this._userQuietUntil = 0;
    this._lastStageActivity = Date.now();
    this._hiddenAt = 0;
    this._resumedAt = Date.now();
    this._probeTimer = null;
    this._helloTimer = null;
    this._pingTimer = null;
    this._pongWatchTimer = null;
    this._reconnectTimer = null;
    this._silentWarnTimer = null;
    this._connectGen = 0;

    this._sendBye = () => {
      if (this.transport === 'bc' && this.bc) {
        this.bc.postMessage({ type: 'bc:bye', _fromRemote: true, _clientId: this.clientId });
      } else if (this.mqtt?.connected) {
        this.mqtt.publish(`${this._root()}/to-stage`, { type: 'mqtt:bye', _cid: this.clientId });
      }
    };
    this._onBeforeUnload = () => this._sendBye();
    this._onPageHide = (ev) => {
      // Only send bye on genuine tab close; mobile app-switch uses persisted/visibilitychange!
      if (!ev?.persisted) this._sendBye();
    };
    this._onPageShow = (ev) => {
      if (ev?.persisted) this._handleReturnFromBackground();
    };
    this._onVisible = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'hidden') {
        this._hiddenAt = Date.now();
      } else if (document.visibilityState === 'visible') {
        this._handleReturnFromBackground();
      }
    };
    this._onOnline = () => this._handleReturnFromBackground();

    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', this._onBeforeUnload);
      window.addEventListener('pagehide', this._onPageHide);
      window.addEventListener('pageshow', this._onPageShow);
      window.addEventListener('online', this._onOnline);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisible);
    }

    this._ackTimer = setInterval(() => this._pumpPending(), 700);
    this._connect({ silent: false });
  }

  _root() {
    return `smctrl/v3/${this.sessionId}/${this._sec?.tag || 'x'}`;
  }

  _closeAllProbes(exceptClient = null) {
    this._probeStartTimers.forEach(clearTimeout);
    this._probeStartTimers = [];
    for (const [idx, c] of this._probeClients.entries()) {
      if (c !== exceptClient) {
        try { c.close(); } catch {}
        this._probeClients.delete(idx);
      }
    }
  }

  _clearTimers() {
    clearTimeout(this._probeTimer);
    clearInterval(this._helloTimer);
    clearInterval(this._pingTimer);
    clearTimeout(this._pongWatchTimer);
    clearTimeout(this._reconnectTimer);
    clearTimeout(this._silentWarnTimer);
  }

  /**
   * Reconnect cleanly while keeping the SAME persistent deviceId.
   * When `silent: true` (returning from another app), keeps UI calm unless reconnect takes >2.4s.
   */
  forceReconnect({ silent = false } = {}) {
    if (this.destroyed) return;
    this._reconnectAttempt = 0;
    this._connectGen += 1;
    this._clearTimers();
    // NOTE: in-flight uploads are NOT aborted here: sendAsset waits for the new link and resumes from the stage's chunk list.
    this.connected = false;
    this.stageResponded = false;
    this.transport = null;
    this._closeRtc();
    this._closeAllProbes();
    try { this.mqtt?.close(); } catch {}
    this.mqtt = null;
    try { this.bc?.close(); } catch {}
    this.bc = null;

    this._connect({ silent });
  }

  /** Seamless recovery when returning from another app or waking phone from sleep. */
  _handleReturnFromBackground() {
    if (this.destroyed) return;
    const now = Date.now();
    const hiddenMs = this._hiddenAt > 0 ? now - this._hiddenAt : 0;
    this._hiddenAt = 0;
    this._resumedAt = now;

    if (this.transport === 'bc' && this.connected && this.bc) {
      this.bc.postMessage({ type: 'bc:hello', _fromRemote: true, _clientId: this.clientId });
      return;
    }

    if (!this.connected || !this.mqtt?.connected) {
      this.forceReconnect({ silent: true });
      return;
    }

    // Socket still appears open (120s keepAlive keeps it alive through short/medium app switches!):
    // Send a quick ping (and silent state refresh if away > 12s) — only silently reconnect if no reply!
    clearTimeout(this._pongWatchTimer);
    const probeAt = now;
    const toStage = `${this._root()}/to-stage`;
    this.mqtt.publish(toStage, { type: 'mqtt:ping', _cid: this.clientId, ts: probeAt });
    if (hiddenMs > 12000) {
      // Refresh authoritative state from Stage silently while keeping the exact same connection
      this.mqtt.publish(toStage, { type: 'mqtt:hello', _cid: this.clientId });
    }
    this._pongWatchTimer = setTimeout(() => {
      if (this.destroyed || this.transport === 'bc') return;
      if (this._lastStageActivity < probeAt) {
        this.forceReconnect({ silent: true });
      }
    }, 1800);
  }

  _connect({ silent = false } = {}) {
    const gen = this._connectGen;
    if (!silent) {
      this.onStatusChange?.('connecting');
    } else {
      clearTimeout(this._silentWarnTimer);
      this._silentWarnTimer = setTimeout(() => {
        if (!this.destroyed && gen === this._connectGen && !this.connected) {
          this.onStatusChange?.('connecting');
        }
      }, 2400);
    }

    // 1. Instant local BroadcastChannel probe (same browser tabs)
    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(`smctrl-bc-${this.sessionId}`);
      this.bc.onmessage = (ev) => {
        if (gen !== this._connectGen || this.destroyed) return;
        const data = ev.data;
        if (!data || !data._fromStage) return;
        if (data._toClientId && data._toClientId !== this.clientId) return;

        if (data.type === 'bc:welcome') {
          if (!this.connected) {
            this.transport = 'bc';
            this.connected = true;
            this.stageResponded = true;
            this._lastStageActivity = Date.now();
            this._clearTimers();
            this._closeAllProbes();
            try { this.mqtt?.close(); } catch {}
            this.mqtt = null;
            this.onStatusChange?.('connected', { transport: 'local' });
          }
          return;
        }
        if (this.transport === 'bc') {
          this._lastStageActivity = Date.now();
          this._handleIncoming(data);
        }
      };

      this.bc.postMessage({ type: 'bc:hello', _fromRemote: true, _clientId: this.clientId });
    }

    // 2. Parallel multi-broker WSS-MQTT handshake after brief 65ms local probe window
    this._probeTimer = setTimeout(() => {
      if (this.destroyed || gen !== this._connectGen || this.transport === 'bc') return;
      this._connectMqttParallel(gen, silent);
    }, 65);
  }

  /** Brokers ordered by health: last good broker first, recently failing brokers last. */
  _brokerOrder() {
    let last = this.preferredBroker;
    try {
      const saved = Number(localStorage.getItem(LAST_BROKER_KEY));
      if (Number.isInteger(saved) && saved >= 0 && saved < RELAY_BROKERS.length) last = saved;
    } catch {}
    const now = Date.now();
    const score = (idx) => {
      const h = this._brokerHealth.get(idx);
      const recentFails = h && now - h.lastFailAt < 90000 ? h.fails : 0;
      return recentFails * 10 + (idx === last ? -100 : idx);
    };
    return RELAY_BROKERS.map((_, i) => i).sort((x, y) => score(x) - score(y));
  }

  _noteBrokerFail(idx) {
    const h = this._brokerHealth.get(idx) || { fails: 0, lastFailAt: 0 };
    h.fails += 1;
    h.lastFailAt = Date.now();
    this._brokerHealth.set(idx, h);
  }

  _scheduleReconnect(gen, silent, quick = false) {
    clearTimeout(this._reconnectTimer);
    const delay = quick && this._reconnectAttempt === 0 ? 700 : backoffDelay(this._reconnectAttempt, { base: 1200, cap: 20000 });
    this._reconnectAttempt += 1;
    dbg('remote: reconnect in', delay, 'ms (attempt', this._reconnectAttempt, ')');
    this._reconnectTimer = setTimeout(() => this._connectMqttParallel(gen, silent), delay);
  }

  _connectMqttParallel(gen, silent = false) {
    if (this.destroyed || gen !== this._connectGen || this.transport === 'bc') return;
    if (!this.secret) {
      this.onStatusChange?.('auth-required');
      return;
    }
    if (!this._sec) {
      this._secReady
        .then(() => this._connectMqttParallel(gen, silent))
        .catch(() => this.onStatusChange?.('error', { reason: 'crypto' }));
      return;
    }
    dbg('remote: connecting, brokers order', this._brokerOrder().join(','), 'gen', gen);
    this._closeAllProbes();
    clearInterval(this._helloTimer);
    clearTimeout(this._helloTimer);

    const root = this._root();
    const toStage = `${root}/to-stage`;
    const myTopics = [`${root}/to-remote/${this.clientId}`, `${root}/broadcast`];
    const wireNonce = Math.random().toString(36).slice(2, 6);
    const order = this._brokerOrder();
    let failedCount = 0;
    let helloSeq = 0;
    const sendHello = (c) => c.publish(toStage, { type: 'mqtt:hello', _cid: this.clientId, _mid: `${this.clientId}:h${gen}.${helloSeq}` });

    order.forEach((idx, pos) => {
      const url = RELAY_BROKERS[idx];
      // Best broker starts immediately, the rest join staggered (saves sockets/battery when the first works).
      const startDelay = pos === 0 ? 0 : pos * 350;
      const startTimer = setTimeout(() => {
        if (this.destroyed || gen !== this._connectGen || this.transport === 'bc' || this.stageResponded) return;
        const client = new SecureMqttClient(url, {
          // Fresh wire suffix avoids broker duplicate-client kick while logical `_cid` stays constant!
          clientId: `${this.clientId}_${idx}_${wireNonce}`,
          topics: myTopics,
          onMessage: (_topic, text) => text && this._onMqttText(text, client, idx, gen),
          onClose: () => {
            if (this.destroyed || gen !== this._connectGen || this.transport === 'bc') return;
            if (this._probeClients.get(idx) === client) {
              this._probeClients.delete(idx);
            }
            // If this was our locked active broker, fail over: reconnect (best broker first) with backoff.
            dbg('remote: socket closed, broker', idx, 'locked=', this.mqtt === client);
            if (this.mqtt === client) {
              this._noteBrokerFail(idx);
              this.mqtt = null;
              this.connected = false;
              this.stageResponded = false;
              this._closeRtc();
              clearInterval(this._pingTimer);
              clearTimeout(this._pongWatchTimer);
              const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
              if (!isHidden) {
                clearTimeout(this._silentWarnTimer);
                this._silentWarnTimer = setTimeout(() => {
                  if (!this.destroyed && gen === this._connectGen && !this.connected) {
                    this.onStatusChange?.('reconnecting', { reason: 'socket-closed' });
                  }
                }, 2200);
              }
              this._scheduleReconnect(gen, true, true);
            }
          },
        }, this._sec);

        this._probeClients.set(idx, client);

        client
          .connect(5500)
          .then(() => {
            if (this.destroyed || gen !== this._connectGen || this.transport === 'bc' || this.stageResponded) {
              if (this.mqtt !== client) client.close();
              return;
            }
            dbg('remote: broker', idx, 'open, hello sent');
            sendHello(client);
          })
          .catch(() => {
            try { client.close(); } catch {}
            this._noteBrokerFail(idx);
            if (this._probeClients.get(idx) === client) this._probeClients.delete(idx);
            failedCount += 1;
            if (
              failedCount >= RELAY_BROKERS.length &&
              !this.stageResponded &&
              !this.destroyed &&
              gen === this._connectGen &&
              this.transport !== 'bc'
            ) {
              this.connected = false;
              if (!silent) this.onStatusChange?.('reconnecting', { reason: 'network' });
              this._scheduleReconnect(gen, false);
            }
          });
      }, startDelay);
      this._probeStartTimers.push(startTimer);
    });

    // Keep sending `mqtt:hello` on every connected broker until Stage answers on ANY of them (gentle slow-down).
    let helloTicks = 0;
    const helloLoop = () => {
      if (this.destroyed || gen !== this._connectGen || this.stageResponded || this.transport === 'bc') return;
      helloTicks += 1;
      helloSeq += 1;
      let sentAny = false;
      for (const c of this._probeClients.values()) {
        if (c.connected) {
          sendHello(c);
          sentAny = true;
        }
      }
      if (helloTicks === 3 && sentAny) {
        this.onStatusChange?.('reconnecting', { reason: 'peer-unavailable' });
      }
      if (helloTicks >= 8 && !sentAny) {
        this._connectMqttParallel(gen, false);
        return;
      }
      this._helloTimer = setTimeout(helloLoop, Math.min(1500 * 1.12 ** helloTicks, 7000));
    };
    this._helloTimer = setTimeout(helloLoop, 1500);
  }

  async _onMqttText(text, sourceClient, brokerIdx, gen) {
    if (this.destroyed || gen !== this._connectGen) return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    this._lastStageActivity = Date.now();

    if (msg.type === 'mqtt:welcome') {
      dbg('remote: welcome via broker', brokerIdx);
      if (this.stageResponded && this.mqtt && this.mqtt !== sourceClient) {
        try { sourceClient.close(); } catch {}
        return;
      }
      clearInterval(this._helloTimer);
      clearTimeout(this._reconnectTimer);
      clearTimeout(this._silentWarnTimer);
      const wasConnected = this.connected;
      this.mqtt = sourceClient;
      this.brokerIndex = brokerIdx;
      this.transport = 'mqtt';
      this.stageResponded = true;
      this.connected = true;
      this._closeAllProbes(sourceClient);

      this._reconnectAttempt = 0;
      this._brokerHealth.delete(brokerIdx);
      try { localStorage.setItem(LAST_BROKER_KEY, String(brokerIdx)); } catch {}

      if (!wasConnected) {
        this.onStatusChange?.('connected', { transport: 'wss', brokerIndex: brokerIdx });
        this._startHeartbeat(gen);
        this._tryUpgradeWebRtc();
        this._pumpPending(true); // resend commands that were waiting for the reconnect
      }
      return;
    }

    if (this.mqtt && sourceClient !== this.mqtt) return;

    if (msg.type === 'mqtt:pong') return;

    if (msg.type === 'rtc:answer' && this.pc && msg.sdp) {
      try { await this.pc.setRemoteDescription(msg.sdp); } catch {}
      return;
    }
    if (msg.type === 'rtc:ice' && this.pc && msg.candidate) {
      try { await this.pc.addIceCandidate(msg.candidate); } catch {}
      return;
    }

    this._handleIncoming(msg);
  }

  _startHeartbeat(gen) {
    clearInterval(this._pingTimer);
    this._pingTimer = setInterval(() => {
      if (this.destroyed || gen !== this._connectGen || !this.connected || this.transport !== 'mqtt') return;
      // Don't falsely kill an alive socket while backgrounded or right after waking up from another app!
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (!this.mqtt?.connected) {
        this.forceReconnect({ silent: true });
        return;
      }
      // The stage beacons every 6s and answers pings: 16s of total silence means it (or our path) is gone.
      if (now - this._resumedAt > 5000 && now - this._lastStageActivity > 16000) {
        this.onStatusChange?.('reconnecting', { reason: 'peer-unavailable' });
        this.forceReconnect({ silent: true });
        return;
      }
      this.mqtt.publish(`${this._root()}/to-stage`, { type: 'mqtt:ping', _cid: this.clientId, ts: now });
    }, 5000);
  }

  async _tryUpgradeWebRtc() {
    if (typeof RTCPeerConnection === 'undefined' || !this.mqtt?.connected) return;
    try {
      this._closeRtc();
      const pc = new RTCPeerConnection(RTC_CONFIG);
      this.pc = pc;
      const toStage = `${this._root()}/to-stage`;

      // Dedicated control channel (zero head-of-line blocking!)
      const dc = pc.createDataChannel('stage', { ordered: true });
      dc.binaryType = 'arraybuffer';
      this.dc = dc;

      // Separate bulk media channel exclusively for file chunks
      const dcBulk = pc.createDataChannel('stage-bulk', { ordered: true });
      dcBulk.binaryType = 'arraybuffer';
      this.dcBulk = dcBulk;

      dc.onopen = () => {
        if (this.dc === dc && this.connected) {
          this.onStatusChange?.('connected', { transport: 'p2p', brokerIndex: this.brokerIndex });
        }
      };
      dc.onmessage = (ev) => {
        this._lastStageActivity = Date.now();
        if (typeof ev.data === 'string') {
          try { this._handleIncoming(JSON.parse(ev.data)); } catch {}
        }
      };
      dc.onclose = () => {
        if (this.dc === dc) this.dc = null;
      };
      dcBulk.onclose = () => {
        if (this.dcBulk === dcBulk) this.dcBulk = null;
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && this.mqtt?.connected) {
          this.mqtt.publish(toStage, { type: 'rtc:ice', _cid: this.clientId, candidate: ev.candidate });
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.mqtt.publish(toStage, { type: 'rtc:offer', _cid: this.clientId, sdp: pc.localDescription });
    } catch {
      // WebRTC blocked or unsupported -> keep using WSS-MQTT seamlessly
    }
  }

  _closeRtc() {
    try { this.dcBulk?.close(); } catch {}
    try { this.dc?.close(); } catch {}
    try { this.pc?.close(); } catch {}
    this.dcBulk = null;
    this.dc = null;
    this.pc = null;
  }

  _handleIncoming(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'cmd:ack') {
      this._pending.delete(msg.mid);
      return;
    }
    if (msg.type === 'asset:state' && msg.assetId) {
      this._stateWaiters.get(msg.assetId)?.(msg);
    }
    if (msg.type === 'stage:offline' && this.transport === 'mqtt') {
      // Stage tab is closing/reloading: show it immediately and keep trying to find it again.
      this.onStatusChange?.('reconnecting', { reason: 'peer-unavailable' });
      this.forceReconnect({ silent: true });
      return;
    }
    if (msg.type === 'asset:ready' && msg.assetId) {
      this.pendingMissingHandlers.delete(msg.assetId);
      const resolvers = this.pendingAssetResolvers.get(msg.assetId);
      if (resolvers) {
        this.pendingAssetResolvers.delete(msg.assetId);
        resolvers.forEach((fn) => fn());
      }
    } else if (msg.type === 'asset:missing' && msg.assetId && Array.isArray(msg.missing)) {
      const handler = this.pendingMissingHandlers.get(msg.assetId);
      if (handler) handler(msg.missing);
    }
    this.onMessage?.(msg);
  }

  /** Record user activity so background pre-sync yields immediately to live user actions. */
  noteUserActivity(ms = BG_USER_QUIET_MS) {
    this._userQuietUntil = Math.max(this._userQuietUntil, Date.now() + ms);
  }

  /** Clear quiet cooldown (e.g., right after adding a new item so immediate auto-upload starts right away!). */
  clearUserQuietWindow() {
    this._userQuietUntil = 0;
  }

  /** True whenever an urgent user transfer is running or the user tapped something recently. */
  isUserBusy() {
    return this._urgentActiveCount > 0 || Date.now() < this._userQuietUntil;
  }

  /** Immediately abort any in-flight background transfer (unless it's for keepAssetId). */
  abortBackgroundTransfer(keepAssetId = null) {
    const bg = this._activeBgTransfer;
    if (!bg || bg.aborted || bg.promoted) return;
    if (keepAssetId && bg.assetId === keepAssetId) return;
    bg.aborted = true;
  }

  /**
   * Send a message to the stage. Important commands (see commandNeedsAck) get a message id, are retried until the
   * stage acknowledges them, and are queued (for up to CMD_TTL_MS) while the link is down, then flushed on reconnect.
   * The stage de-duplicates by id, so retries can never run a command twice.
   */
  send(payload, { isBackground = false } = {}) {
    if (!isBackground && payload?.type && !String(payload.type).startsWith('asset:')) {
      this.noteUserActivity();
    }
    if (commandNeedsAck(payload) && !payload._mid) {
      const mid = `${this.clientId}:c${Date.now().toString(36)}${(this._cmdSeq++).toString(36)}`;
      const full = { ...payload, _mid: mid, _seq: this._cmdSeq };
      this._pending.set(mid, { payload: full, tries: 1, first: Date.now(), nextAt: Date.now() + 1400 });
      if (this.connected) this._sendRaw(full);
      return true;
    }
    if (!this.connected) return false;
    return this._sendRaw(payload);
  }

  _sendRaw(payload) {
    if (!this.connected) return false;
    if (this.transport === 'bc' && this.bc) {
      this.bc.postMessage({ ...payload, _fromRemote: true, _clientId: this.clientId });
      return true;
    }
    if (this.dc && this.dc.readyState === 'open') {
      try {
        this.dc.send(JSON.stringify(payload));
        return true;
      } catch {
        // fallback to MQTT
      }
    }
    if (this.mqtt?.connected) {
      return this.mqtt.publish(`${this._root()}/to-stage`, { ...payload, _cid: this.clientId });
    }
    return false;
  }

  _pumpPending(flushNow = false) {
    if (this._pending.size === 0) return;
    const now = Date.now();
    for (const [mid, p] of this._pending.entries()) {
      if (now - p.first > CMD_TTL_MS) {
        this._pending.delete(mid);
        this.onStatusChange?.('cmd-failed', { type: p.payload.type });
        continue;
      }
      if (!this.connected) continue;
      if (flushNow || now >= p.nextAt) {
        p.tries += 1;
        p.nextAt = now + Math.min(4000, 1400 * 1.5 ** (p.tries - 1));
        this._sendRaw(p.payload);
      }
    }
  }

  async _waitBackpressure(channel, highWater = HIGH_WATER_MARK) {
    if (!channel) return;
    while (channel.bufferedAmount > highWater && this.connected) {
      await new Promise((r) => setTimeout(r, 16));
    }
  }

  /**
   * Send a binary asset to Stage with live progress reporting & automatic missing-chunk recovery.
   */
  async sendAsset(assetId, blob, onProgress, { priority = 'urgent' } = {}) {
    if (!this.connected || !blob) return false;
    const isUrgent = priority !== 'background';

    if (isUrgent) {
      this.noteUserActivity();
      if (this._activeBgTransfer && this._activeBgTransfer.assetId === assetId && !this._activeBgTransfer.aborted) {
        this._activeBgTransfer.promoted = true;
        if (onProgress) this._activeBgTransfer.onProgress = onProgress;
        return this.inflightTransfers.get(assetId);
      }
      this.abortBackgroundTransfer(assetId);
    }

    if (this.inflightTransfers.has(assetId)) {
      return this.inflightTransfers.get(assetId);
    }

    const bgState = isUrgent ? null : { assetId, aborted: false, promoted: false, onProgress };
    if (bgState) this._activeBgTransfer = bgState;
    if (isUrgent) this._urgentActiveCount += 1;

    const transferPromise = (async () => {
      const isEffectivelyUrgent = () => isUrgent || Boolean(bgState?.promoted);
      const notifyProgress = (pct) => {
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        if (bgState?.onProgress) bgState.onProgress(clamped);
        else onProgress?.(clamped);
      };

      const makeReadyPromise = () =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            this.pendingMissingHandlers.delete(assetId);
            const cur = this.pendingAssetResolvers.get(assetId);
            if (cur) {
              const next = cur.filter((entry) => entry !== entryObj);
              if (next.length) this.pendingAssetResolvers.set(assetId, next);
              else this.pendingAssetResolvers.delete(assetId);
            }
            reject(new Error('תם הזמן להעברת הקובץ למסך'));
          }, ASSET_ACK_TIMEOUT_MS);
          const entryObj = () => {
            clearTimeout(timer);
            resolve();
          };
          const list = this.pendingAssetResolvers.get(assetId) || [];
          list.push(entryObj);
          this.pendingAssetResolvers.set(assetId, list);
        });

      // Path 1: BroadcastChannel direct Blob
      if (this.transport === 'bc') {
        const readyPromise = makeReadyPromise();
        this.send({ type: 'asset:blob', assetId, blob }, { isBackground: !isEffectivelyUrgent() });
        notifyProgress(100);
        await readyPromise;
        return true;
      }

      const buf = await blob.arrayBuffer();
      if (bgState?.aborted && !bgState.promoted) return false;

      const rtcOpen = () =>
        this.dcBulk && this.dcBulk.readyState === 'open'
          ? this.dcBulk
          : this.dc && this.dc.readyState === 'open'
          ? this.dc
          : null;
      const chunkSize = rtcOpen() ? CHUNK_SIZE : isEffectivelyUrgent() ? WSS_CHUNK_SIZE : BG_WSS_CHUNK_SIZE;
      const { chunks, totalChunks, totalBytes } = splitBufferIntoChunks(buf, chunkSize);
      const toStageTopic = `${this._root()}/to-stage`;
      const startMsg = {
        type: 'asset:start',
        assetId,
        mimeType: blob.type || 'application/octet-stream',
        totalChunks,
        totalBytes,
      };
      const abortedBg = () => Boolean(bgState?.aborted && !bgState.promoted);
      let lastProgressAt = Date.now();
      const touch = () => { lastProgressAt = Date.now(); };
      const idleExpired = () => Date.now() - lastProgressAt > TRANSFER_IDLE_TIMEOUT_MS;
      const failDisconnected = () => new Error('החיבור למסך הבמה נותק במהלך ההעברה');

      // Control messages ride the same channel as the chunks so "end" can never overtake them.
      const sendCtl = (obj) => {
        const ch = rtcOpen();
        if (ch) {
          try { ch.send(JSON.stringify(obj)); return true; } catch {}
        }
        return this.send(obj, { isBackground: !isEffectivelyUrgent() });
      };

      // Survive reconnects: wait (bounded) for the link to come back instead of failing the whole upload.
      const waitConnected = async () => {
        const t0 = Date.now();
        while (!this.connected) {
          if (this.destroyed || abortedBg() || Date.now() - t0 > TRANSFER_IDLE_TIMEOUT_MS) throw failDisconnected();
          await sleep(250);
        }
        touch();
      };

      const rpc = async (obj, tries = 5, waitMs = 2500) => {
        for (let t = 0; t < tries; t++) {
          await waitConnected();
          const reply = await new Promise((resolve) => {
            const timer = setTimeout(() => { this._stateWaiters.delete(assetId); resolve(null); }, waitMs);
            this._stateWaiters.set(assetId, (m) => { clearTimeout(timer); this._stateWaiters.delete(assetId); resolve(m); });
            sendCtl(obj);
          });
          if (reply) { touch(); return reply; }
          if (abortedBg()) return null;
        }
        return null;
      };

      // Wait for asset:ready OR an asset:state (missing chunks / unknown transfer) after sending "end".
      const endRound = () =>
        new Promise((resolve) => {
          let done = false;
          let readyFn = null;
          const finish = (v) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            this._stateWaiters.delete(assetId);
            const cur = this.pendingAssetResolvers.get(assetId);
            if (cur && readyFn) {
              const next = cur.filter((f) => f !== readyFn);
              if (next.length) this.pendingAssetResolvers.set(assetId, next);
              else this.pendingAssetResolvers.delete(assetId);
            }
            resolve(v);
          };
          const timer = setTimeout(() => finish(null), 6000);
          readyFn = () => finish('ready');
          this.pendingAssetResolvers.set(assetId, [...(this.pendingAssetResolvers.get(assetId) || []), readyFn]);
          this._stateWaiters.set(assetId, (m) => finish(m));
          sendCtl({ type: 'asset:end', assetId });
        });

      const sendSingleChunk = async (idx) => {
        const hw = isEffectivelyUrgent() ? HIGH_WATER_MARK : BG_HIGH_WATER_MARK;
        const ch = rtcOpen();
        if (ch) {
          await this._waitBackpressure(ch, hw);
          const frame = packBinaryChunkFrame({ type: 'asset:chunk', assetId, index: idx }, chunks[idx]);
          ch.send(frame.buffer);
        } else {
          if (!this.mqtt?.connected) throw failDisconnected();
          await this._waitBackpressure(this.mqtt, hw);
          const frame = packBinaryChunkFrame({ type: 'asset:chunk', _cid: this.clientId, assetId, index: idx }, chunks[idx]);
          this.mqtt.publishBinary(toStageTopic, frame);
        }
      };

      let state = await rpc(startMsg);
      if (!state) throw new Error('מסך הבמה לא ענה להתחלת ההעברה');
      notifyProgress(2);

      let rounds = 0;
      for (;;) {
        if (abortedBg()) {
          sendCtl({ type: 'asset:cancel', assetId });
          return false;
        }
        let missing = state.known === false ? chunks.map((_, i) => i) : fromRanges(state.missing, totalChunks);
        for (let n = 0; n < missing.length; n++) {
          if (!isEffectivelyUrgent()) {
            while (this.isUserBusy() && this.connected && !bgState?.aborted && !bgState?.promoted) {
              await sleep(65);
            }
            if (abortedBg()) {
              sendCtl({ type: 'asset:cancel', assetId });
              return false;
            }
          }
          if (!this.connected) {
            // Link dropped mid-upload: wait for the reconnect, ask the stage what it already has, continue from there.
            await waitConnected();
            state = await rpc(startMsg);
            if (!state) throw failDisconnected();
            missing = fromRanges(state.missing, totalChunks);
            n = -1;
            continue;
          }
          try {
            await sendSingleChunk(missing[n]);
          } catch (err) {
            if (this.connected) throw err;
            n -= 1; // retry this chunk after the reconnect handling above
            await sleep(100);
            continue;
          }
          touch();
          // Broker-safe pacing + main-thread yield so public MQTT brokers never disconnect AND UI stays 60fps!
          if (!rtcOpen() && n < missing.length - 1) {
            await sleep(isEffectivelyUrgent() ? URGENT_WSS_CHUNK_DELAY_MS : BG_IDLE_CHUNK_DELAY_MS);
          } else if (n % 2 === 1 && n < missing.length - 1) {
            await sleep(0);
          }
          notifyProgress(((totalChunks - missing.length + n + 1) / totalChunks) * 96);
        }

        if (abortedBg()) {
          sendCtl({ type: 'asset:cancel', assetId });
          return false;
        }
        await waitConnected();
        const res = await endRound();
        if (res === 'ready') break;
        if (res && res.type === 'asset:state') {
          state = res.known === false ? await rpc(startMsg) : res;
          if (!state) throw failDisconnected();
          continue;
        }
        // No answer: probe (also detects a stage that reloaded and forgot the transfer).
        if (idleExpired() || ++rounds > 60) throw new Error('תם הזמן להעברת הקובץ למסך');
        const probed = await rpc({ type: 'asset:probe', assetId }, 2, 2500);
        if (probed) state = probed.known === false ? await rpc(startMsg) : probed;
      }
      notifyProgress(100);
      return true;
    })().finally(() => {
      this.pendingMissingHandlers.delete(assetId);
      this.inflightTransfers.delete(assetId);
      if (this._activeBgTransfer === bgState) this._activeBgTransfer = null;
      if (isUrgent) this._urgentActiveCount = Math.max(0, this._urgentActiveCount - 1);
    });

    this.inflightTransfers.set(assetId, transferPromise);
    return transferPromise;
  }

  destroy() {
    this.destroyed = true;
    this._connectGen += 1;
    this._clearTimers();
    clearInterval(this._ackTimer);
    this._pending.clear();
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', this._onBeforeUnload);
      window.removeEventListener('pagehide', this._onPageHide);
      window.removeEventListener('pageshow', this._onPageShow);
      window.removeEventListener('online', this._onOnline);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisible);
    }
    this._closeRtc();
    this._closeAllProbes();
    try { this.bc?.close(); } catch {}
    try { this.mqtt?.close(); } catch {}
  }
}
