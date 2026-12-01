/**
 * Russia-Proof Multi-Layer Real-Time Transport (Zero VPN, Zero PeerJS, Zero Cloudflare):
 *  Layer 1: Same-browser BroadcastChannel (0ms local tab sync)
 *  Layer 2: Multi-Broker MQTT-over-WSS (Alibaba/CN EMQX -> Global EMQX -> EU HiveMQ)
 *           Works even when ISP/TSPU DPI blocks Cloudflare, Google STUN, or all UDP/WebRTC!
 *  Layer 3: Automatic Native WebRTC DataChannel upgrade (signaled over MQTT, using direct LAN
 *           host candidates + Russia-accessible STUN) for ultra-fast local binary media transfers.
 */
import { MiniMqttClient } from './mqtt-mini.js';

export const RELAY_BROKERS = [
  'wss://broker-cn.emqx.io:8084/mqtt', // China/Alibaba Cloud — works cleanly in Russia without VPN
  'wss://broker.emqx.io:8084/mqtt',    // Global EMQX
  'wss://broker.hivemq.com:8884/mqtt', // EU/Germany HiveMQ
];

export const CHUNK_SIZE = 48 * 1024;      // Raw binary chunk size over direct WebRTC DataChannel
export const WSS_CHUNK_SIZE = 44 * 1024;  // Base64-safe chunk size over WSS/MQTT fallback (~58KB per packet)
const HIGH_WATER_MARK = 512 * 1024;
const LOW_WATER_MARK = 192 * 1024;
const ASSET_ACK_TIMEOUT_MS = 60000;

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

function topicRoot(sessionId) {
  return `smctrl/v2/${sessionId}`;
}

async function connectFirstAvailableBroker(preferredIdx, topics, clientId, onMessage, onClose) {
  const order = [];
  if (Number.isInteger(preferredIdx) && preferredIdx >= 0 && preferredIdx < RELAY_BROKERS.length) {
    order.push(preferredIdx);
  }
  for (let i = 0; i < RELAY_BROKERS.length; i++) {
    if (!order.includes(i)) order.push(i);
  }

  let lastErr = null;
  for (const idx of order) {
    const client = new MiniMqttClient(RELAY_BROKERS[idx], {
      clientId,
      topics,
      onMessage,
      onClose,
    });
    try {
      await client.connect(6500);
      return { client, brokerIndex: idx };
    } catch (err) {
      lastErr = err;
      client.close();
    }
  }
  throw lastErr || new Error('All relay brokers unreachable');
}

/**
 * Stage Display Host: listens on BroadcastChannel + WSS-MQTT relay + optional direct WebRTC DataChannel.
 */
export class StageHost {
  constructor(sessionId, { onRemoteCountChange, onCommand, onAssetReceived, onStatusChange }) {
    this.sessionId = sessionId.toUpperCase();
    this.onRemoteCountChange = onRemoteCountChange;
    this.onCommand = onCommand;
    this.onAssetReceived = onAssetReceived;
    this.onStatusChange = onStatusChange;

    this.connections = new Map(); // id -> { send(msg), isOpen(), dc?, pc? }
    this.incomingTransfers = new Map();
    this.bc = null;
    this.mqtt = null;
    this.brokerIndex = 0;
    this.destroyed = false;
    this._reconnectTimer = null;
    this._pruneTimer = null;

    this._initBroadcastChannel();
    if (typeof WebSocket !== 'undefined') {
      this._connectMqtt(0);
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
        if (!this.connections.has(clientId)) {
          this.connections.set(clientId, {
            send: (payload) => this.bc.postMessage({ ...payload, _fromStage: true, _toClientId: data._clientId }),
            isOpen: () => true,
            lastSeen: Date.now(),
          });
          this.onRemoteCountChange?.(this.connections.size);
        }
        this.bc.postMessage({ type: 'bc:welcome', _fromStage: true, _toClientId: data._clientId });
        this.onCommand?.({ type: 'remote:joined' }, this.connections.get(clientId));
        return;
      }

      if (data.type === 'bc:bye') {
        if (this.connections.delete(clientId)) {
          this.onRemoteCountChange?.(this.connections.size);
        }
        return;
      }

      const conn = this.connections.get(clientId);
      if (conn) {
        conn.lastSeen = Date.now();
        this._handleMessage(data, conn);
      }
    };
  }

  async _connectMqtt(preferredIdx = 0) {
    if (this.destroyed) return;
    const root = topicRoot(this.sessionId);
    const toStageTopic = `${root}/to-stage`;

    try {
      const { client, brokerIndex } = await connectFirstAvailableBroker(
        preferredIdx,
        [toStageTopic],
        `stg_${this.sessionId}_${Math.random().toString(36).slice(2, 6)}`,
        (_topic, text) => this._onMqttText(text),
        () => {
          if (this.destroyed) return;
          this.onStatusChange?.('reconnecting');
          clearTimeout(this._reconnectTimer);
          this._reconnectTimer = setTimeout(() => this._connectMqtt((this.brokerIndex + 1) % RELAY_BROKERS.length), 2000);
        }
      );

      if (this.destroyed) {
        client.close();
        return;
      }

      this.mqtt = client;
      this.brokerIndex = brokerIndex;
      this.onStatusChange?.('ready', { brokerIndex });

      // Prune stale MQTT remotes that vanished without sending bye (> 65s without heartbeat)
      clearInterval(this._pruneTimer);
      this._pruneTimer = setInterval(() => {
        const now = Date.now();
        let changed = false;
        for (const [id, conn] of this.connections.entries()) {
          if (id.startsWith('mqtt:') && now - (conn.lastSeen || 0) > 65000) {
            try { conn.pc?.close(); } catch {}
            this.connections.delete(id);
            changed = true;
          }
        }
        if (changed) this.onRemoteCountChange?.(this.connections.size);
      }, 15000);
    } catch {
      if (this.destroyed) return;
      this.onStatusChange?.('reconnecting');
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = setTimeout(() => this._connectMqtt(0), 3000);
    }
  }

  _ensureMqttRemote(remoteId) {
    const key = `mqtt:${remoteId}`;
    let conn = this.connections.get(key);
    if (!conn) {
      const replyTopic = `${topicRoot(this.sessionId)}/to-remote/${remoteId}`;
      conn = {
        remoteId,
        dc: null,
        pc: null,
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
          this.mqtt?.publish(replyTopic, payload);
        },
        isOpen: () => Boolean(this.mqtt?.connected || conn.dc?.readyState === 'open'),
      };
      this.connections.set(key, conn);
      this.onRemoteCountChange?.(this.connections.size);
    }
    conn.lastSeen = Date.now();
    return conn;
  }

  async _onMqttText(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || !msg._cid) return;
    const remoteId = String(msg._cid);

    if (msg.type === 'mqtt:bye') {
      const key = `mqtt:${remoteId}`;
      const existing = this.connections.get(key);
      if (existing) {
        try { existing.pc?.close(); } catch {}
        this.connections.delete(key);
        this.onRemoteCountChange?.(this.connections.size);
      }
      return;
    }

    const conn = this._ensureMqttRemote(remoteId);

    if (msg.type === 'mqtt:hello') {
      conn.send({ type: 'mqtt:welcome', sessionId: this.sessionId });
      this.onCommand?.({ type: 'remote:joined' }, conn);
      return;
    }

    if (msg.type === 'mqtt:ping') {
      conn.send({ type: 'mqtt:pong' });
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
          this.mqtt?.publish(replyTopic, { type: 'rtc:ice', candidate: ev.candidate });
        }
      };

      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        dc.binaryType = 'arraybuffer';
        conn.dc = dc;
        dc.onmessage = (mEv) => this._handleRtcData(mEv.data, conn);
        dc.onclose = () => { if (conn.dc === dc) conn.dc = null; };
      };

      await pc.setRemoteDescription(sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.mqtt?.publish(replyTopic, { type: 'rtc:answer', sdp: pc.localDescription });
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
      // Binary frame header: [4-byte JSON header len][UTF-8 JSON header][raw chunk bytes]
      const view = new DataView(raw);
      if (raw.byteLength < 4) return;
      const hLen = view.getUint32(0);
      if (4 + hLen > raw.byteLength) return;
      const header = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, hLen)));
      const chunkBytes = raw.slice(4 + hLen);
      await this._handleMessage({ ...header, data: chunkBytes }, conn);
    }
  }

  async _handleMessage(msg, conn) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'asset:start') {
      this.incomingTransfers.set(msg.assetId, {
        mimeType: msg.mimeType || 'application/octet-stream',
        totalChunks: Number(msg.totalChunks) || 0,
        chunks: new Array(Number(msg.totalChunks) || 0),
        received: 0,
      });
      return;
    }

    if (msg.type === 'asset:chunk') {
      const transfer = this.incomingTransfers.get(msg.assetId);
      if (!transfer) return;
      transfer.chunks[msg.index] = msg.b64 ? base64ToUint8Array(msg.b64) : msg.data;
      transfer.received += 1;
      return;
    }

    if (msg.type === 'asset:end') {
      const transfer = this.incomingTransfers.get(msg.assetId);
      if (!transfer) return;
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
    // Send over local BroadcastChannel and active WebRTC DataChannels, plus one MQTT broadcast
    let sentViaMqtt = false;
    for (const [id, conn] of this.connections.entries()) {
      try {
        if (id.startsWith('bc:')) {
          conn.send(payload);
        } else if (conn.dc && conn.dc.readyState === 'open') {
          conn.dc.send(JSON.stringify(payload));
        } else if (id.startsWith('mqtt:') && !sentViaMqtt && this.mqtt?.connected) {
          this.mqtt.publish(`${topicRoot(this.sessionId)}/broadcast`, payload);
          sentViaMqtt = true;
        }
      } catch {
        // ignore closed channel
      }
    }
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this._reconnectTimer);
    clearInterval(this._pruneTimer);
    try { this.bc?.close(); } catch {}
    try { this.mqtt?.close(); } catch {}
    for (const conn of this.connections.values()) {
      try { conn.pc?.close(); } catch {}
    }
    this.connections.clear();
    this.incomingTransfers.clear();
  }
}

/**
 * Mobile Remote Client: connects via BroadcastChannel (same browser) or WSS-MQTT relay
 * (works in Russia without VPN!) with automatic native WebRTC DataChannel acceleration.
 */
export class RemoteClient {
  constructor(sessionId, { brokerIndex = 0, onStatusChange, onMessage }) {
    this.sessionId = sessionId.toUpperCase();
    this.preferredBroker = Number.isInteger(Number(brokerIndex)) ? Number(brokerIndex) : 0;
    this.onStatusChange = onStatusChange;
    this.onMessage = onMessage;

    this.clientId = `rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    this.transport = null; // 'bc' | 'mqtt'
    this.bc = null;
    this.mqtt = null;
    this.pc = null;
    this.dc = null;
    this.connected = false;
    this.stageResponded = false;
    this.destroyed = false;
    this.pendingAssetResolvers = new Map();
    this.inflightTransfers = new Map();
    this._helloTimer = null;
    this._pingTimer = null;
    this._reconnectTimer = null;

    this._connect();
  }

  _connect() {
    this.onStatusChange?.('connecting');

    // 1. Instant local BroadcastChannel probe (same browser tabs)
    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(`smctrl-bc-${this.sessionId}`);
      this.bc.onmessage = (ev) => {
        const data = ev.data;
        if (!data || !data._fromStage) return;
        if (data._toClientId && data._toClientId !== this.clientId) return;

        if (data.type === 'bc:welcome') {
          if (!this.connected) {
            this.transport = 'bc';
            this.connected = true;
            this.stageResponded = true;
            this.onStatusChange?.('connected', { transport: 'local' });
            try { this.mqtt?.close(); } catch {}
            this.mqtt = null;
          }
          return;
        }
        if (this.transport === 'bc') this._handleIncoming(data);
      };

      this.bc.postMessage({ type: 'bc:hello', _fromRemote: true, _clientId: this.clientId });
      window.addEventListener('beforeunload', () => {
        if (this.transport === 'bc' && this.bc) {
          this.bc.postMessage({ type: 'bc:bye', _fromRemote: true, _clientId: this.clientId });
        } else if (this.mqtt?.connected) {
          this.mqtt.publish(`${topicRoot(this.sessionId)}/to-stage`, { type: 'mqtt:bye', _cid: this.clientId });
        }
      });
    }

    // 2. Connect WSS-MQTT relay after brief 180ms local probe window
    setTimeout(() => {
      if (this.destroyed || this.transport === 'bc') return;
      this._connectMqtt(this.preferredBroker);
    }, 180);
  }

  async _connectMqtt(brokerIdx) {
    if (this.destroyed || this.transport === 'bc') return;
    const root = topicRoot(this.sessionId);
    const myTopics = [`${root}/to-remote/${this.clientId}`, `${root}/broadcast`];

    try {
      const { client, brokerIndex } = await connectFirstAvailableBroker(
        brokerIdx,
        myTopics,
        `rem_${this.clientId}`,
        (_topic, text) => this._onMqttText(text),
        () => {
          if (this.destroyed || this.transport === 'bc') return;
          this.connected = false;
          this.stageResponded = false;
          this._closeRtc();
          this.onStatusChange?.('reconnecting', { reason: 'socket-closed' });
          clearTimeout(this._reconnectTimer);
          this._reconnectTimer = setTimeout(() => this._connectMqtt((brokerIndex + 1) % RELAY_BROKERS.length), 2000);
        }
      );

      if (this.destroyed || this.transport === 'bc') {
        client.close();
        return;
      }

      this.mqtt = client;
      this.transport = 'mqtt';
      this.stageResponded = false;
      this._sendHelloLoop(brokerIndex);
    } catch {
      if (this.destroyed || this.transport === 'bc') return;
      this.connected = false;
      this.onStatusChange?.('reconnecting', { reason: 'network' });
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = setTimeout(() => this._connectMqtt(0), 2500);
    }
  }

  _sendHelloLoop(currentBrokerIdx) {
    clearInterval(this._helloTimer);
    let attempts = 0;
    const sendHello = () => {
      if (this.destroyed || !this.mqtt?.connected || this.stageResponded) {
        clearInterval(this._helloTimer);
        return;
      }
      attempts += 1;
      this.mqtt.publish(`${topicRoot(this.sessionId)}/to-stage`, { type: 'mqtt:hello', _cid: this.clientId });
      // If Stage didn't answer on this broker after 4 tries (~6s), try next broker in case Stage failed over
      if (attempts === 4) {
        clearInterval(this._helloTimer);
        this.onStatusChange?.('reconnecting', { reason: 'peer-unavailable' });
        const nextIdx = (currentBrokerIdx + 1) % RELAY_BROKERS.length;
        try { this.mqtt?.close(); } catch {}
        this._connectMqtt(nextIdx);
      }
    };
    sendHello();
    this._helloTimer = setInterval(sendHello, 1600);
  }

  async _onMqttText(text) {
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'mqtt:welcome') {
      clearInterval(this._helloTimer);
      const wasConnected = this.connected;
      this.stageResponded = true;
      this.connected = true;
      if (!wasConnected) {
        this.onStatusChange?.('connected', { transport: 'wss' });
        this._startHeartbeat();
        this._tryUpgradeWebRtc();
      }
      return;
    }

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

  _startHeartbeat() {
    clearInterval(this._pingTimer);
    this._pingTimer = setInterval(() => {
      if (this.connected && this.mqtt?.connected) {
        this.mqtt.publish(`${topicRoot(this.sessionId)}/to-stage`, { type: 'mqtt:ping', _cid: this.clientId });
      }
    }, 20000);
  }

  async _tryUpgradeWebRtc() {
    if (typeof RTCPeerConnection === 'undefined' || !this.mqtt?.connected) return;
    try {
      this._closeRtc();
      const pc = new RTCPeerConnection(RTC_CONFIG);
      this.pc = pc;
      const toStage = `${topicRoot(this.sessionId)}/to-stage`;

      const dc = pc.createDataChannel('stage', { ordered: true });
      dc.binaryType = 'arraybuffer';
      this.dc = dc;

      dc.onopen = () => {
        if (this.dc === dc && this.connected) {
          this.onStatusChange?.('connected', { transport: 'p2p' });
        }
      };
      dc.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          try { this._handleIncoming(JSON.parse(ev.data)); } catch {}
        }
      };
      dc.onclose = () => {
        if (this.dc === dc) this.dc = null;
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
    try { this.dc?.close(); } catch {}
    try { this.pc?.close(); } catch {}
    this.dc = null;
    this.pc = null;
  }

  _handleIncoming(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'asset:ready' && msg.assetId) {
      const resolvers = this.pendingAssetResolvers.get(msg.assetId);
      if (resolvers) {
        this.pendingAssetResolvers.delete(msg.assetId);
        resolvers.forEach((fn) => fn());
      }
    }
    this.onMessage?.(msg);
  }

  send(payload) {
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
      return this.mqtt.publish(`${topicRoot(this.sessionId)}/to-stage`, { ...payload, _cid: this.clientId });
    }
    return false;
  }

  async _waitBackpressure(channel) {
    if (!channel) return;
    while (channel.bufferedAmount > HIGH_WATER_MARK && this.connected) {
      await new Promise((r) => setTimeout(r, 18));
    }
  }

  _packRtcBinaryFrame(headerObj, chunkBuf) {
    const hBytes = new TextEncoder().encode(JSON.stringify(headerObj));
    const frame = new Uint8Array(4 + hBytes.length + chunkBuf.byteLength);
    new DataView(frame.buffer).setUint32(0, hBytes.length);
    frame.set(hBytes, 4);
    frame.set(new Uint8Array(chunkBuf), 4 + hBytes.length);
    return frame.buffer;
  }

  async sendAsset(assetId, blob, onProgress, { shouldPause } = {}) {
    if (!this.connected || !blob) return false;
    if (this.inflightTransfers.has(assetId)) {
      return this.inflightTransfers.get(assetId);
    }

    const transferPromise = (async () => {
      const readyPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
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
        this.send({ type: 'asset:blob', assetId, blob });
        onProgress?.(100);
        await readyPromise;
        return true;
      }

      const buf = await blob.arrayBuffer();
      const useRtc = Boolean(this.dc && this.dc.readyState === 'open');
      const chunkSize = useRtc ? CHUNK_SIZE : WSS_CHUNK_SIZE;
      const { chunks, totalChunks, totalBytes } = splitBufferIntoChunks(buf, chunkSize);

      this.send({
        type: 'asset:start',
        assetId,
        mimeType: blob.type || 'application/octet-stream',
        totalChunks,
        totalBytes,
      });

      for (let i = 0; i < totalChunks; i++) {
        if (!this.connected) throw new Error('החיבור למסך הבמה נותק במהלך ההעברה');
        // Yield cleanly to urgent live commands/transfers when running as background pre-sync
        if (typeof shouldPause === 'function') {
          while (shouldPause() && this.connected) {
            await new Promise((r) => setTimeout(r, 40));
          }
          if (!this.connected) throw new Error('החיבור למסך הבמה נותק במהלך ההעברה');
        }
        if (useRtc && this.dc && this.dc.readyState === 'open') {
          await this._waitBackpressure(this.dc);
          this.dc.send(this._packRtcBinaryFrame({ type: 'asset:chunk', assetId, index: i }, chunks[i]));
        } else {
          await this._waitBackpressure(this.mqtt);
          this.mqtt.publish(`${topicRoot(this.sessionId)}/to-stage`, {
            type: 'asset:chunk',
            _cid: this.clientId,
            assetId,
            index: i,
            b64: arrayBufferToBase64(chunks[i]),
          });
        }
        if (onProgress && (i % 2 === 0 || i === totalChunks - 1)) {
          onProgress(Math.round(((i + 1) / totalChunks) * 100));
        }
      }

      this.send({ type: 'asset:end', assetId });
      await readyPromise;
      return true;
    })().finally(() => {
      this.inflightTransfers.delete(assetId);
    });

    this.inflightTransfers.set(assetId, transferPromise);
    return transferPromise;
  }

  destroy() {
    this.destroyed = true;
    clearInterval(this._helloTimer);
    clearInterval(this._pingTimer);
    clearTimeout(this._reconnectTimer);
    this._closeRtc();
    try { this.bc?.close(); } catch {}
    try { this.mqtt?.close(); } catch {}
  }
}
