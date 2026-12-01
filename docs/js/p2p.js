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
  ],
};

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
  constructor(sessionId, { onRemoteCountChange, onCommand, onAssetReceived, onStatusChange }) {
    this.sessionId = sessionId.toUpperCase();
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

    this._onOnline = () => this._ensureAllBrokers();
    this._onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        this._ensureAllBrokers();
      }
    };

    this._initBroadcastChannel();
    if (typeof WebSocket !== 'undefined') {
      this._connectAllBrokers();
      if (typeof window !== 'undefined') window.addEventListener('online', this._onOnline);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this._onVisible);
    }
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

  _ensureAllBrokers() {
    if (this.destroyed) return;
    for (let idx = 0; idx < RELAY_BROKERS.length; idx++) {
      const existing = this.mqttClients.get(idx);
      if (!existing || !existing.connected) {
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

    const toStageTopic = `${topicRoot(this.sessionId)}/to-stage`;
    const cid = `stg_${this.sessionId}_${idx}_${Math.random().toString(36).slice(2, 6)}`;

    const client = new MiniMqttClient(RELAY_BROKERS[idx], {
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
        clearTimeout(this._retryTimers.get(idx));
        this._retryTimers.set(idx, setTimeout(() => this._connectSingleBroker(idx), 2200));
      },
    });

    try {
      await client.connect(6000);
      if (this.destroyed) {
        client.close();
        return;
      }
      this.mqttClients.set(idx, client);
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
      clearTimeout(this._retryTimers.get(idx));
      this._retryTimers.set(idx, setTimeout(() => this._connectSingleBroker(idx), 4000));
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
      const replyTopic = `${topicRoot(this.sessionId)}/to-remote/${remoteId}`;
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
      conn.send({ type: 'mqtt:welcome', sessionId: this.sessionId, brokerIndex: brokerIdx });
      this.onCommand?.({ type: 'remote:joined' }, conn);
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
      const replyTopic = `${topicRoot(this.sessionId)}/to-remote/${conn.remoteId}`;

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

    if (msg.type === 'asset:start') {
      const totalChunks = Math.max(0, Number(msg.totalChunks) || 0);
      this.incomingTransfers.set(msg.assetId, {
        mimeType: msg.mimeType || 'application/octet-stream',
        totalChunks,
        chunks: new Array(totalChunks),
        received: 0,
        retries: 0,
      });
      return;
    }

    if (msg.type === 'asset:chunk') {
      const transfer = this.incomingTransfers.get(msg.assetId);
      if (!transfer) return;
      const idx = Number(msg.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= transfer.totalChunks) return;
      if (!transfer.chunks[idx]) transfer.received += 1;
      transfer.chunks[idx] = msg.b64 ? base64ToUint8Array(msg.b64) : msg.data;
      return;
    }

    if (msg.type === 'asset:cancel') {
      this.incomingTransfers.delete(msg.assetId);
      return;
    }

    if (msg.type === 'asset:end') {
      const transfer = this.incomingTransfers.get(msg.assetId);
      if (!transfer) return;

      // Verify all chunks arrived (recovers cleanly from any dropped QoS-0 MQTT chunk!)
      const missing = [];
      for (let i = 0; i < transfer.totalChunks; i++) {
        if (!transfer.chunks[i]) missing.push(i);
      }
      if (missing.length > 0 && transfer.retries < 4) {
        transfer.retries += 1;
        conn.send({ type: 'asset:missing', assetId: msg.assetId, missing: missing.slice(0, 48) });
        return;
      }

      this.incomingTransfers.delete(msg.assetId);
      if (missing.length > 0) return; // unrecoverable corrupted transfer; let remote retry cleanly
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
    const bcastTopic = `${topicRoot(this.sessionId)}/broadcast`;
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
  constructor(sessionId, { brokerIndex = 0, onStatusChange, onMessage }) {
    this.sessionId = sessionId.toUpperCase();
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
        this.mqtt.publish(`${topicRoot(this.sessionId)}/to-stage`, { type: 'mqtt:bye', _cid: this.clientId });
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

    this._connect({ silent: false });
  }

  _closeAllProbes(exceptClient = null) {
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
    this._connectGen += 1;
    this._clearTimers();
    this.abortBackgroundTransfer();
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
    const toStage = `${topicRoot(this.sessionId)}/to-stage`;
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

  _connectMqttParallel(gen, silent = false) {
    if (this.destroyed || gen !== this._connectGen || this.transport === 'bc') return;
    this._closeAllProbes();
    clearInterval(this._helloTimer);

    const root = topicRoot(this.sessionId);
    const toStage = `${root}/to-stage`;
    const myTopics = [`${root}/to-remote/${this.clientId}`, `${root}/broadcast`];
    const wireNonce = Math.random().toString(36).slice(2, 6);
    let failedCount = 0;

    RELAY_BROKERS.forEach((url, idx) => {
      const client = new MiniMqttClient(url, {
        // Fresh wire suffix avoids broker duplicate-client kick while logical `_cid` stays constant!
        clientId: `${this.clientId}_${idx}_${wireNonce}`,
        topics: myTopics,
        onMessage: (_topic, text) => this._onMqttText(text, client, idx, gen),
        onClose: () => {
          if (this.destroyed || gen !== this._connectGen || this.transport === 'bc') return;
          if (this._probeClients.get(idx) === client) {
            this._probeClients.delete(idx);
          }
          // If this was our locked active broker, reconnect silently if backgrounded or swiftly if foreground!
          if (this.mqtt === client) {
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
            clearTimeout(this._reconnectTimer);
            this._reconnectTimer = setTimeout(() => this._connectMqttParallel(gen, true), isHidden ? 2000 : 800);
          }
        },
      });

      this._probeClients.set(idx, client);

      client
        .connect(5500)
        .then(() => {
          if (this.destroyed || gen !== this._connectGen || this.transport === 'bc' || this.stageResponded) {
            if (this.mqtt !== client) client.close();
            return;
          }
          client.publish(toStage, { type: 'mqtt:hello', _cid: this.clientId });
        })
        .catch(() => {
          try { client.close(); } catch {}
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
            clearTimeout(this._reconnectTimer);
            this._reconnectTimer = setTimeout(() => this._connectMqttParallel(gen, false), 2200);
          }
        });
    });

    // Keep retrying `mqtt:hello` across all connected brokers until Stage responds on ANY of them
    let helloTicks = 0;
    this._helloTimer = setInterval(() => {
      if (this.destroyed || gen !== this._connectGen || this.stageResponded || this.transport === 'bc') {
        clearInterval(this._helloTimer);
        return;
      }
      helloTicks += 1;
      let sentAny = false;
      for (const c of this._probeClients.values()) {
        if (c.connected) {
          c.publish(toStage, { type: 'mqtt:hello', _cid: this.clientId });
          sentAny = true;
        }
      }
      if (helloTicks === 3 && sentAny) {
        this.onStatusChange?.('reconnecting', { reason: 'peer-unavailable' });
      }
      if (helloTicks >= 8 && !sentAny) {
        clearInterval(this._helloTimer);
        this._connectMqttParallel(gen, false);
      }
    }, 1500);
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

      if (!wasConnected) {
        this.onStatusChange?.('connected', { transport: 'wss', brokerIndex: brokerIdx });
        this._startHeartbeat(gen);
        this._tryUpgradeWebRtc();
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
      if (now - this._resumedAt > 6000 && now - this._lastStageActivity > 42000) {
        this.forceReconnect({ silent: true });
        return;
      }
      this.mqtt.publish(`${topicRoot(this.sessionId)}/to-stage`, { type: 'mqtt:ping', _cid: this.clientId, ts: now });
    }, 15000);
  }

  async _tryUpgradeWebRtc() {
    if (typeof RTCPeerConnection === 'undefined' || !this.mqtt?.connected) return;
    try {
      this._closeRtc();
      const pc = new RTCPeerConnection(RTC_CONFIG);
      this.pc = pc;
      const toStage = `${topicRoot(this.sessionId)}/to-stage`;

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

  send(payload, { isBackground = false } = {}) {
    if (!this.connected) return false;
    if (!isBackground && payload?.type && !String(payload.type).startsWith('asset:')) {
      this.noteUserActivity();
    }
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
      return this.mqtt.publish(`${topicRoot(this.sessionId)}/to-stage`, { ...payload, _cid: this.clientId });
    }
    return false;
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

      const rtcChannel =
        this.dcBulk && this.dcBulk.readyState === 'open'
          ? this.dcBulk
          : this.dc && this.dc.readyState === 'open'
          ? this.dc
          : null;
      const useRtc = Boolean(rtcChannel);
      const chunkSize = useRtc ? CHUNK_SIZE : isEffectivelyUrgent() ? WSS_CHUNK_SIZE : BG_WSS_CHUNK_SIZE;
      const { chunks, totalChunks, totalBytes } = splitBufferIntoChunks(buf, chunkSize);
      const toStageTopic = `${topicRoot(this.sessionId)}/to-stage`;

      const sendAssetMeta = (metaObj) => {
        if (useRtc && rtcChannel.readyState === 'open') {
          try {
            rtcChannel.send(JSON.stringify(metaObj));
            return true;
          } catch {}
        }
        return this.send(metaObj, { isBackground: !isEffectivelyUrgent() });
      };

      const sendSingleChunk = async (idx) => {
        const hw = isEffectivelyUrgent() ? HIGH_WATER_MARK : BG_HIGH_WATER_MARK;
        if (useRtc && rtcChannel.readyState === 'open') {
          await this._waitBackpressure(rtcChannel, hw);
          const frame = packBinaryChunkFrame({ type: 'asset:chunk', assetId, index: idx }, chunks[idx]);
          rtcChannel.send(frame.buffer);
        } else {
          if (!this.mqtt?.connected) throw new Error('החיבור למסך הבמה נותק במהלך ההעברה');
          await this._waitBackpressure(this.mqtt, hw);
          const frame = packBinaryChunkFrame(
            { type: 'asset:chunk', _cid: this.clientId, assetId, index: idx },
            chunks[idx]
          );
          this.mqtt.publishBinary(toStageTopic, frame);
        }
      };

      sendAssetMeta({
        type: 'asset:start',
        assetId,
        mimeType: blob.type || 'application/octet-stream',
        totalChunks,
        totalBytes,
      });

      notifyProgress(2);

      for (let i = 0; i < totalChunks; i++) {
        if (!this.connected) throw new Error('החיבור למסך הבמה נותק במהלך ההעברה');

        if (!isEffectivelyUrgent()) {
          if (bgState?.aborted) {
            sendAssetMeta({ type: 'asset:cancel', assetId });
            return false;
          }
          while (this.isUserBusy() && this.connected && !bgState?.aborted && !bgState?.promoted) {
            await new Promise((r) => setTimeout(r, 65));
          }
          if (!this.connected) return false;
          if (bgState?.aborted && !bgState.promoted) {
            sendAssetMeta({ type: 'asset:cancel', assetId });
            return false;
          }
        }

        await sendSingleChunk(i);

        // Broker-safe pacing + main-thread yield so public MQTT brokers never disconnect AND UI stays 60fps!
        if (!useRtc && i < totalChunks - 1) {
          const delay = isEffectivelyUrgent() ? URGENT_WSS_CHUNK_DELAY_MS : BG_IDLE_CHUNK_DELAY_MS;
          await new Promise((r) => setTimeout(r, delay));
        } else if (i % 2 === 1 && i < totalChunks - 1) {
          await new Promise((r) => setTimeout(r, 0));
        }

        notifyProgress(((i + 1) / totalChunks) * 96);
      }

      if (bgState?.aborted && !bgState.promoted) {
        sendAssetMeta({ type: 'asset:cancel', assetId });
        return false;
      }

      // Register missing-chunk retransmit handler before sending asset:end
      this.pendingMissingHandlers.set(assetId, async (missingIndices) => {
        if (!this.connected) return;
        for (const mIdx of missingIndices) {
          if (!this.connected || mIdx < 0 || mIdx >= totalChunks) break;
          try {
            await sendSingleChunk(mIdx);
            if (!useRtc) await new Promise((r) => setTimeout(r, URGENT_WSS_CHUNK_DELAY_MS));
          } catch {
            return;
          }
        }
        sendAssetMeta({ type: 'asset:end', assetId });
      });

      const readyPromise = makeReadyPromise();
      sendAssetMeta({ type: 'asset:end', assetId });
      await readyPromise;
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
