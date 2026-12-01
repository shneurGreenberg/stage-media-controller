import { StageHost, makeSessionCode } from './p2p.js';
import { makeSessionSecret, formatFullCode } from './secure-channel.js';
import { contentRect, clampView, viewToTransform, transformCss, isFit, FIT_VIEW } from './zoom-view.js';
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
let bgYtFrame = document.getElementById('bgYtFrame');
const qrOverlay = document.getElementById('qrOverlay');
const qrImage = document.getElementById('qrImage');
const qrCodeText = document.getElementById('qrCodeText');
const qrUrlText = document.getElementById('qrUrlText');
const qrStatusPill = document.getElementById('qrStatusPill');
const qrRotateBtn = document.getElementById('qrRotateBtn');
const unlockBanner = document.getElementById('unlockBanner');
const qrMiniBtn = document.getElementById('qrMiniBtn');
const qrCard = document.getElementById('qrCard');
const linkLayer = document.getElementById('linkLayer');
let linkFrame = document.getElementById('linkFrame');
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
let videoPlayToken = 0;

// Background Audio Engine state (unified for Local File AND Audio-Only YouTube)
let bgmSourceType = null; // null | 'file' | 'youtube'
let currentAudioAssetId = null;
let currentAudioYtUrl = null;
let bgmYtLoaded = false;
let bgmYtPlayerState = null;
let bgmYtFallbackMuted = false;
let bgmYtWatchdog = null;
let bgmYtTimers = [];
let currentBgmLevel = 0.75; // live 0..1 level for smooth fade-out & reverse fade-in
let fadeTimer = null;
let duckingForVideo = false;
let videoStopTimer = null;
let linkClearTimer = null;
let cursorHideTimer = null;
let host = null;
let stageSecret = '';
let stateRev = 0;  // bumps on every broadcast state change; phones compare it with the heartbeat and resync if behind
let linksRev = 0;
let currentLinkUrl = null;
let qrCollapseTimer = null;

const state = {
  zoom: { ...FIT_VIEW }, // zoom of the slide on screen (mirrors the phone's pinch)
  sessionId: '',
  showQr: true,
  stageConnected: true,
  stageAudioUnlocked: false,
  remoteCount: 0,
  masterBackgroundAssetId: null,
  bgLocked: false,
  visual: {
    type: 'idle', // 'idle' | 'image' | 'video' | 'deck' | 'link'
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
    sourceType: null, // null | 'file' | 'youtube'
    assetId: null,
    url: null,
    playing: false,
    volume: 0.75,
    loop: true,
    currentTime: 0,
    duration: 0,
    fadingOut: false,
    fadingIn: false,
    pausedByVideo: false,
  },
};

const PAIR_KEY = 'smc_stage_pair';

/**
 * Session identity = 6-char code (kept across reloads, as before) + a random secret that is part of the QR link
 * and the key of the encrypted channel. Rotating ("קוד חדש") replaces both.
 */
function loadStagePair({ forceNew = false } = {}) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(PAIR_KEY) || 'null'); } catch {}
  let legacy = '';
  try { legacy = localStorage.getItem('static_stage_session') || sessionStorage.getItem('static_stage_session') || ''; } catch {}
  const fromUrl = forceNew ? '' : (new URLSearchParams(window.location.search).get('session') || '').trim().toUpperCase();
  let id = forceNew ? '' : fromUrl || (saved?.id || legacy || '').trim().toUpperCase();
  let secret = !forceNew && saved && saved.id === id && typeof saved.secret === 'string' ? saved.secret : '';
  if (!/^[A-Z0-9]{6}$/.test(id)) id = makeSessionCode();
  if (!secret) secret = makeSessionSecret();
  try {
    localStorage.setItem(PAIR_KEY, JSON.stringify({ id, secret }));
    localStorage.setItem('static_stage_session', id);
  } catch {}
  return { id, secret };
}

function renderQrCode(remoteUrl) {
  if (typeof window.qrcode !== 'function') return;
  const qr = window.qrcode(0, 'M');
  qr.addData(remoteUrl);
  qr.make();
  qrImage.src = qr.createDataURL(8, 3);
}

function broadcastState(targetConn = null) {
  if (!targetConn) stateRev += 1;
  const payload = {
    type: 'state:sync',
    state: {
      ...state,
      rev: stateRev,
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
    if (state.audio.playing) {
      if (bgmSourceType === 'file' && bgAudio.paused) {
        bgAudio.play().catch(() => {});
      } else if (bgmSourceType === 'youtube' && bgmYtLoaded) {
        bgmYtUnmuteAndPlay();
      }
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

// --- Image Decode Helper (Cached so already-decoded images swap in 0ms!) ---
const decodedImageUrls = new Set();

function decodeImageUrl(url) {
  if (!url || decodedImageUrls.has(url)) return Promise.resolve();
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    const done = () => {
      decodedImageUrls.add(url);
      resolve();
    };
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(done);
      } else {
        done();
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

// --- Fresh iframe replacement (prevents Chromium black-video-with-audio compositor reuse bug) ---
function replaceLinkFrame() {
  const fresh = document.createElement('iframe');
  fresh.id = 'linkFrame';
  fresh.className = 'link-frame';
  fresh.title = 'link';
  fresh.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
  fresh.allowFullscreen = true;
  fresh.referrerPolicy = 'strict-origin-when-cross-origin';
  fresh.addEventListener('load', onLinkFrameLoad);
  linkFrame.replaceWith(fresh);
  linkFrame = fresh;
  return fresh;
}

function replaceBgYtFrame() {
  const fresh = document.createElement('iframe');
  fresh.id = 'bgYtFrame';
  fresh.className = 'bg-yt-frame';
  fresh.title = 'background-music';
  fresh.allow = 'autoplay; encrypted-media';
  fresh.referrerPolicy = 'strict-origin-when-cross-origin';
  fresh.tabIndex = -1;
  fresh.setAttribute('aria-hidden', 'true');
  fresh.addEventListener('load', onBgYtFrameLoad);
  bgYtFrame.replaceWith(fresh);
  bgYtFrame = fresh;
  return fresh;
}

// --- Mutually Exclusive Visual Layer Stopper (Prevents overlapping video / YouTube / slides) ---
// --- Mirrored pinch zoom of the slide on screen ---
let lastZoomSeq = 0;
function slideEls() {
  return activeSlideSlot === 'A' ? { slot: slideSlotA, img: slideImgA } : { slot: slideSlotB, img: slideImgB };
}
function applyStageZoom(view, { instant = false } = {}) {
  const { slot, img } = slideEls();
  const W = slot.clientWidth || window.innerWidth;
  const H = slot.clientHeight || window.innerHeight;
  const rect = contentRect(W, H, img.naturalWidth, img.naturalHeight, img.classList.contains('cover-mode'));
  const v = clampView(view, rect, W, H);
  img.style.transformOrigin = '0 0';
  // short transition > the ~40ms update interval, so motion looks continuous despite network jitter
  img.style.transition = instant ? 'none' : 'transform 120ms linear';
  img.style.transform = isFit(v) ? '' : transformCss(viewToTransform(v, rect, W, H));
  state.zoom = v;
}
function resetStageZoom() {
  for (const img of [slideImgA, slideImgB]) {
    img.style.transition = 'none';
    img.style.transform = '';
  }
  state.zoom = { ...FIT_VIEW };
}
window.addEventListener('resize', () => { if (!isFit(state.zoom)) applyStageZoom(state.zoom, { instant: true }); });

function stopAllVisuals(except = null) {
  if (except !== 'visual') {
    resetStageZoom();
    visualStage.classList.remove('visible');
    currentSlideAssetId = null;
  }
  if (except !== 'video') {
    videoPlayToken += 1;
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

  resetStageZoom(); // a new slide always starts fitted
  nextImgEl.src = url;
  requestAnimationFrame(() => {
    visualStage.classList.add('visible');
    nextSlotEl.classList.add('active');
    prevSlotEl.classList.remove('active');
    activeSlideSlot = nextSlot;
    currentSlideAssetId = assetId;
  });
}

// --- Visual YouTube sound & playback handling ---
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
let ytUserMuted = false;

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
  // Make layer visible BEFORE mounting a fresh iframe so Chromium renders video frames from frame 1.
  linkLayer.classList.add('visible');
  const frame = replaceLinkFrame();
  frame.src = youtubeEmbedUrl(info, { muted: false });

  // Watchdog: if autoplay with sound is blocked by browser policy, reload muted; first gesture unmutes.
  ytWatchdog = setTimeout(() => {
    if (!ytIsLive() || currentLinkUrl !== url) return;
    if (!ytHasError && ytPlayerState !== 1 && ytPlayerState !== 3) {
      ytFallbackMuted = true;
      ytPlayerState = null;
      const mutedFrame = replaceLinkFrame();
      mutedFrame.src = youtubeEmbedUrl(info, { muted: true });
      state.visual.ytMuted = true;
      broadcastState();
    }
  }, 4500);
}

function onLinkFrameLoad() {
  if (!ytIsLive()) return;
  const listen = () => {
    try {
      linkFrame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'vis', channel: 'widget' }), '*');
    } catch { /* ignore */ }
  };
  listen();
  ytTimers.forEach(clearTimeout);
  ytTimers = [700, 1800].map((ms) => setTimeout(() => {
    listen();
    if (!ytIsLive()) return;
    if (!ytFallbackMuted || state.stageAudioUnlocked) {
      if (!ytUserMuted) ytUnmute();
      if (ytPlayerState !== 1 && ytPlayerState !== 3 && ytPlayerState !== 0) {
        ytCommand('playVideo');
      }
      broadcastState();
    }
  }, ms));
}
linkFrame.addEventListener('load', onLinkFrameLoad);

function onStageGesture() {
  if (!gestureRemembered) {
    gestureRemembered = true;
    try { sessionStorage.setItem(GESTURE_KEY, '1'); } catch { /* ignore */ }
  }
  unlockStageMedia(false);
  if (ytIsLive() && !ytUserMuted && (state.visual.ytMuted || ytFallbackMuted)) {
    ytUnmute();
    broadcastState();
    setTimeout(() => {
      if (ytIsLive() && ytPlayerState !== 1 && ytPlayerState !== 3 && ytPlayerState !== 0) ytCommand('playVideo');
    }, 600);
  }
  if (bgmSourceType === 'youtube' && state.audio.playing && bgmYtFallbackMuted) {
    bgmYtUnmuteAndPlay();
  }
}

window.addEventListener('blur', () => {
  setTimeout(() => {
    if (document.activeElement === linkFrame && ytIsLive()) onStageGesture();
  }, 0);
});
document.addEventListener('pointerdown', onStageGesture, { capture: true, passive: true });
document.addEventListener('keydown', onStageGesture, { capture: true, passive: true });

// --- Links (YouTube / Google Slides / web pages) ---
function openExternalWindow(url) {
  const w = window.open(url, '_blank');
  if (w) {
    try { w.opener = null; } catch {}
  }
  return Boolean(w);
}

function showLink(msg, preclassifiedInfo = null) {
  const url = String(msg.url || '');
  if (!/^https?:\/\//i.test(url)) return false;
  const info = preclassifiedInfo || classifyUrl(url);

  // Duck background music for YouTube (video/audio links), keep music flowing over Google Slides!
  if (info.kind === 'youtube' || info.kind === 'video') {
    duckBackgroundMusic();
  }

  // Stop non-link visual layers without putting about:blank into linkFrame right before navigation
  stopAllVisuals('link');
  ytReset();
  currentLinkUrl = url;
  linkFallback.classList.add('hidden');
  linkOpenExternal.classList.add('hidden');
  let note = '';

  if (info.kind === 'youtube') {
    ytBegin(info, url);
  } else if (info.kind === 'slides' && info.embedUrl) {
    linkLayer.classList.add('visible');
    const frame = replaceLinkFrame();
    frame.src = info.embedUrl;
    linkOpenExternal.classList.remove('hidden');
  } else if (msg.mode === 'window' || isFrameBlockedHost(url)) {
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
    linkLayer.classList.add('visible');
    const frame = replaceLinkFrame();
    frame.src = url;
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

function wasVisualVideoLike(vis) {
  return vis?.type === 'video' || (vis?.type === 'link' && vis?.linkKind === 'youtube');
}

function clearVisualToBackground({ resumeDuckedAudio = false } = {}) {
  const prevWasVideo = wasVisualVideoLike(state.visual);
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
  if ((resumeDuckedAudio || prevWasVideo) && (state.audio.pausedByVideo || duckingForVideo)) {
    resumeDuckedBackgroundMusic();
  } else {
    broadcastState();
  }
}

// --- Smooth Video Playback (Local Blobs + Direct MP4/WebM Links) ---
async function startVideoAsset(assetId) {
  const url = await getObjectUrl(assetId);
  if (!url) return;
  await startVideoSource(assetId, url);
}

async function startVideoSource(key, url) {
  duckBackgroundMusic();
  stopAllVisuals('video');
  const token = ++videoPlayToken;

  // Reveal videoLayer IMMEDIATELY before loading/playing so Chromium attaches video frames right away
  // (fixes the black-screen-with-audio bug when playing a video link!)
  videoLayer.classList.add('visible');

  if (currentVideoAssetId !== key || stageVideo.src !== url) {
    currentVideoAssetId = key;
    stageVideo.pause();
    stageVideo.src = url;
    stageVideo.currentTime = 0;
    stageVideo.load();
  }
  stageVideo.volume = state.visual.volume ?? 1;
  stageVideo.muted = Boolean(state.visual.muted);
  broadcastState();

  try {
    await stageVideo.play();
    if (token !== videoPlayToken) return;
    state.visual.playing = true;
    videoLayer.classList.add('visible');
  } catch (err) {
    if (token !== videoPlayToken) return;
    if (err?.name === 'AbortError') return;
    // Fallback to muted if browser blocked autoplay-with-sound before first Stage click
    stageVideo.muted = true;
    state.visual.muted = true;
    try {
      await stageVideo.play();
      if (token !== videoPlayToken) return;
      state.visual.playing = !stageVideo.paused;
    } catch {
      state.visual.playing = !stageVideo.paused;
    }
    videoLayer.classList.add('visible');
  }
  broadcastState();
}

stageVideo.addEventListener('loadeddata', () => {
  if (state.visual.type === 'video') {
    videoLayer.classList.add('visible');
  }
});

stageVideo.addEventListener('playing', () => {
  if (state.visual.type === 'video') {
    videoLayer.classList.add('visible');
    if (!state.visual.playing) {
      state.visual.playing = true;
      broadcastState();
    }
  }
});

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
  clearVisualToBackground({ resumeDuckedAudio: true });
});

// ============================================================================
// INDEPENDENT BACKGROUND AUDIO ENGINE (Local File + Audio-Only YouTube)
// ============================================================================
const VIDEO_DUCK_MS = 1800;  // smooth fade-out when a video/YouTube visual starts
const RESUME_FADE_MS = 1800; // smooth reverse fade-in when video ends and music resumes

function hasLoadedBgm() {
  return (bgmSourceType === 'file' && Boolean(currentAudioAssetId)) ||
         (bgmSourceType === 'youtube' && Boolean(currentAudioYtUrl));
}

function bgmYtCommand(func, args = '') {
  try {
    bgYtFrame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
  } catch { /* ignore */ }
}

function bgmYtReset() {
  clearTimeout(bgmYtWatchdog);
  bgmYtWatchdog = null;
  bgmYtTimers.forEach(clearTimeout);
  bgmYtTimers = [];
  bgmYtPlayerState = null;
  bgmYtFallbackMuted = false;
  bgmYtLoaded = false;
  if (bgYtFrame.src && bgYtFrame.src !== 'about:blank') {
    bgYtFrame.src = 'about:blank';
  }
}

function bgmYtUnmuteAndPlay() {
  bgmYtFallbackMuted = false;
  bgmYtCommand('unMute');
  bgmYtCommand('setVolume', [Math.round(currentBgmLevel * 100)]);
  bgmYtCommand('playVideo');
}

function bgmYtStart(url, initialVolume01 = state.audio.volume) {
  const info = classifyUrl(url);
  if (info.kind !== 'youtube') return false;
  bgmYtReset();
  currentBgmLevel = Math.max(0, Math.min(1, initialVolume01));
  const frame = replaceBgYtFrame();
  frame.src = youtubeEmbedUrl(info, { muted: false });
  bgmYtLoaded = true;

  bgmYtWatchdog = setTimeout(() => {
    if (bgmSourceType !== 'youtube' || currentAudioYtUrl !== url || !state.audio.playing) return;
    if (bgmYtPlayerState !== 1 && bgmYtPlayerState !== 3) {
      bgmYtFallbackMuted = true;
      bgmYtPlayerState = null;
      const mutedFrame = replaceBgYtFrame();
      mutedFrame.src = youtubeEmbedUrl(info, { muted: true });
      bgmYtLoaded = true;
    }
  }, 4500);
  return true;
}

function onBgYtFrameLoad() {
  if (bgmSourceType !== 'youtube' || !bgmYtLoaded) return;
  const listen = () => {
    try {
      bgYtFrame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'bgm', channel: 'widget' }), '*');
    } catch { /* ignore */ }
  };
  listen();
  bgmYtTimers.forEach(clearTimeout);
  bgmYtTimers = [700, 1700].map((ms) => setTimeout(() => {
    listen();
    if (bgmSourceType !== 'youtube' || !bgmYtLoaded) return;
    bgmYtCommand('setVolume', [Math.round(currentBgmLevel * 100)]);
    if (state.audio.playing) {
      if (!bgmYtFallbackMuted || state.stageAudioUnlocked) {
        bgmYtCommand('unMute');
      }
      if (bgmYtPlayerState !== 1 && bgmYtPlayerState !== 3) {
        bgmYtCommand('playVideo');
      }
    } else {
      bgmYtCommand('pauseVideo');
    }
  }, ms));
}
bgYtFrame.addEventListener('load', onBgYtFrameLoad);

function bgmApplyLevel(level01) {
  const clamped = Math.max(0, Math.min(1, Number(level01) || 0));
  currentBgmLevel = clamped;
  if (bgmSourceType === 'file') {
    bgAudio.volume = clamped;
  } else if (bgmSourceType === 'youtube' && bgmYtLoaded) {
    const pct = Math.round(clamped * 100);
    if (pct > 0 && !bgmYtFallbackMuted) bgmYtCommand('unMute');
    bgmYtCommand('setVolume', [pct]);
  }
}

function bgmPlayNow(startVol = state.audio.volume) {
  bgmApplyLevel(startVol);
  if (bgmSourceType === 'file') {
    bgAudio.loop = state.audio.loop;
    bgAudio.play().catch(() => {});
  } else if (bgmSourceType === 'youtube') {
    if (!bgmYtLoaded && currentAudioYtUrl) {
      bgmYtStart(currentAudioYtUrl, startVol);
    } else {
      if (!bgmYtFallbackMuted) bgmYtCommand('unMute');
      bgmYtCommand('setVolume', [Math.round(startVol * 100)]);
      bgmYtCommand('playVideo');
    }
  }
}

function bgmPauseNow() {
  if (bgmSourceType === 'file') {
    bgAudio.pause();
  } else if (bgmSourceType === 'youtube' && bgmYtLoaded) {
    bgmYtCommand('pauseVideo');
  }
}

function bgmSeekZeroNow() {
  if (bgmSourceType === 'file') {
    bgAudio.currentTime = 0;
  } else if (bgmSourceType === 'youtube' && bgmYtLoaded) {
    bgmYtCommand('seekTo', [0, true]);
  }
}

function cancelAudioFade() {
  duckingForVideo = false;
  if (fadeTimer) {
    clearInterval(fadeTimer);
    fadeTimer = null;
  }
}

function rampAudioVolume(from, to, durationMs, done) {
  cancelAudioFade();
  const startTime = performance.now();
  const tick = () => {
    const t = Math.min(1, (performance.now() - startTime) / durationMs);
    const nextLevel = Math.max(0, Math.min(1, from + (to - from) * t));
    bgmApplyLevel(nextLevel);
    if (t >= 1) {
      clearInterval(fadeTimer);
      fadeTimer = null;
      done?.();
    }
  };
  fadeTimer = setInterval(tick, 50);
}

// keepPosition=false: manual fade-out (stop and rewind).
// keepPosition=true: video-triggered duck (pause in place so it auto-fades back in when video ends).
function startAudioFadeOut(durationMs = 3000, keepPosition = false) {
  state.audio.fadingOut = true;
  state.audio.fadingIn = false;
  if (keepPosition) {
    state.audio.pausedByVideo = true;
  }
  broadcastState();
  const startLevel = bgmSourceType === 'file' ? bgAudio.volume : currentBgmLevel;
  rampAudioVolume(startLevel, 0, durationMs, () => {
    duckingForVideo = false;
    bgmPauseNow();
    if (keepPosition) {
      bgmApplyLevel(state.audio.volume); // restore target slider level for next resume
      state.audio.pausedByVideo = true;
    } else {
      bgmSeekZeroNow();
      bgmApplyLevel(state.audio.volume);
      state.audio.currentTime = 0;
      state.audio.pausedByVideo = false;
    }
    state.audio.playing = false;
    state.audio.fadingOut = false;
    state.audio.fadingIn = false;
    broadcastState();
  });
  duckingForVideo = keepPosition; // set after rampAudioVolume (which calls cancelAudioFade)
}

// Called whenever a video or YouTube visual starts on stage: background music gently fades out & pauses.
function duckBackgroundMusic() {
  if (!hasLoadedBgm()) return;
  if (duckingForVideo) return; // already ducking for video
  if (!state.audio.playing) return;
  startAudioFadeOut(VIDEO_DUCK_MS, true);
}

// Reverse of fade-out: when the video ends, smoothly fade background music BACK IN!
function resumeDuckedBackgroundMusic() {
  if (!hasLoadedBgm()) {
    state.audio.pausedByVideo = false;
    broadcastState();
    return;
  }
  const wasMidDuck = duckingForVideo;
  const startLevel = wasMidDuck ? currentBgmLevel : 0;
  cancelAudioFade();
  state.audio.fadingOut = false;
  state.audio.fadingIn = true;
  state.audio.pausedByVideo = false;
  state.audio.playing = true;

  bgmPlayNow(startLevel);
  broadcastState();

  const targetLevel = Math.max(0.02, state.audio.volume);
  rampAudioVolume(startLevel, targetLevel, RESUME_FADE_MS, () => {
    state.audio.fadingIn = false;
    broadcastState();
  });
}

let lastAudioProg = 0;
bgAudio.addEventListener('timeupdate', () => {
  const now = Date.now();
  if (now - lastAudioProg < 450 || bgmSourceType !== 'file' || !currentAudioAssetId) return;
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
  if (bgmSourceType === 'file' && !bgAudio.loop) {
    state.audio.playing = false;
    state.audio.fadingOut = false;
    state.audio.fadingIn = false;
    state.audio.currentTime = 0;
    broadcastState();
  }
});

// --- Links store (stage = source of truth, synced to phones) ---
const linksStore = loadStageLinks();

async function openLink(msg) {
  const url = String(msg.url || '');
  if (!/^https?:\/\//i.test(url)) return;
  const info = classifyUrl(url);

  if (info.kind === 'video') {
    // Direct video URL (MP4/WebM/MOV): NEVER touch linkFrame/linkLayer — go straight to <video>!
    state.visual = {
      type: 'video',
      itemId: msg.itemId || null,
      title: msg.title || url,
      assetId: null,
      url,
      linkKind: 'video',
      linkNote: '',
      slideIndex: 0,
      slideCount: 0,
      playing: true,
      currentTime: 0,
      duration: 0,
      muted: false,
      volume: 1,
    };
    await startVideoSource(`url:${url}`, url);
    return;
  }

  if (!showLink(msg, info)) return;
  broadcastState();
}

function linksPayload() {
  return { type: 'links:sync', links: linksStore.links, lrev: linksRev };
}

function broadcastLinks() {
  linksRev += 1;
  host?.broadcast(linksPayload());
}

function applyLinksOpAndBroadcast(op) {
  if (applyLinksOp(linksStore, op)) {
    saveStageLinks(linksStore);
    linksPanel.render();
  }
  broadcastLinks();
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

// --- YouTube IFrame API message router (Visual YouTube vs. Audio-Only Background YouTube) ---
function handleBgmYoutubeMessage(data) {
  if (bgmSourceType !== 'youtube' || !bgmYtLoaded) return;
  const info = data?.info;
  let ps = null;
  if (data?.event === 'onStateChange' && typeof info === 'number') ps = info;
  else if (data?.event === 'infoDelivery' && typeof info?.playerState === 'number') ps = info.playerState;

  if (ps !== null) {
    bgmYtPlayerState = ps;
    if (ps === 1) {
      clearTimeout(bgmYtWatchdog);
      if (state.audio.playing && !state.audio.fadingOut && !state.audio.fadingIn) {
        bgmYtCommand('setVolume', [Math.round(currentBgmLevel * 100)]);
      }
    } else if (ps === 0) {
      // Ended! Loop seamlessly if loop is enabled.
      if (state.audio.loop && state.audio.playing) {
        bgmYtCommand('seekTo', [0, true]);
        bgmYtCommand('playVideo');
      } else {
        state.audio.playing = false;
        state.audio.fadingOut = false;
        state.audio.fadingIn = false;
        state.audio.currentTime = 0;
        broadcastState();
      }
    }
  }

  if (data?.event === 'infoDelivery' && info && typeof info === 'object') {
    let prog = false;
    if (typeof info.currentTime === 'number' && Number.isFinite(info.currentTime)) {
      state.audio.currentTime = info.currentTime;
      prog = true;
    }
    if (typeof info.duration === 'number' && Number.isFinite(info.duration) && info.duration > 0) {
      state.audio.duration = info.duration;
      prog = true;
    }
    if (prog) {
      const now = Date.now();
      if (now - lastAudioProg >= 450) {
        lastAudioProg = now;
        host?.broadcast({
          type: 'stage:audio-progress',
          currentTime: state.audio.currentTime,
          duration: state.audio.duration,
          playing: state.audio.playing,
        });
      }
    }
  }
}

function handleVisualYoutubeMessage(data) {
  const ended = data?.event === 'onStateChange' && data.info === 0;
  const infoEnded = data?.event === 'infoDelivery' && data.info?.playerState === 0;
  if ((ended || infoEnded) && ytIsLive()) {
    clearVisualToBackground({ resumeDuckedAudio: true });
    return;
  }
  if (!ytIsLive()) return;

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
}

window.addEventListener('message', (ev) => {
  let originHost = '';
  try { originHost = new URL(ev.origin).hostname; } catch { return; }
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(originHost)) return;
  let data = ev.data;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return; }
  }
  if (ev.source && ev.source === bgYtFrame.contentWindow) {
    handleBgmYoutubeMessage(data);
  } else if (ev.source && ev.source === linkFrame.contentWindow) {
    handleVisualYoutubeMessage(data);
  } else if (data?.id === 'bgm') {
    handleBgmYoutubeMessage(data);
  } else {
    handleVisualYoutubeMessage(data);
  }
});

// --- Handle Incoming Commands from Mobile Remote ---
async function handleCommand(msg, conn) {
  switch (msg.type) {
    case 'remote:joined':
      broadcastState(conn);
      conn?.send(linksPayload());
      break;

    case 'remote:resync':
      // Phone noticed (via heartbeat revisions) that it missed an update.
      broadcastState(conn);
      conn?.send(linksPayload());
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
      if (msg.assetId !== currentSlideAssetId) resetStageZoom();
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
        broadcastState(); // Immediately confirm to remote (0ms wait for decode!)
        await showVisualAsset(msg.assetId);
      } else if (msg.visualType === 'video') {
        await startVideoAsset(msg.assetId);
      }
      break;
    }

    case 'remote:open-link':
      await openLink(msg);
      break;

    case 'remote:zoom': {
      if (!['deck', 'image'].includes(state.visual.type) || !visualStage.classList.contains('visible')) break;
      const seq = Number(msg.zseq) || 0;
      if (seq && seq <= lastZoomSeq) break; // late/duplicate frame: the newer one already won
      if (seq) lastZoomSeq = seq;
      applyStageZoom({ scale: msg.scale, cx: msg.cx, cy: msg.cy });
      if (msg.final) broadcastState(); // other phones follow too
      break;
    }

    case 'remote:links-op':
      applyLinksOpAndBroadcast(msg.op);
      break;

    case 'remote:links-request':
      conn?.send(linksPayload());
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
      bgmYtReset();
      bgAudio.pause();
      bgAudio.removeAttribute('src');
      bgmSourceType = null;
      currentAudioAssetId = null;
      currentAudioYtUrl = null;
      state.audio = {
        itemId: null,
        title: '',
        sourceType: null,
        assetId: null,
        url: null,
        playing: false,
        volume: 0.75,
        loop: true,
        currentTime: 0,
        duration: 0,
        fadingOut: false,
        fadingIn: false,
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
      broadcastLinks();
      broadcastState();
      break;
    }

    case 'remote:video-control': {
      if (state.visual.type !== 'video') break;
      videoLayer.classList.add('visible');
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
      if (msg.action === 'load-track' || msg.action === 'play-track') {
        const shouldAutoPlay = msg.action === 'play-track';
        cancelAudioFade();
        bgmYtReset();
        currentAudioYtUrl = null;
        state.audio.pausedByVideo = false;
        state.audio.fadingOut = false;
        state.audio.fadingIn = false;

        const url = await getObjectUrl(msg.assetId);
        if (!url) break;
        bgmSourceType = 'file';
        currentAudioAssetId = msg.assetId;
        state.audio.sourceType = 'file';
        state.audio.itemId = msg.itemId;
        state.audio.title = msg.title || 'מוזיקת רקע';
        state.audio.assetId = msg.assetId;
        state.audio.url = null;
        bgAudio.src = url;
        bgAudio.loop = state.audio.loop;
        bgmApplyLevel(state.audio.volume);
        bgAudio.currentTime = 0;
        state.audio.currentTime = 0;
        if (shouldAutoPlay) {
          bgAudio.play().catch(() => {});
          state.audio.playing = true;
        } else {
          bgAudio.pause();
          state.audio.playing = false;
        }
      } else if (msg.action === 'load-youtube' || msg.action === 'play-youtube') {
        const ytUrl = String(msg.url || '');
        if (classifyUrl(ytUrl).kind !== 'youtube') break;
        const shouldAutoPlay = msg.action === 'play-youtube';
        cancelAudioFade();
        bgAudio.pause();
        bgAudio.removeAttribute('src');
        currentAudioAssetId = null;
        state.audio.pausedByVideo = false;
        state.audio.fadingOut = false;
        state.audio.fadingIn = false;

        bgmSourceType = 'youtube';
        currentAudioYtUrl = ytUrl;
        state.audio.sourceType = 'youtube';
        state.audio.itemId = msg.itemId || null;
        state.audio.title = msg.title || 'מוזיקת רקע (YouTube)';
        state.audio.assetId = null;
        state.audio.url = ytUrl;
        state.audio.currentTime = 0;
        state.audio.duration = 0;
        if (shouldAutoPlay) {
          state.audio.playing = true;
          bgmYtStart(ytUrl, state.audio.volume);
        } else {
          bgmYtReset();
          state.audio.playing = false;
        }
      } else if (msg.action === 'toggle' && hasLoadedBgm()) {
        const wasDucked = state.audio.pausedByVideo || duckingForVideo;
        const isCurrentlyPlaying = state.audio.playing && !state.audio.fadingOut;
        cancelAudioFade();
        state.audio.fadingOut = false;
        state.audio.fadingIn = false;
        state.audio.pausedByVideo = false;

        if (!isCurrentlyPlaying) {
          state.audio.playing = true;
          if (wasDucked) {
            state.audio.fadingIn = true;
            bgmPlayNow(0);
            broadcastState();
            rampAudioVolume(0, state.audio.volume, RESUME_FADE_MS, () => {
              state.audio.fadingIn = false;
              broadcastState();
            });
            return;
          }
          bgmPlayNow(state.audio.volume);
        } else {
          bgmPauseNow();
          state.audio.playing = false;
        }
      } else if (msg.action === 'stop') {
        cancelAudioFade();
        state.audio.pausedByVideo = false;
        bgmPauseNow();
        bgmSeekZeroNow();
        if (bgmSourceType === 'youtube') bgmYtReset();
        state.audio.playing = false;
        state.audio.fadingOut = false;
        state.audio.fadingIn = false;
        state.audio.currentTime = 0;
      } else if (msg.action === 'fade-out' && state.audio.playing) {
        state.audio.pausedByVideo = false;
        cancelAudioFade();
        startAudioFadeOut(3000, false);
        return;
      } else if (msg.action === 'volume' && Number.isFinite(Number(msg.value))) {
        state.audio.volume = Math.max(0, Math.min(1, Number(msg.value)));
        if (duckingForVideo) {
          // Video duck fade in progress: remember target level for automatic fade-in on video end
        } else {
          cancelAudioFade();
          state.audio.fadingOut = false;
          state.audio.fadingIn = false;
          bgmApplyLevel(state.audio.volume);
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

  const pair = loadStagePair();
  state.sessionId = pair.id;
  stageSecret = pair.secret;
  syncUrlSession();
  updateQr(0);
  startHost();
}

function syncUrlSession() {
  const url = new URL(window.location.href);
  if (url.searchParams.get('session') !== state.sessionId) {
    url.searchParams.set('session', state.sessionId);
    window.history.replaceState({}, '', url.toString());
  }
}

function updateQr(brokerIndex = 0) {
  // The secret rides in the URL #fragment: never sent to any server, never in a Referer header.
  const remoteUrl = new URL(
    `./remote.html?session=${encodeURIComponent(state.sessionId)}&b=${brokerIndex}#k=${encodeURIComponent(stageSecret)}`,
    window.location.href
  ).href;
  const shortDisplay = `${window.location.host}${new URL('./remote.html', window.location.href).pathname}`;
  qrCodeText.textContent = formatFullCode(state.sessionId, stageSecret);
  qrUrlText.textContent = shortDisplay;
  renderQrCode(remoteUrl);
}

function startHost() {
  host = new StageHost(state.sessionId, {
    secret: stageSecret,
    getHeartbeat: () => ({ rev: stateRev, lrev: linksRev }),
    onStatusChange: (status, info) => {
      if (status === 'ready') {
        if (typeof info?.brokerIndex === 'number') updateQr(info.brokerIndex);
        if (state.remoteCount === 0) {
          qrStatusPill.textContent = 'מוכן — סרקו לחיבור השלט';
        } else {
          qrStatusPill.textContent = state.remoteCount === 1 ? '● שלט מחובר' : `● ${state.remoteCount} שלטים מחוברים`;
        }
      } else if (status === 'reconnecting') {
        qrStatusPill.textContent = 'מתחבר מחדש...';
      } else if (status === 'error') {
        qrStatusPill.textContent = 'שגיאת הצפנה — פתחו דרך https';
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
      if (blob.type.startsWith('image/')) {
        const objUrl = await getObjectUrl(assetId);
        if (objUrl) decodeImageUrl(objUrl);
      }
    },
    onCommand: handleCommand,
  });
}

// --- New session ("קוד חדש"): new 6-char code + new secret; the old QR/phones stop working. Two taps to avoid accidents. ---
let rotateArmTimer = null;
function disarmRotate() {
  clearTimeout(rotateArmTimer);
  qrRotateBtn.classList.remove('armed');
  qrRotateBtn.textContent = 'קוד חדש';
}
async function rotateSession() {
  disarmRotate();
  host?.broadcast({ type: 'stage:session-ended' });
  await new Promise((r) => setTimeout(r, 600)); // let the notice leave before the old channel is torn down
  try { host?.destroy(); } catch {}
  host = null;
  const pair = loadStagePair({ forceNew: true });
  state.sessionId = pair.id;
  stageSecret = pair.secret;
  state.remoteCount = 0;
  qrStatusPill.textContent = 'מוכן — סרקו לחיבור השלט';
  qrStatusPill.classList.remove('paired');
  syncUrlSession();
  updateQr(0);
  setQrCollapsed(false);
  qrOverlay.classList.add('visible');
  state.showQr = true;
  startHost();
}
qrRotateBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!qrRotateBtn.classList.contains('armed')) {
    qrRotateBtn.classList.add('armed');
    qrRotateBtn.textContent = '⚠ לחצו שוב: ינתקו כל השלטים';
    rotateArmTimer = setTimeout(disarmRotate, 6000);
    return;
  }
  rotateSession();
});

init();
