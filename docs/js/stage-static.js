import { StageHost, makeSessionCode } from './p2p.js';
import { putBlob, getObjectUrl, listBlobIds, deleteBlob, clearAllData } from './db.js';
import { classifyUrl, youtubeEmbedUrl, isFrameBlockedHost, loadStageLinks, saveStageLinks, applyLinksOp } from './links.js';
import { createLinksPanel } from './links-ui.js';

const DEFAULT_BG_URL = './assets/default-master-bg.svg';

// DOM elements
const bgImgA = document.getElementById('bgImgA');
const bgImgB = document.getElementById('bgImgB');
const visualStage = document.getElementById('visualStage');
const slideSlotA = document.getElementById('slideSlotA');
const slideSlotB = document.getElementById('slideSlotB');
const slideImgA = document.getElementById('slideImgA');
const slideImgB = document.getElementById('slideImgB');
const videoLayer = document.getElementById('videoLayer');
const stageVideo = document.getElementById('stageVideo');
const bgAudio = document.getElementById('bgAudio');
const qrOverlay = document.getElementById('qrOverlay');
const qrImage = document.getElementById('qrImage');
const qrCodeText = document.getElementById('qrCodeText');
const qrUrlText = document.getElementById('qrUrlText');
const qrStatusPill = document.getElementById('qrStatusPill');
const unlockBanner = document.getElementById('unlockBanner');
const qrMiniBtn = document.getElementById('qrMiniBtn');
const qrCard = document.getElementById('qrCard');
const linkLayer = document.getElementById('linkLayer');
const linkFrame = document.getElementById('linkFrame');
const linkFallback = document.getElementById('linkFallback');
const linkFallbackTitle = document.getElementById('linkFallbackTitle');
const linkFallbackBtn = document.getElementById('linkFallbackBtn');
const linkOpenExternal = document.getElementById('linkOpenExternal');
const linksToggleBtn = document.getElementById('linksToggleBtn');
const linksDrawer = document.getElementById('linksDrawer');
const linksCloseBtn = document.getElementById('linksCloseBtn');
const stageLinksRoot = document.getElementById('stageLinksRoot');
const stageBgInput = document.getElementById('stageBgInput');
const stageBgReset = document.getElementById('stageBgReset');
const BG_STORAGE_KEY = 'smc_stage_bg';

// Runtime state
const cachedAssetIds = new Set();
let activeBgSlot = 'A';
let currentBgUrl = DEFAULT_BG_URL;
let activeSlideSlot = 'A';
let currentSlideAssetId = null;
let currentVideoAssetId = null;
let currentAudioAssetId = null;
let fadeOutAnimFrame = null;
let duckingForVideo = false;
let videoStopTimer = null;
let linkClearTimer = null;
let cursorHideTimer = null;
let host = null;
let currentLinkUrl = null;
let qrCollapseTimer = null;

const state = {
  sessionId: '',
  showQr: true,
  stageConnected: true,
  stageAudioUnlocked: false,
  remoteCount: 0,
  masterBackgroundAssetId: null,
  bgLocked: false,
  visual: {
    type: 'idle', // 'idle' | 'image' | 'video' | 'deck'
    itemId: null,
    title: '',
    assetId: null,
    slideIndex: 0,
    slideCount: 0,
    playing: false,
    currentTime: 0,
    duration: 0,
    muted: false,
    volume: 1,
  },
  audio: {
    itemId: null,
    title: '',
    assetId: null,
    playing: false,
    volume: 0.75,
    loop: true,
    currentTime: 0,
    duration: 0,
    fadingOut: false,
    pausedByVideo: false,
  },
};

function getSessionId() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('session');
  if (fromUrl) return fromUrl.trim().toUpperCase();
  const saved = sessionStorage.getItem('static_stage_session');
  if (saved) return saved;
  const fresh = makeSessionCode();
  sessionStorage.setItem('static_stage_session', fresh);
  return fresh;
}

function renderQrCode(remoteUrl) {
  if (typeof window.qrcode !== 'function') return;
  const qr = window.qrcode(0, 'M');
  qr.addData(remoteUrl);
  qr.make();
  qrImage.src = qr.createDataURL(8, 3);
}

function broadcastState(targetConn = null) {
  const payload = {
    type: 'state:sync',
    state: {
      ...state,
      cachedAssetIds: Array.from(cachedAssetIds),
    },
  };
  if (targetConn) targetConn.send(payload);
  else host?.broadcast(payload);
}

// --- Auto-hide Cursor ---
function resetCursorTimer() {
  document.body.classList.remove('cursor-hidden');
  clearTimeout(cursorHideTimer);
  cursorHideTimer = setTimeout(() => {
    document.body.classList.add('cursor-hidden');
  }, 2000);
}
window.addEventListener('mousemove', resetCursorTimer, { passive: true });
window.addEventListener('mousedown', resetCursorTimer, { passive: true });
resetCursorTimer();

// --- Audio & Fullscreen Unlock ---
function unlockStageMedia(enterFullscreen = true) {
  if (!state.stageAudioUnlocked) {
    state.stageAudioUnlocked = true;
    unlockBanner.classList.add('hidden');
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') ctx.resume();
      }
    } catch {
      // ignore
    }
    if (state.visual.type === 'video' && state.visual.playing && stageVideo.paused) {
      stageVideo.play().catch(() => {});
    }
    if (state.audio.playing && bgAudio.paused) {
      bgAudio.play().catch(() => {});
    }
    broadcastState();
  }
  if (enterFullscreen && !document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  }
}

unlockBanner.addEventListener('click', (e) => {
  e.stopPropagation();
  unlockStageMedia(true);
});

document.addEventListener('dblclick', (e) => {
  if (e.target?.closest?.('.links-drawer')) return;
  if (!document.fullscreenElement) unlockStageMedia(true);
  else document.exitFullscreen?.().catch(() => {});
});

document.addEventListener('keydown', (e) => {
  if (e.target?.matches?.('input, textarea, select')) {
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  if (e.key === 'l' || e.key === 'L') {
    setLinksDrawer(!linksDrawer.classList.contains('open'));
  } else if (e.key === 'Escape' && linksDrawer.classList.contains('open')) {
    setLinksDrawer(false);
  } else if (e.key === 'f' || e.key === 'F') {
    if (!document.fullscreenElement) unlockStageMedia(true);
    else document.exitFullscreen?.().catch(() => {});
  } else if (e.key === 'q' || e.key === 'Q') {
    state.showQr = !state.showQr;
    qrOverlay.classList.toggle('visible', state.showQr);
    broadcastState();
  } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
    if (state.visual.type === 'deck') {
      e.preventDefault();
      host?.broadcast({ type: 'stage:slide-step', delta: 1 });
    }
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    if (state.visual.type === 'deck') {
      e.preventDefault();
      host?.broadcast({ type: 'stage:slide-step', delta: -1 });
    }
  } else if (e.key === 'Escape' && !document.fullscreenElement) {
    clearVisualToBackground();
  }
});

// --- Image Decode Helper ---
function decodeImageUrl(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(() => resolve());
      } else {
        resolve();
      }
    };
    img.onerror = () => resolve();
    img.src = url;
  });
}

// --- Smooth Master Background Crossfade ---
async function setMasterBackground(assetId) {
  state.masterBackgroundAssetId = assetId || null;
  let url = DEFAULT_BG_URL;
  if (assetId) {
    const resolved = await getObjectUrl(assetId);
    if (resolved) url = resolved;
  }
  if (url === currentBgUrl) return;
  currentBgUrl = url;
  await decodeImageUrl(url);

  const nextSlot = activeBgSlot === 'A' ? 'B' : 'A';
  const nextImg = nextSlot === 'A' ? bgImgA : bgImgB;
  const prevImg = activeBgSlot === 'A' ? bgImgA : bgImgB;

  nextImg.src = url;
  requestAnimationFrame(() => {
    nextImg.classList.add('active');
    prevImg.classList.remove('active');
    activeBgSlot = nextSlot;
  });
}

// --- Mutually Exclusive Visual Layer Stopper (Prevents overlapping video / YouTube / slides) ---
function stopAllVisuals(except = null) {
  if (except !== 'visual') {
    visualStage.classList.remove('visible');
    currentSlideAssetId = null;
  }
  if (except !== 'video') {
    clearTimeout(videoStopTimer);
    videoStopTimer = null;
    videoLayer.classList.remove('visible');
    if (stageVideo.src || !stageVideo.paused) {
      stageVideo.pause();
      stageVideo.removeAttribute('src');
      stageVideo.load();
    }
    currentVideoAssetId = null;
  }
  if (except !== 'link') {
    clearTimeout(linkClearTimer);
    linkClearTimer = null;
    linkLayer.classList.remove('visible');
    linkFallback.classList.add('hidden');
    linkOpenExternal.classList.add('hidden');
    currentLinkUrl = null;
    ytReset();
    if (linkFrame.src && linkFrame.src !== 'about:blank') {
      linkFrame.src = 'about:blank';
    }
  }
}

// --- Smooth Image / Slide Crossfade ---
async function showVisualAsset(assetId) {
  if (!assetId) return;
  stopAllVisuals('visual');
  if (assetId === currentSlideAssetId && visualStage.classList.contains('visible')) return;

  const url = await getObjectUrl(assetId);
  if (!url) return;
  await decodeImageUrl(url);
  if (state.visual.assetId !== assetId) return;

  const nextSlot = activeSlideSlot === 'A' ? 'B' : 'A';
  const nextSlotEl = nextSlot === 'A' ? slideSlotA : slideSlotB;
  const prevSlotEl = activeSlideSlot === 'A' ? slideSlotA : slideSlotB;
  const nextImgEl = nextSlot === 'A' ? slideImgA : slideImgB;

  nextImgEl.src = url;
  requestAnimationFrame(() => {
    visualStage.classList.add('visible');
    nextSlotEl.classList.add('active');
    prevSlotEl.classList.remove('active');
    activeSlideSlot = nextSlot;
    currentSlideAssetId = assetId;
  });
}

function hideVisualLayer() {
  visualStage.classList.remove('visible');
  currentSlideAssetId = null;
}

// --- YouTube sound handling ---
// Goal: YouTube links play WITH sound. If the browser blocks autoplay-with-sound we start muted and
// unmute automatically on the first gesture on the stage (or when the phone asks for it).
const GESTURE_KEY = 'smc_stage_gesture';
let gestureRemembered = false;
try { gestureRemembered = sessionStorage.getItem(GESTURE_KEY) === '1'; } catch { /* ignore */ }
let ytVolume = 100;
let ytPlayerState = null;
let ytFallbackMuted = false;
let ytWatchdog = null;
let ytTimers = [];
let ytAutoUnmuteTries = 0;
let ytHasError = false;
let ytUserMuted = false; // phone asked for mute: never auto-unmute against that

function ytIsLive() {
  return state.visual.type === 'link' && state.visual.linkKind === 'youtube';
}
function ytCommand(func, args = '') {
  try {
    linkFrame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
  } catch { /* ignore */ }
}
function ytReset() {
  clearTimeout(ytWatchdog);
  ytWatchdog = null;
  ytTimers.forEach(clearTimeout);
  ytTimers = [];
  ytPlayerState = null;
  ytFallbackMuted = false;
  ytAutoUnmuteTries = 0;
  ytHasError = false;
  ytUserMuted = false;
}
function ytUnmute() {
  if (!ytIsLive()) return;
  ytCommand('unMute');
  ytCommand('setVolume', [ytVolume]);
  state.visual.ytMuted = false;
  state.visual.ytVolume = ytVolume;
}
function ytBegin(info, url) {
  ytReset();
  ytVolume = 100;
  linkFrame.src = youtubeEmbedUrl(info, { muted: false });
  // If playback never starts (autoplay with sound blocked), restart muted; first gesture will unmute.
  ytWatchdog = setTimeout(() => {
    if (!ytIsLive() || currentLinkUrl !== url) return;
    if (!ytHasError && ytPlayerState !== null && ytPlayerState !== 1 && ytPlayerState !== 3) {
      ytFallbackMuted = true;
      ytPlayerState = null;
      linkFrame.src = youtubeEmbedUrl(info, { muted: true });
      state.visual.ytMuted = true;
      broadcastState();
    }
  }, 4500);
}
// Any real user gesture on the stage: remember it and make sure YouTube has sound.
function onStageGesture() {
  if (!gestureRemembered) {
    gestureRemembered = true;
    try { sessionStorage.setItem(GESTURE_KEY, '1'); } catch { /* ignore */ }
  }
  unlockStageMedia(false);
  if (ytIsLive() && !ytUserMuted && (state.visual.ytMuted || ytFallbackMuted)) {
    ytUnmute();
    broadcastState();
    // If the gesture left the video paused/not started (e.g. a click on the player toggles pause), start it.
    setTimeout(() => {
      if (ytIsLive() && ytPlayerState !== 1 && ytPlayerState !== 3 && ytPlayerState !== 0) ytCommand('playVideo');
    }, 600);
  }
}
// A click inside the YouTube iframe never reaches this document, but it moves focus into the frame and
// grants user activation to this page as well: treat that as a gesture.
window.addEventListener('blur', () => {
  setTimeout(() => {
    if (document.activeElement === linkFrame && ytIsLive()) onStageGesture();
  }, 0);
});
document.addEventListener('pointerdown', onStageGesture, { capture: true, passive: true });
document.addEventListener('keydown', onStageGesture, { capture: true, passive: true });

// --- Links (YouTube / web pages) ---
function hideLinkLayer() {
  clearTimeout(linkClearTimer);
  linkClearTimer = null;
  if (!linkLayer.classList.contains('visible') && !currentLinkUrl) return;
  linkLayer.classList.remove('visible');
  linkFallback.classList.add('hidden');
  linkOpenExternal.classList.add('hidden');
  currentLinkUrl = null;
  ytReset();
  linkFrame.src = 'about:blank';
}

function openExternalWindow(url) {
  // Note: 'noopener' makes window.open return null even on success, so detach manually.
  const w = window.open(url, '_blank');
  if (w) {
    try { w.opener = null; } catch {}
  }
  return Boolean(w);
}

function showLink(msg) {
  const url = String(msg.url || '');
  if (!/^https?:\/\//i.test(url)) return false;
  duckBackgroundMusic();
  // Immediately stop EVERY active visual layer (including any playing MP4 or previous YouTube)
  stopAllVisuals(null);
  const info = classifyUrl(url);
  currentLinkUrl = url;
  linkFallback.classList.add('hidden');
  linkOpenExternal.classList.add('hidden');
  let note = '';

  if (info.kind === 'youtube') {
    // Try to start WITH sound; a watchdog falls back to muted autoplay if the browser blocks it.
    ytBegin(info, url);
    linkLayer.classList.add('visible');
  } else if (info.kind === 'slides' && info.embedUrl) {
    linkFrame.src = info.embedUrl;
    linkLayer.classList.add('visible');
    linkOpenExternal.classList.remove('hidden');
  } else if (msg.mode === 'window' || isFrameBlockedHost(url)) {
    // Page refuses to be embedded: open in a separate window, or ask for one click (popup blockers).
    linkFrame.src = 'about:blank';
    linkLayer.classList.add('visible');
    if (openExternalWindow(url)) {
      linkLayer.classList.remove('visible');
      note = 'window';
    } else {
      linkFallbackTitle.textContent = msg.title || url;
      linkFallback.classList.remove('hidden');
      note = 'fallback';
    }
  } else {
    linkFrame.src = url;
    linkLayer.classList.add('visible');
    linkOpenExternal.classList.remove('hidden');
  }

  state.visual = {
    type: 'link',
    itemId: msg.itemId || null,
    title: msg.title || url,
    assetId: null,
    url,
    linkKind: info.kind,
    linkNote: note,
    slideIndex: 0,
    slideCount: 0,
    playing: info.kind === 'youtube',
    currentTime: info.start || 0,
    duration: 0,
    muted: false,
    volume: 1,
    ytMuted: false,
    ytVolume: ytVolume,
  };
  return true;
}

linkFallbackBtn.addEventListener('click', () => {
  if (currentLinkUrl) openExternalWindow(currentLinkUrl);
});
linkOpenExternal.addEventListener('click', () => {
  if (currentLinkUrl) openExternalWindow(currentLinkUrl);
});

// --- QR overlay: collapses to a small corner button once a remote is paired ---
function setQrCollapsed(collapsed) {
  clearTimeout(qrCollapseTimer);
  qrOverlay.classList.toggle('collapsed', collapsed);
  if (!collapsed && state.remoteCount > 0) {
    // Re-expanded by hand while paired: tuck it away again after a while.
    qrCollapseTimer = setTimeout(() => setQrCollapsed(true), 20000);
  }
}
qrMiniBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setQrCollapsed(false);
});
qrCard.addEventListener('click', () => {
  if (state.remoteCount > 0) setQrCollapsed(true);
});

function clearVisualToBackground() {
  stopAllVisuals(null);
  state.visual = {
    type: 'idle',
    itemId: null,
    title: '',
    assetId: null,
    slideIndex: 0,
    slideCount: 0,
    playing: false,
    currentTime: 0,
    duration: 0,
    muted: false,
    volume: 1,
  };
  broadcastState();
}

// --- Smooth Video Playback ---
function hideVideoLayer() {
  stopAllVisuals('visual');
}

async function startVideoAsset(assetId) {
  const url = await getObjectUrl(assetId);
  if (!url) return;
  await startVideoSource(assetId, url);
}

async function startVideoSource(key, url) {
  duckBackgroundMusic();
  stopAllVisuals('video');

  if (currentVideoAssetId !== key) {
    currentVideoAssetId = key;
    stageVideo.src = url;
    stageVideo.currentTime = 0;
    stageVideo.load();
  }
  stageVideo.volume = state.visual.volume;
  stageVideo.muted = state.visual.muted;

  try {
    await stageVideo.play();
    state.visual.playing = true;
    videoLayer.classList.add('visible');
  } catch {
    // Fallback to muted if browser blocked autoplay before user clicked Stage
    stageVideo.muted = true;
    state.visual.muted = true;
    stageVideo.play().catch(() => {});
    videoLayer.classList.add('visible');
  }
  broadcastState();
}

let lastVideoProg = 0;
stageVideo.addEventListener('timeupdate', () => {
  const now = Date.now();
  if (now - lastVideoProg < 350 || state.visual.type !== 'video') return;
  lastVideoProg = now;
  state.visual.currentTime = stageVideo.currentTime || 0;
  state.visual.duration = stageVideo.duration || 0;
  state.visual.playing = !stageVideo.paused;
  host?.broadcast({
    type: 'stage:video-progress',
    currentTime: state.visual.currentTime,
    duration: state.visual.duration,
    playing: state.visual.playing,
  });
});

stageVideo.addEventListener('ended', () => {
  if (state.visual.type !== 'video') return;
  clearVisualToBackground();
});

// --- Independent Background Audio Engine ---
function cancelAudioFade() {
  duckingForVideo = false;
  if (fadeOutAnimFrame) {
    clearInterval(fadeOutAnimFrame);
    fadeOutAnimFrame = null;
  }
}

const VIDEO_DUCK_MS = 1800;  // gentle fade when a video/link starts
const RESUME_FADE_MS = 1200; // gentle fade-in when the user resumes music after a video

// Ramp bgAudio volume linearly from -> to; calls done() when finished (or never if cancelled).
// Uses a timer (not requestAnimationFrame) so the fade still completes when a popup window covers the
// stage and the browser throttles/pauses animation frames.
function rampAudioVolume(from, to, durationMs, done) {
  cancelAudioFade();
  const startTime = performance.now();
  const tick = () => {
    const t = Math.min(1, (performance.now() - startTime) / durationMs);
    bgAudio.volume = Math.max(0, Math.min(1, from + (to - from) * t));
    if (t >= 1) {
      clearInterval(fadeOutAnimFrame);
      fadeOutAnimFrame = null;
      done?.();
    }
  };
  fadeOutAnimFrame = setInterval(tick, 40);
}

// keepPosition=false: classic manual "fade" (stop and rewind).
// keepPosition=true: pause where it is so the user can resume with the play button.
function startAudioFadeOut(durationMs = 3000, keepPosition = false) {
  state.audio.fadingOut = true;
  broadcastState();
  rampAudioVolume(bgAudio.volume, 0, durationMs, () => {
    duckingForVideo = false;
    bgAudio.pause();
    if (keepPosition) {
      bgAudio.volume = state.audio.volume; // restore slider level for the next resume
      state.audio.pausedByVideo = true;
    } else {
      bgAudio.currentTime = 0;
      state.audio.currentTime = 0;
    }
    state.audio.playing = false;
    state.audio.fadingOut = false;
    broadcastState();
  });
  duckingForVideo = keepPosition; // after rampAudioVolume (which clears it via cancelAudioFade)
}

// Called whenever a link or a video starts on the stage: background music fades out and pauses.
function duckBackgroundMusic() {
  if (!currentAudioAssetId || state.audio.fadingOut) return;
  if (!state.audio.playing || bgAudio.paused) return;
  startAudioFadeOut(VIDEO_DUCK_MS, true);
}

let lastAudioProg = 0;
bgAudio.addEventListener('timeupdate', () => {
  const now = Date.now();
  if (now - lastAudioProg < 450 || !currentAudioAssetId) return;
  lastAudioProg = now;
  state.audio.currentTime = bgAudio.currentTime || 0;
  state.audio.duration = bgAudio.duration || 0;
  state.audio.playing = !bgAudio.paused;
  host?.broadcast({
    type: 'stage:audio-progress',
    currentTime: state.audio.currentTime,
    duration: state.audio.duration,
    playing: state.audio.playing,
  });
});

bgAudio.addEventListener('ended', () => {
  if (!bgAudio.loop) {
    state.audio.playing = false;
    state.audio.fadingOut = false;
    state.audio.currentTime = 0;
    broadcastState();
  }
});

// --- Links store (stage = source of truth, synced to phones) ---
const linksStore = loadStageLinks();

async function openLink(msg) {
  if (!showLink(msg)) return;
  if (state.visual.linkKind === 'video') {
    // Direct video file: reuse the native video element (controls on the phone keep working).
    linkLayer.classList.remove('visible');
    state.visual.type = 'video';
    state.visual.playing = true;
    await startVideoSource(`url:${msg.url}`, msg.url);
  } else {
    broadcastState();
  }
}

function applyLinksOpAndBroadcast(op) {
  // Always answer with the current list (even when nothing changed) so the phone never waits in vain.
  if (applyLinksOp(linksStore, op)) {
    saveStageLinks(linksStore);
    linksPanel.render();
  }
  host?.broadcast({ type: 'links:sync', links: linksStore.links });
}

const linksPanel = createLinksPanel(stageLinksRoot, {
  getLinks: () => linksStore.links,
  isLive: (item) => state.visual.itemId === item.id && (state.visual.type === 'link' || state.visual.type === 'video'),
  onPlay: (item) => {
    setLinksDrawer(false);
    openLink({ itemId: item.id, title: item.title, url: item.url, mode: item.mode || 'auto' });
  },
  onOp: applyLinksOpAndBroadcast,
});

function setLinksDrawer(open) {
  linksDrawer.classList.toggle('open', open);
  linksDrawer.setAttribute('aria-hidden', String(!open));
  if (open) linksPanel.render();
}
linksToggleBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setLinksDrawer(!linksDrawer.classList.contains('open'));
});
linksCloseBtn.addEventListener('click', () => setLinksDrawer(false));

// --- Default / custom background (persisted on the stage) ---
function persistStageBackground() {
  try {
    // 'default' marks an explicit choice of the built-in background, so a reconnecting phone does not override it.
    localStorage.setItem(BG_STORAGE_KEY, state.masterBackgroundAssetId || 'default');
    state.bgLocked = true;
  } catch {
    // ignore
  }
}

stageBgInput.addEventListener('change', async () => {
  const file = stageBgInput.files?.[0];
  stageBgInput.value = '';
  if (!file || !file.type.startsWith('image/')) return;
  const prev = state.masterBackgroundAssetId;
  const assetId = `stagebg_${Date.now().toString(36)}`;
  await putBlob(assetId, file);
  cachedAssetIds.add(assetId);
  await setMasterBackground(assetId);
  persistStageBackground();
  if (prev && prev.startsWith('stagebg_') && prev !== assetId) {
    cachedAssetIds.delete(prev);
    deleteBlob(prev).catch(() => {});
  }
  broadcastState();
});

stageBgReset.addEventListener('click', async () => {
  await setMasterBackground(null);
  persistStageBackground();
  broadcastState();
});

// --- YouTube: return to the background when the video ends ---
linkFrame.addEventListener('load', () => {
  if (!ytIsLive()) return;
  const listen = () => {
    try {
      linkFrame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
    } catch { /* ignore */ }
  };
  listen();
  // Ensure sound + full volume once the player is up (skipped in muted fallback until a gesture).
  ytTimers.forEach(clearTimeout);
  ytTimers = [900, 2200].map((ms) => setTimeout(() => {
    listen();
    if (ytIsLive() && (!ytFallbackMuted || state.stageAudioUnlocked)) {
      ytUnmute();
      broadcastState();
    }
  }, ms));
});
window.addEventListener('message', (ev) => {
  let originHost = '';
  try { originHost = new URL(ev.origin).hostname; } catch { return; }
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(originHost)) return;
  let data = ev.data;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return; }
  }
  const ended = data?.event === 'onStateChange' && data.info === 0;
  const infoEnded = data?.event === 'infoDelivery' && data.info?.playerState === 0;
  if ((ended || infoEnded) && ytIsLive()) {
    clearVisualToBackground();
    return;
  }
  if (!ytIsLive()) return;
  // Track player state / playback progress / mute / volume so the phone gets full video controls.
  let changed = false;
  let progressChanged = false;
  const info = data?.info;
  if (data?.event === 'onStateChange' && typeof info === 'number') {
    ytPlayerState = info;
    const isPlaying = info === 1;
    if (state.visual.playing !== isPlaying) {
      state.visual.playing = isPlaying;
      changed = true;
    }
  }
  if (data?.event === 'infoDelivery' && info && typeof info === 'object') {
    if (typeof info.playerState === 'number') {
      ytPlayerState = info.playerState;
      const isPlaying = info.playerState === 1;
      if (state.visual.playing !== isPlaying) {
        state.visual.playing = isPlaying;
        changed = true;
      }
    }
    if (info.videoData?.errorCode) ytHasError = true;
    if (typeof info.currentTime === 'number' && Number.isFinite(info.currentTime)) {
      state.visual.currentTime = info.currentTime;
      progressChanged = true;
    }
    if (typeof info.duration === 'number' && Number.isFinite(info.duration) && info.duration > 0) {
      state.visual.duration = info.duration;
      progressChanged = true;
    }
    if (typeof info.muted === 'boolean' && state.visual.ytMuted !== info.muted) {
      state.visual.ytMuted = info.muted;
      changed = true;
    }
    if (typeof info.volume === 'number' && state.visual.ytVolume !== info.volume) {
      state.visual.ytVolume = info.volume;
      changed = true;
    }
  }
  if (ytPlayerState === 1) {
    clearTimeout(ytWatchdog);
    // Playing but muted although the stage has had a gesture: unmute (a few tries only).
    if (state.visual.ytMuted && !ytUserMuted && (state.stageAudioUnlocked || gestureRemembered) && ytAutoUnmuteTries < 3) {
      ytAutoUnmuteTries += 1;
      ytUnmute();
    }
  }
  if (progressChanged) {
    host?.broadcast({
      type: 'stage:video-progress',
      currentTime: state.visual.currentTime || 0,
      duration: state.visual.duration || 0,
      playing: Boolean(state.visual.playing),
    });
  }
  if (changed) broadcastState();
});

// --- Handle Incoming Commands from Mobile Remote ---
async function handleCommand(msg, conn) {
  switch (msg.type) {
    case 'remote:joined':
      broadcastState(conn);
      conn?.send({ type: 'links:sync', links: linksStore.links });
      break;

    case 'remote:toggle-qr':
      state.showQr = typeof msg.showQr === 'boolean' ? msg.showQr : !state.showQr;
      qrOverlay.classList.toggle('visible', state.showQr);
      broadcastState();
      break;

    case 'remote:set-background':
      await setMasterBackground(msg.assetId || null);
      persistStageBackground();
      broadcastState();
      break;

    case 'remote:go-live': {
      state.visual = {
        type: msg.visualType,
        itemId: msg.itemId,
        title: msg.title || '',
        assetId: msg.assetId,
        slideIndex: Number(msg.slideIndex) || 0,
        slideCount: Number(msg.slideCount) || 0,
        playing: msg.visualType === 'video',
        currentTime: 0,
        duration: 0,
        muted: false,
        volume: 1,
      };
      if (msg.visualType === 'image' || msg.visualType === 'deck') {
        await showVisualAsset(msg.assetId);
        broadcastState();
      } else if (msg.visualType === 'video') {
        await startVideoAsset(msg.assetId);
      }
      break;
    }

    case 'remote:open-link':
      await openLink(msg);
      break;

    case 'remote:links-op':
      applyLinksOpAndBroadcast(msg.op);
      break;

    case 'remote:links-request':
      conn?.send({ type: 'links:sync', links: linksStore.links });
      break;

    case 'remote:clear-visual':
      clearVisualToBackground();
      break;

    case 'remote:yt-control': {
      if (!ytIsLive()) break;
      if (msg.action === 'play') {
        ytCommand('playVideo');
        state.visual.playing = true;
      } else if (msg.action === 'pause') {
        ytCommand('pauseVideo');
        state.visual.playing = false;
      } else if (msg.action === 'toggle') {
        if (state.visual.playing) {
          ytCommand('pauseVideo');
          state.visual.playing = false;
        } else {
          ytCommand('playVideo');
          state.visual.playing = true;
        }
      } else if (msg.action === 'restart') {
        ytCommand('seekTo', [0, true]);
        ytCommand('playVideo');
        state.visual.currentTime = 0;
        state.visual.playing = true;
      } else if (msg.action === 'seek' && Number.isFinite(Number(msg.value))) {
        const sec = Math.max(0, Number(msg.value));
        ytCommand('seekTo', [sec, true]);
        state.visual.currentTime = sec;
      } else if (msg.action === 'unmute') {
        ytUserMuted = false;
        ytUnmute();
        ytCommand('playVideo');
      } else if (msg.action === 'mute') {
        ytUserMuted = true;
        ytCommand('mute');
        state.visual.ytMuted = true;
      } else if (msg.action === 'volume' && Number.isFinite(Number(msg.value))) {
        ytVolume = Math.max(0, Math.min(100, Math.round(Number(msg.value))));
        ytCommand('setVolume', [ytVolume]);
        state.visual.ytVolume = ytVolume;
        if (ytVolume > 0) { ytUserMuted = false; ytCommand('unMute'); state.visual.ytMuted = false; }
      }
      broadcastState();
      break;
    }

    case 'remote:reset-all': {
      stopAllVisuals(null);
      cancelAudioFade();
      bgAudio.pause();
      bgAudio.removeAttribute('src');
      currentAudioAssetId = null;
      state.audio = {
        itemId: null,
        title: '',
        assetId: null,
        playing: false,
        volume: 0.75,
        loop: true,
        currentTime: 0,
        duration: 0,
        fadingOut: false,
        pausedByVideo: false,
      };
      state.visual = {
        type: 'idle',
        itemId: null,
        title: '',
        assetId: null,
        slideIndex: 0,
        slideCount: 0,
        playing: false,
        currentTime: 0,
        duration: 0,
        muted: false,
        volume: 1,
      };
      applyLinksOp(linksStore, { op: 'clear-all' });
      saveStageLinks(linksStore);
      linksPanel.render();
      try { localStorage.removeItem(BG_STORAGE_KEY); } catch {}
      state.bgLocked = false;
      cachedAssetIds.clear();
      await clearAllData().catch(() => {});
      await setMasterBackground(null);
      host?.broadcast({ type: 'links:sync', links: linksStore.links });
      broadcastState();
      break;
    }

    case 'remote:video-control': {
      if (state.visual.type !== 'video') break;
      if (msg.action === 'play') {
        stageVideo.play().catch(() => {});
        state.visual.playing = true;
      } else if (msg.action === 'pause') {
        stageVideo.pause();
        state.visual.playing = false;
      } else if (msg.action === 'toggle') {
        if (stageVideo.paused) {
          stageVideo.play().catch(() => {});
          state.visual.playing = true;
        } else {
          stageVideo.pause();
          state.visual.playing = false;
        }
      } else if (msg.action === 'restart') {
        stageVideo.currentTime = 0;
        stageVideo.play().catch(() => {});
        state.visual.currentTime = 0;
        state.visual.playing = true;
      } else if (msg.action === 'seek' && Number.isFinite(Number(msg.value))) {
        stageVideo.currentTime = Math.max(0, Number(msg.value));
        state.visual.currentTime = stageVideo.currentTime;
      } else if (msg.action === 'mute') {
        stageVideo.muted = !stageVideo.muted;
        state.visual.muted = stageVideo.muted;
      }
      broadcastState();
      break;
    }

    case 'remote:audio-control': {
      if (msg.action === 'play-track') {
        cancelAudioFade();
        state.audio.pausedByVideo = false;
        const url = await getObjectUrl(msg.assetId);
        if (!url) break;
        currentAudioAssetId = msg.assetId;
        state.audio.itemId = msg.itemId;
        state.audio.title = msg.title || 'רצועת שמע';
        state.audio.assetId = msg.assetId;
        state.audio.fadingOut = false;
        bgAudio.src = url;
        bgAudio.loop = state.audio.loop;
        bgAudio.volume = state.audio.volume;
        bgAudio.currentTime = 0;
        bgAudio.play().catch(() => {});
        state.audio.playing = true;
      } else if (msg.action === 'toggle' && currentAudioAssetId) {
        const wasDucked = state.audio.pausedByVideo;
        cancelAudioFade();
        state.audio.fadingOut = false;
        state.audio.pausedByVideo = false;
        if (bgAudio.paused) {
          state.audio.playing = true;
          if (wasDucked) {
            bgAudio.volume = 0;
            bgAudio.play().catch(() => {});
            rampAudioVolume(0, state.audio.volume, RESUME_FADE_MS);
          } else {
            bgAudio.volume = state.audio.volume;
            bgAudio.play().catch(() => {});
          }
        } else {
          bgAudio.pause();
          state.audio.playing = false;
        }
      } else if (msg.action === 'stop') {
        cancelAudioFade();
        state.audio.pausedByVideo = false;
        bgAudio.pause();
        bgAudio.currentTime = 0;
        state.audio.playing = false;
        state.audio.fadingOut = false;
        state.audio.currentTime = 0;
      } else if (msg.action === 'fade-out' && state.audio.playing) {
        state.audio.pausedByVideo = false;
        cancelAudioFade();
        startAudioFadeOut(3000);
        return;
      } else if (msg.action === 'volume' && Number.isFinite(Number(msg.value))) {
        state.audio.volume = Math.max(0, Math.min(1, Number(msg.value)));
        if (duckingForVideo) {
          // Video-triggered fade in progress: remember the level, restored on resume; don't cancel the fade.
        } else {
          cancelAudioFade();
          state.audio.fadingOut = false;
          bgAudio.volume = state.audio.volume;
        }
      } else if (msg.action === 'loop') {
        state.audio.loop = !state.audio.loop;
        bgAudio.loop = state.audio.loop;
      }
      broadcastState();
      break;
    }
  }
}

// --- Initialize Stage ---
async function init() {
  const existingIds = await listBlobIds().catch(() => []);
  existingIds.forEach((id) => cachedAssetIds.add(id));

  const savedBg = (() => { try { return localStorage.getItem(BG_STORAGE_KEY); } catch { return null; } })();
  if (savedBg) state.bgLocked = true;
  if (savedBg && savedBg !== 'default' && existingIds.includes(savedBg)) {
    await setMasterBackground(savedBg);
  }

  state.sessionId = getSessionId();
  const url = new URL(window.location.href);
  if (url.searchParams.get('session') !== state.sessionId) {
    url.searchParams.set('session', state.sessionId);
    window.history.replaceState({}, '', url.toString());
  }

  function updateQrWithBroker(brokerIndex = 0) {
    const remoteUrl = new URL(
      `./remote.html?session=${encodeURIComponent(state.sessionId)}&b=${brokerIndex}`,
      window.location.href
    ).href;
    const shortDisplay = `${window.location.host}${new URL('./remote.html', window.location.href).pathname}`;
    qrCodeText.textContent = state.sessionId;
    qrUrlText.textContent = shortDisplay;
    renderQrCode(remoteUrl);
  }
  updateQrWithBroker(0);

  host = new StageHost(state.sessionId, {
    onStatusChange: (status, info) => {
      if (status === 'ready') {
        if (typeof info?.brokerIndex === 'number') updateQrWithBroker(info.brokerIndex);
        if (state.remoteCount === 0) {
          qrStatusPill.textContent = 'מוכן — סרקו לחיבור השלט';
        }
      } else if (status === 'reconnecting') {
        qrStatusPill.textContent = 'מתחבר מחדש...';
      }
    },
    onRemoteCountChange: (count) => {
      state.remoteCount = count;
      setQrCollapsed(count > 0);
      if (count > 0) {
        qrStatusPill.textContent = count === 1 ? '● שלט מחובר' : `● ${count} שלטים מחוברים`;
        qrStatusPill.classList.add('paired');
      } else {
        qrStatusPill.textContent = 'מוכן — סרקו לחיבור השלט';
        qrStatusPill.classList.remove('paired');
      }
      broadcastState();
    },
    onAssetReceived: async (assetId, blob) => {
      await putBlob(assetId, blob);
      cachedAssetIds.add(assetId);
      // Warm-decode images/slides in memory immediately for zero-flicker transitions
      if (blob.type.startsWith('image/')) {
        const objUrl = await getObjectUrl(assetId);
        if (objUrl) decodeImageUrl(objUrl);
      }
    },
    onCommand: handleCommand,
  });
}

init();
