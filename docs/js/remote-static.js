import {
  loadLibrary,
  saveLibrary,
  putBlob,
  getBlob,
  deleteBlob,
  getObjectUrl,
  makeId,
  clearAllData,
  createEmptyLibrary,
} from './db.js';
import { convertPresentationFile, createThumbnailBlob, optimizeImageForStage } from './client-converter.js';
import { RemoteClient } from './p2p.js';
import { parsePairInput } from './secure-channel.js';
import { createZoomGesture, contentRect, viewToTransform, transformCss, isFit, FIT_VIEW } from './zoom-view.js';
import { loadLinksCache, saveLinksCache, hostOf, normalizeUrl, classifyUrl } from './links.js';
import { attachThumb } from './link-thumbs.js';
import {
  ITEM_TYPES,
  makeUnifiedKey,
  buildUnifiedList,
  reorderUnifiedKeys,
  prependToOrder,
  removeFromOrder,
} from './library-model.js';
import { buildPresyncQueue } from './presync-queue.js';
import { attachSwipeDelete, closeAnyOpenSwipe } from './swipe-delete.js';
import { attachLongPressDrag } from './drag-reorder.js';
import { svgIcon } from './icons.js';

// Hydrate all static SVG icon placeholders declared in remote.html
function hydrateStaticIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    const name = el.dataset.icon;
    const size = Number(el.dataset.size) || 16;
    el.innerHTML = svgIcon(name, size);
  });
}

// --- DOM References ---
const connBadge = document.getElementById('connBadge');
const connIcon = document.getElementById('connIcon');
const connNotice = document.getElementById('connNotice');
const sessionBadge = document.getElementById('sessionBadge');
const qrToggleBtn = document.getElementById('qrToggleBtn');
const qrToggleLabel = document.getElementById('qrToggleLabel');
const bgQuickBtn = document.getElementById('bgQuickBtn');
const settingsBtn = document.getElementById('settingsBtn');
const pairPrompt = document.getElementById('pairPrompt');
const pairForm = document.getElementById('pairForm');
const pairCodeInput = document.getElementById('pairCodeInput');
const pairError = document.getElementById('pairError');
const controllerMain = document.getElementById('controllerMain');
const stageUnlockWarn = document.getElementById('stageUnlockWarn');
const transferBanner = document.getElementById('transferBanner');
const transferProgressFill = document.getElementById('transferProgressFill');
const transferProgressText = document.getElementById('transferProgressText');

// Live Program & Master Background Controls (Inside Pinned Top Dock)
const liveCard = document.getElementById('liveCard');
const liveBadge = document.getElementById('liveBadge');
const liveBadgeText = document.getElementById('liveBadgeText');
const liveTitle = document.getElementById('liveTitle');
const quickAddBgBtn = document.getElementById('quickAddBgBtn');
const quickAddBgLabel = document.getElementById('quickAddBgLabel');
const clearToBgBtn = document.getElementById('clearToBgBtn');
const liveDeckControls = document.getElementById('liveDeckControls');
const liveSlideCounter = document.getElementById('liveSlideCounter');
const liveSlideThumb = document.getElementById('liveSlideThumb');
const zoomResetBtn = document.getElementById('zoomResetBtn');
const nextSlideThumb = document.getElementById('nextSlideThumb');
const nextSlideEnd = document.getElementById('nextSlideEnd');
const liveSpeakerNotes = document.getElementById('liveSpeakerNotes');
const liveSpeakerNotesText = document.getElementById('liveSpeakerNotesText');
const livePrevSlideBtn = document.getElementById('livePrevSlideBtn');
const liveNextSlideBtn = document.getElementById('liveNextSlideBtn');
const openLiveDeckPreviewBtn = document.getElementById('openLiveDeckPreviewBtn');

// Unified Video + YouTube Controls DOM
const liveVideoControls = document.getElementById('liveVideoControls');
const videoTimeCurrent = document.getElementById('videoTimeCurrent');
const videoTimeDuration = document.getElementById('videoTimeDuration');
const videoSeekSlider = document.getElementById('videoSeekSlider');
const videoPlayPauseBtn = document.getElementById('videoPlayPauseBtn');
const videoPlayIcon = document.getElementById('videoPlayIcon');
const videoPlayLabel = document.getElementById('videoPlayLabel');
const videoRestartBtn = document.getElementById('videoRestartBtn');
const videoMuteBtn = document.getElementById('videoMuteBtn');
const videoMuteIcon = document.getElementById('videoMuteIcon');
const liveVideoVolRow = document.getElementById('liveVideoVolRow');
const ytVolumeSlider = document.getElementById('ytVolumeSlider');
const ytVolumePct = document.getElementById('ytVolumePct');

// Integrated Pinned Background Music Strip DOM
const musicStrip = document.getElementById('musicStrip');
const musicEmptyState = document.getElementById('musicEmptyState');
const musicPlayerState = document.getElementById('musicPlayerState');
const quickAddAudioBtn = document.getElementById('quickAddAudioBtn');
const quickChangeAudioBtn = document.getElementById('quickChangeAudioBtn');
const musicEq = document.getElementById('musicEq');
const audioTrackTitle = document.getElementById('audioTrackTitle');
const audioSourceTag = document.getElementById('audioSourceTag');
const audioTrackMeta = document.getElementById('audioTrackMeta');
const audioPlayPauseBtn = document.getElementById('audioPlayPauseBtn');
const audioPlayIcon = document.getElementById('audioPlayIcon');
const audioFadeBtn = document.getElementById('audioFadeBtn');
const audioLoopBtn = document.getElementById('audioLoopBtn');
const audioStopBtn = document.getElementById('audioStopBtn');
const audioVolumeSlider = document.getElementById('audioVolumeSlider');
const audioVolumePct = document.getElementById('audioVolumePct');

// Preview Panel DOM
const previewPanel = document.getElementById('previewPanel');
const previewTitle = document.getElementById('previewTitle');
const closePreviewBtn = document.getElementById('closePreviewBtn');
const previewStageBox = document.getElementById('previewStageBox');
const previewImage = document.getElementById('previewImage');
const previewVideo = document.getElementById('previewVideo');
const previewLoader = document.getElementById('previewLoader');
const previewSlideIndicator = document.getElementById('previewSlideIndicator');
const previewIsLiveTag = document.getElementById('previewIsLiveTag');
const previewSpeakerNotes = document.getElementById('previewSpeakerNotes');
const previewSpeakerNotesText = document.getElementById('previewSpeakerNotesText');
const previewDeckTools = document.getElementById('previewDeckTools');
const previewPrevBtn = document.getElementById('previewPrevBtn');
const previewNextBtn = document.getElementById('previewNextBtn');
const previewThumbStrip = document.getElementById('previewThumbStrip');
const goLiveBtn = document.getElementById('goLiveBtn');
const goLiveLabel = document.getElementById('goLiveLabel');

// Unified List DOM
const openAddSheetBtn = document.getElementById('openAddSheetBtn');
const listTotalCount = document.getElementById('listTotalCount');
const presyncBadge = document.getElementById('presyncBadge');
const unifiedListEl = document.getElementById('unifiedList');

// Bottom Sheet Views
const addSheetBackdrop = document.getElementById('addSheetBackdrop');
const addSheetTitle = document.getElementById('addSheetTitle');
const closeAddSheetBtn = document.getElementById('closeAddSheetBtn');
const addPickerView = document.getElementById('addPickerView');
const linkFormView = document.getElementById('linkFormView');
const linkUrlInput = document.getElementById('linkUrlInput');
const linkTitleInput = document.getElementById('linkTitleInput');
const linkWindowCheck = document.getElementById('linkWindowCheck');
const linkFormBackBtn = document.getElementById('linkFormBackBtn');
const renameFormView = document.getElementById('renameFormView');
const renameInput = document.getElementById('renameInput');
const renameCancelBtn = document.getElementById('renameCancelBtn');

// Unified Background & Background Music Manager Sheet Views
const bgAudioManagerView = document.getElementById('bgAudioManagerView');
const tabBgBtn = document.getElementById('tabBgBtn');
const tabAudioBtn = document.getElementById('tabAudioBtn');
const bgPickerView = document.getElementById('bgPickerView');
const bgUploadNewBtn = document.getElementById('bgUploadNewBtn');
const bgRestoreDefaultBtn = document.getElementById('bgRestoreDefaultBtn');
const bgPickerList = document.getElementById('bgPickerList');
const audioPickerView = document.getElementById('audioPickerView');
const audioUploadNewBtn = document.getElementById('audioUploadNewBtn');
const audioAddYtToggleBtn = document.getElementById('audioAddYtToggleBtn');
const ytAudioForm = document.getElementById('ytAudioForm');
const ytAudioUrlInput = document.getElementById('ytAudioUrlInput');
const ytAudioTitleInput = document.getElementById('ytAudioTitleInput');
const ytAudioCancelBtn = document.getElementById('ytAudioCancelBtn');
const audioPickerList = document.getElementById('audioPickerList');

const settingsView = document.getElementById('settingsView');
const switchSessionBtn = document.getElementById('switchSessionBtn');
const resetAllBtn = document.getElementById('resetAllBtn');
const resetAllConfirm = document.getElementById('resetAllConfirm');
const resetAllYesBtn = document.getElementById('resetAllYesBtn');
const resetAllNoBtn = document.getElementById('resetAllNoBtn');
const fileUploadInput = document.getElementById('fileUploadInput');

const toastEl = document.getElementById('toast');

// --- App State ---
let sessionId = null;
let brokerIndex = 0;
let client = null;
let library = createEmptyLibrary();
let stageState = null;
let links = loadLinksCache();
let initialSyncPending = false;
let linksOpTimer = null;
const stageCachedAssets = new Set();

// Background auto-upload state (Starts immediately on add; ALWAYS yields 100% to live user commands!)
let presyncRunning = false;
let presyncRerunRequested = false;
let presyncGeneration = 0;
let presyncDelayTimer = null;
const activeTileProgress = new Map(); // itemId -> { pct, text }

let preview = null;
let renderedPreviewDeckId = null;
let renderedPreviewSlideCount = 0;

let pendingUploadKind = null;
let renamingEntry = null;
let lastListStructureSig = '';
let currentVisibleEntries = [];

let isScrubbingVideo = false;
let isDraggingVolume = false;
let isDraggingYtVolume = false;
let toastTimer = null;

// --- Helpers ---
function setIconIfChanged(el, iconName, size = 15) {
  if (!el) return;
  const key = `${iconName}:${size}`;
  if (el.dataset.icKey === key) return;
  el.dataset.icKey = key;
  el.innerHTML = svgIcon(iconName, size);
}

/** Apply an instant 0ms optimistic state update on the phone before Stage's authoritative sync returns. */
function applyOptimisticState(mutator) {
  if (!stageState) return;
  mutator(stageState);
  renderStageState();
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2600);
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function baseName(fileName) {
  return String(fileName || 'קובץ').replace(/\.[^.]+$/, '');
}

function setProgress(visible, pct = 0, text = '') {
  transferBanner.classList.toggle('hidden', !visible);
  if (visible) {
    transferProgressFill.style.width = `${Math.max(4, Math.min(100, pct))}%`;
    transferProgressText.textContent = text;
  } else {
    transferProgressFill.style.width = '0%';
  }
}

function isLiveYoutube() {
  return stageState?.visual?.type === 'link' && stageState?.visual?.linkKind === 'youtube' && !stageState?.visual?.linkNote;
}

function getActiveAudioItem() {
  if (!library.audios?.length) return null;
  return library.audios.find((a) => a.id === library.activeAudioId) || library.audios[0];
}

// --- Live Per-Tile Upload Progress Updater (Zero list rebuild!) ---
function setTileUploadProgress(itemId, pct, text = '') {
  if (!itemId) return;
  if (pct === null || pct === undefined) {
    activeTileProgress.delete(itemId);
  } else {
    activeTileProgress.set(itemId, { pct: Math.max(0, Math.min(100, Math.round(pct))), text });
  }
  const row = unifiedListEl.querySelector(`.swipe-item[data-id="${CSS.escape(itemId)}"]`);
  if (!row) return;
  const bar = row.querySelector('.row-upload-bar');
  const fill = row.querySelector('.row-upload-fill');
  const pill = row.querySelector('.row-upload-pill');
  const entry = activeTileProgress.get(itemId);
  if (entry) {
    row.classList.add('is-uploading');
    if (bar) bar.classList.remove('hidden');
    if (fill) fill.style.width = `${Math.max(4, entry.pct)}%`;
    if (pill) {
      pill.classList.remove('hidden');
      pill.textContent = entry.text || `מעלה ${entry.pct}%`;
    }
  } else {
    row.classList.remove('is-uploading');
    if (bar) bar.classList.add('hidden');
    if (fill) fill.style.width = '0%';
    if (pill) pill.classList.add('hidden');
  }
}

function clearAllTileUploadProgress() {
  for (const id of Array.from(activeTileProgress.keys())) {
    setTileUploadProgress(id, null);
  }
}

// --- Asset Transfer (Urgent Live + Preemptible Auto-Upload with Live Real-Time Progress) ---
async function ensureAssetOnStage(
  assetId,
  label = 'קובץ',
  showProgress = true,
  { urgent = true, optimizeIfHeavyImage = false, onChunkProgress = null, itemId = null } = {}
) {
  if (!client || !client.connected) {
    if (showProgress) showToast('מסך הבמה לא מחובר כרגע');
    return false;
  }
  if (!assetId || stageCachedAssets.has(assetId)) return true;

  let blob = await getBlob(assetId);
  if (!blob) {
    if (showProgress) showToast('הקובץ לא נמצא בזיכרון המכשיר');
    return false;
  }

  // Auto-optimize previously stored oversized background/image blobs on the fly so switching is fast!
  if (optimizeIfHeavyImage && blob.type?.startsWith('image/') && blob.size > 450 * 1024) {
    const slim = await optimizeImageForStage(blob);
    if (slim && slim !== blob && slim.size < blob.size) {
      blob = slim;
      await putBlob(assetId, slim).catch(() => {});
    }
  }

  const shouldShowTopBar = showProgress && blob.size > 24 * 1024;
  if (shouldShowTopBar) setProgress(true, 4, `מעלה ${label} למסך (0%)...`);
  if (itemId && urgent) setTileUploadProgress(itemId, 4, `מעלה 0%`);

  try {
    const sent = await client.sendAsset(
      assetId,
      blob,
      (pct) => {
        if (shouldShowTopBar) setProgress(true, pct, `מעלה ${label} למסך (${pct}%)...`);
        if (itemId && urgent) setTileUploadProgress(itemId, pct, `מעלה ${pct}%`);
        onChunkProgress?.(pct);
      },
      { priority: urgent ? 'urgent' : 'background' }
    );
    if (!sent) return false; // Preempted cleanly by an urgent user request
    stageCachedAssets.add(assetId);
    if (itemId && urgent) setTileUploadProgress(itemId, null);
    updateRowStatesOnly();
    return true;
  } catch (err) {
    if (itemId && urgent) setTileUploadProgress(itemId, null);
    if (showProgress) showToast(err.message || 'שגיאה בהעברת הקובץ למסך');
    return false;
  } finally {
    if (shouldShowTopBar) setProgress(false);
  }
}

function pretransferAdjacentSlides(deck, slideIndex) {
  if (!deck?.slides?.length || !client?.connected) return;
  const neighbors = [slideIndex + 1, slideIndex - 1];
  setTimeout(async () => {
    for (const idx of neighbors) {
      if (idx < 0 || idx >= deck.slides.length) continue;
      if (!client?.connected || client.isUserBusy()) return;
      const assetId = deck.slides[idx].assetId;
      if (!stageCachedAssets.has(assetId)) {
        await ensureAssetOnStage(assetId, 'שקף', false, { urgent: false });
      }
    }
  }, 900);
}

// --- Immediate Auto-Upload Pre-Sync (Starts right after adding; ALWAYS yields instantly to live clicks!) ---
function setPresyncStatus(text, isDone = false) {
  if (!text) {
    presyncBadge.classList.add('hidden');
    return;
  }
  presyncBadge.classList.remove('hidden');
  presyncBadge.classList.toggle('is-done', isDone);
  presyncBadge.innerHTML = `${svgIcon(isDone ? 'check' : 'cloudCheck', 12)}<span>${text}</span>`;
}

function schedulePresync(idleDelayMs = 400) {
  if (!client?.connected) return;
  clearTimeout(presyncDelayTimer);
  if (presyncRunning) {
    presyncRerunRequested = true;
    return;
  }
  presyncDelayTimer = setTimeout(() => {
    presyncDelayTimer = null;
    if (!client?.connected) return;
    if (client.isUserBusy()) {
      schedulePresync(1200);
      return;
    }
    runPresyncLoop();
  }, idleDelayMs);
}

function computeDeckSyncProgress(deckId, activeAssetPct = 0) {
  const deck = library.decks.find((d) => d.id === deckId);
  if (!deck?.slides?.length) return { pct: Math.round(activeAssetPct), synced: 0, total: 1 };
  const total = deck.slides.length;
  let synced = 0;
  for (const s of deck.slides) {
    if (stageCachedAssets.has(s.assetId)) synced += 1;
  }
  const pct = Math.min(99, Math.round(((synced + activeAssetPct / 100) / total) * 100));
  return { pct, synced, total };
}

async function preloadActiveBgmOnStageIfIdle() {
  if (!client?.connected) return;
  const activeAud = getActiveAudioItem();
  if (!activeAud) return;
  const stageHasAudio = Boolean(stageState?.audio?.assetId || stageState?.audio?.url);
  if (stageHasAudio) return;

  if (activeAud.kind === 'youtube' && activeAud.url) {
    client.send(
      {
        type: 'remote:audio-control',
        action: 'load-youtube',
        itemId: activeAud.id,
        title: activeAud.title,
        url: activeAud.url,
      },
      { isBackground: true }
    );
  } else if (activeAud.assetId && stageCachedAssets.has(activeAud.assetId)) {
    client.send(
      {
        type: 'remote:audio-control',
        action: 'load-track',
        itemId: activeAud.id,
        title: activeAud.title,
        assetId: activeAud.assetId,
      },
      { isBackground: true }
    );
  }
}

async function runPresyncLoop() {
  if (presyncRunning || !client?.connected) return;
  presyncRunning = true;
  const myGen = ++presyncGeneration;
  let wasPreempted = false;

  try {
    do {
      presyncRerunRequested = false;
      const queue = buildPresyncQueue(library, links, stageCachedAssets);
      if (queue.length === 0) {
        clearAllTileUploadProgress();
        await preloadActiveBgmOnStageIfIdle();
        const hasAnyLocal =
          library.audios.some((a) => a.kind !== 'youtube') ||
          library.backgrounds.length > 0 ||
          library.images.length > 0 ||
          library.videos.length > 0 ||
          library.decks.length > 0;
        setPresyncStatus(hasAnyLocal ? 'מוכן במסך' : '', true);
        break;
      }

      const total = queue.length;
      let done = 0;

      for (const task of queue) {
        if (!client?.connected || myGen !== presyncGeneration) break;
        if (stageCachedAssets.has(task.assetId)) {
          done += 1;
          continue;
        }
        if (client.isUserBusy()) {
          wasPreempted = true;
          break;
        }

        const updateLiveTaskUi = (chunkPct) => {
          const overallPct = Math.round(((done + chunkPct / 100) / total) * 100);
          setPresyncStatus(`מעלה למסך · ${overallPct}% (${done + 1}/${total})`, false);
          if (task.kind === 'deck' && task.itemId) {
            const dp = computeDeckSyncProgress(task.itemId, chunkPct);
            setTileUploadProgress(task.itemId, dp.pct, `מעלה ${dp.pct}% (${Math.min(dp.synced + 1, dp.total)}/${dp.total})`);
          } else if (task.itemId && (task.kind === 'image' || task.kind === 'video')) {
            setTileUploadProgress(task.itemId, chunkPct, `מעלה ${chunkPct}%`);
          }
        };

        updateLiveTaskUi(2);
        const ok = await ensureAssetOnStage(task.assetId, task.label, false, {
          urgent: false,
          optimizeIfHeavyImage: task.kind === 'background' || task.kind === 'image',
          onChunkProgress: updateLiveTaskUi,
        });
        if (!ok) {
          if (task.itemId) setTileUploadProgress(task.itemId, null);
          wasPreempted = true;
          break;
        }
        done += 1;
        if (task.kind === 'deck' && task.itemId) {
          const dp = computeDeckSyncProgress(task.itemId, 0);
          if (dp.synced >= dp.total) setTileUploadProgress(task.itemId, null);
          else setTileUploadProgress(task.itemId, Math.round((dp.synced / dp.total) * 100), `מעלה ${Math.round((dp.synced / dp.total) * 100)}% (${dp.synced}/${dp.total})`);
        } else if (task.itemId) {
          setTileUploadProgress(task.itemId, null);
        }

        if (task.kind === 'audio' && task.itemId === getActiveAudioItem()?.id) {
          await preloadActiveBgmOnStageIfIdle();
        }
        if (task.kind === 'background' && task.itemId === library.activeBackgroundId && stageState && !stageState.bgLocked) {
          client.send({ type: 'remote:set-background', assetId: task.assetId }, { isBackground: true });
        }
        if (presyncRerunRequested) break;
        await new Promise((r) => setTimeout(r, 90));
      }

      if (!wasPreempted && !presyncRerunRequested && client?.connected && myGen === presyncGeneration) {
        clearAllTileUploadProgress();
        const remaining = buildPresyncQueue(library, links, stageCachedAssets);
        if (remaining.length === 0) {
          await preloadActiveBgmOnStageIfIdle();
          setPresyncStatus('כל הקבצים מוכנים במסך', true);
        }
      }
    } while (!wasPreempted && presyncRerunRequested && client?.connected && myGen === presyncGeneration);
  } finally {
    presyncRunning = false;
    if (wasPreempted && client?.connected && myGen === presyncGeneration) {
      clearAllTileUploadProgress();
      setPresyncStatus('');
      schedulePresync(2400);
    }
  }
}

// --- Connection (Interactive Wi-Fi + Session Code Pill — tap OR pull-to-refresh to reconnect!) ---
function setConnectionUI(mode, noticeText = '') {
  connBadge.className = `conn-chip is-${mode}`;
  if (mode === 'online') {
    connIcon.innerHTML = svgIcon('wifi', 15);
    connBadge.setAttribute('aria-label', 'מחובר למסך — הקש לרענון חיבור');
    connBadge.title = 'מחובר למסך · הקש לרענון חיבור';
  } else if (mode === 'connecting') {
    connIcon.innerHTML = svgIcon('wifi', 15);
    connBadge.setAttribute('aria-label', 'מתחבר למסך — הקש לרענון');
    connBadge.title = 'מתחבר למסך · הקש לרענון';
  } else {
    connIcon.innerHTML = svgIcon('wifiOff', 15);
    connBadge.setAttribute('aria-label', 'מנותק מהמסך — הקש לחיבור מחדש');
    connBadge.title = 'מנותק · הקש לחיבור מחדש';
  }
  if (noticeText) {
    connNotice.textContent = noticeText;
    connNotice.classList.remove('hidden');
  } else {
    connNotice.classList.add('hidden');
  }
}

function forceRefreshConnection() {
  if (!sessionId || !client) return;
  clearTimeout(linksOpTimer);
  clearTimeout(presyncDelayTimer);
  presyncGeneration += 1;
  clearAllTileUploadProgress();
  connBadge.classList.add('is-refreshing');
  setTimeout(() => connBadge.classList.remove('is-refreshing'), 750);
  showToast('מרענן חיבור ומסנכרן למסך...');
  client.forceReconnect();
}

connBadge.addEventListener('click', () => forceRefreshConnection());
connBadge.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    forceRefreshConnection();
  }
});

const LAST_SESSION_KEY = 'smc_last_session';
const LAST_SECRET_KEY = 'smc_last_secret';
let remoteSecret = '';
let seenStateRev = -1;
let seenLinksRev = -1;
let lastResyncAt = 0;

function showPairPrompt(message = '') {
  try { client?.destroy(); } catch {}
  client = null;
  sessionId = null;
  remoteSecret = '';
  sessionBadge.textContent = '------';
  setConnectionUI('offline', '');
  controllerMain.classList.add('hidden');
  pairPrompt.classList.remove('hidden');
  if (message) {
    pairError.textContent = message;
    pairError.classList.remove('hidden');
  } else {
    pairError.classList.add('hidden');
  }
}

function forgetSavedSession() {
  try { localStorage.removeItem(LAST_SESSION_KEY); localStorage.removeItem(LAST_SECRET_KEY); } catch {}
  const url = new URL(window.location.href);
  url.searchParams.delete('session');
  url.searchParams.delete('b');
  url.hash = '';
  window.history.replaceState({}, '', url.toString());
}

function connectToSession(code, secret, prefBroker = 0) {
  if (client) {
    try { client.destroy(); } catch {}
    client = null;
  }
  sessionId = code.trim().toUpperCase();
  remoteSecret = secret;
  seenStateRev = -1;
  seenLinksRev = -1;
  brokerIndex = Number.isInteger(Number(prefBroker)) ? Number(prefBroker) : 0;
  try {
    localStorage.setItem(LAST_SESSION_KEY, sessionId);
    localStorage.setItem(LAST_SECRET_KEY, secret);
  } catch {}
  sessionBadge.textContent = sessionId;
  pairPrompt.classList.add('hidden');
  pairError.classList.add('hidden');
  controllerMain.classList.remove('hidden');

  // Never leave the secret sitting in the address bar / history.
  const url = new URL(window.location.href);
  url.searchParams.set('session', sessionId);
  url.hash = '';
  window.history.replaceState({}, '', url.toString());

  client = new RemoteClient(sessionId, {
    brokerIndex,
    secret,
    onStatusChange: (status, detail) => {
      if (status === 'connected') {
        setConnectionUI('online', '');
        initialSyncPending = true;
        client.send({ type: 'remote:links-request' });
      } else if (status === 'reconnecting') {
        const reasons = {
          'peer-unavailable': 'מחפש את מסך הבמה — ודאו שדף המסך פתוח ושהקוד נכון',
          timeout: 'החיבור מתעכב, עובר לשרת חלופי...',
          network: 'אין חיבור לרשת, מנסה שוב...',
          'socket-closed': 'החיבור נותק, מתחבר מחדש...',
        };
        setConnectionUI('offline', reasons[detail?.reason] || 'מתחבר מחדש למסך הבמה...');
      } else if (status === 'cmd-failed') {
        showToast('הפעולה לא הגיעה למסך — נסו שוב כשהחיבור חוזר');
      } else if (status === 'auth-required') {
        forgetSavedSession();
        showPairPrompt('⚠ חסר קוד אבטחה. סרקו שוב את ה-QR מהמסך, או הזינו את הקוד המלא (14 תווים).');
      } else {
        setConnectionUI('connecting', 'מתחבר למסך הבמה...');
      }
    },
    onMessage: (msg) => {
      if (msg.type === 'stage:session-ended') {
        forgetSavedSession();
        showPairPrompt('⚠ מסך הבמה החליף קוד חיבור. סרקו את ה-QR החדש או הזינו את הקוד המלא.');
        return;
      }
      if (msg.type === 'stage:hb') {
        // Anti-entropy: the stage tells us its state/links revisions every few seconds; if we are behind, pull.
        const behind =
          (typeof msg.rev === 'number' && msg.rev !== seenStateRev) ||
          (typeof msg.lrev === 'number' && msg.lrev !== seenLinksRev);
        if (behind && Date.now() - lastResyncAt > 4000) {
          lastResyncAt = Date.now();
          client?.send({ type: 'remote:resync' });
        }
        return;
      }
      if (msg.type === 'links:sync' && Array.isArray(msg.links)) {
        if (typeof msg.lrev === 'number') seenLinksRev = msg.lrev;
        clearTimeout(linksOpTimer);
        links = msg.links;
        saveLinksCache(links);
        renderUnifiedList();
      } else if (msg.type === 'stage:slide-step' && stageState?.visual?.type === 'deck') {
        const deck = library.decks.find((d) => d.id === stageState.visual.itemId);
        if (deck) {
          pushDeckSlideLive(deck, (stageState.visual.slideIndex || 0) + (Number(msg.delta) || 0));
        }
      } else if (msg.type === 'state:sync' && msg.state) {
        if (typeof msg.state.rev === 'number') seenStateRev = msg.state.rev;
        stageState = msg.state;
        if (Array.isArray(msg.state.cachedAssetIds)) {
          msg.state.cachedAssetIds.forEach((id) => stageCachedAssets.add(id));
        }
        if (initialSyncPending) {
          initialSyncPending = false;
          // Kick off automatic ordered background pre-sync: 1) local BGM -> 2) backgrounds -> 3) rundown list order!
          schedulePresync();
        }
        renderStageState();
      } else if (msg.type === 'stage:video-progress' && (stageState?.visual?.type === 'video' || isLiveYoutube())) {
        stageState.visual.currentTime = msg.currentTime;
        stageState.visual.duration = msg.duration;
        stageState.visual.playing = msg.playing;
        updateVideoProgressUI(msg.currentTime, msg.duration, msg.playing);
      } else if (msg.type === 'stage:audio-progress' && stageState) {
        stageState.audio.currentTime = msg.currentTime;
        stageState.audio.duration = msg.duration;
        stageState.audio.playing = msg.playing;
        if (msg.playing && !stageState.audio.fadingOut && !stageState.audio.fadingIn) {
          audioTrackMeta.textContent = `מתנגן ברקע · ${formatTime(msg.currentTime)} / ${formatTime(msg.duration)}`;
        }
      }
    },
  });
}

pairForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const parsed = parsePairInput(pairCodeInput.value);
  if (!parsed || !parsed.sessionId) {
    pairError.textContent = '⚠ הקוד לא תקין. הזינו את הקוד המלא כפי שמופיע על מסך הבמה (14 תווים).';
    pairError.classList.remove('hidden');
    return;
  }
  if (!parsed.secret) {
    pairError.textContent = '⚠ קוד בן 6 תווים כבר לא מספיק — לחיבור מאובטח צריך את הקוד המלא (14 תווים, מתחת ל-QR) או לסרוק את ה-QR.';
    pairError.classList.remove('hidden');
    return;
  }
  connectToSession(parsed.sessionId, parsed.secret, 0);
});

// --- Bottom Sheet Management ---
const FILE_UPLOAD_SPECS = {
  decks: { accept: '.pptx,.ppsx,.odp,.pdf,.txt,.md,image/*', multiple: true },
  images: { accept: 'image/*', multiple: true },
  videos: { accept: 'video/mp4,video/webm,video/quicktime,video/*', multiple: false },
  audios: { accept: 'audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac', multiple: false },
  backgrounds: { accept: 'image/*', multiple: false },
};

function switchBgAudioTab(tab = 'bg') {
  const isBg = tab === 'bg';
  tabBgBtn.classList.toggle('is-active', isBg);
  tabBgBtn.setAttribute('aria-selected', String(isBg));
  tabAudioBtn.classList.toggle('is-active', !isBg);
  tabAudioBtn.setAttribute('aria-selected', String(!isBg));
  bgPickerView.classList.toggle('hidden', !isBg);
  audioPickerView.classList.toggle('hidden', isBg);
  ytAudioForm.classList.add('hidden');
  if (isBg) renderBgPickerList();
  else renderAudioPickerList();
}

function openSheet(mode = 'picker', payload = null) {
  closeAnyOpenSwipe();
  addPickerView.classList.add('hidden');
  linkFormView.classList.add('hidden');
  renameFormView.classList.add('hidden');
  bgAudioManagerView.classList.add('hidden');
  settingsView.classList.add('hidden');
  resetAllConfirm.classList.add('hidden');
  resetAllBtn.classList.remove('hidden');

  if (mode === 'picker') {
    addSheetTitle.textContent = 'הוספת תוכן לרשימה';
    addPickerView.classList.remove('hidden');
  } else if (mode === 'link') {
    addSheetTitle.textContent = 'הוספת קישור חדש';
    linkUrlInput.value = '';
    linkTitleInput.value = '';
    linkWindowCheck.checked = false;
    linkUrlInput.classList.remove('is-invalid');
    linkFormView.classList.remove('hidden');
    setTimeout(() => linkUrlInput.focus(), 60);
  } else if (mode === 'rename' && payload) {
    renamingEntry = payload;
    addSheetTitle.textContent = 'שינוי שם להצגה';
    renameInput.value = payload.item.title || '';
    renameFormView.classList.remove('hidden');
    setTimeout(() => {
      renameInput.focus();
      renameInput.select();
    }, 60);
  } else if (mode === 'bg-audio') {
    addSheetTitle.textContent = 'רקע ראשי ומוזיקת רקע';
    bgAudioManagerView.classList.remove('hidden');
    switchBgAudioTab(payload === 'audio' ? 'audio' : 'bg');
  } else if (mode === 'settings') {
    addSheetTitle.textContent = 'הגדרות ואיפוס';
    settingsView.classList.remove('hidden');
  }

  addSheetBackdrop.classList.remove('hidden');
  addSheetBackdrop.setAttribute('aria-hidden', 'false');
}

function closeSheet() {
  if (document.activeElement && addSheetBackdrop.contains(document.activeElement)) {
    document.activeElement.blur();
  }
  addSheetBackdrop.classList.add('hidden');
  addSheetBackdrop.setAttribute('aria-hidden', 'true');
  renamingEntry = null;
}

openAddSheetBtn.addEventListener('click', () => openSheet('picker'));
bgQuickBtn.addEventListener('click', () => openSheet('bg-audio', 'bg'));
quickAddBgBtn.addEventListener('click', () => openSheet('bg-audio', 'bg'));
quickAddAudioBtn.addEventListener('click', () => openSheet('bg-audio', 'audio'));
quickChangeAudioBtn.addEventListener('click', () => openSheet('bg-audio', 'audio'));
tabBgBtn.addEventListener('click', () => switchBgAudioTab('bg'));
tabAudioBtn.addEventListener('click', () => switchBgAudioTab('audio'));
settingsBtn.addEventListener('click', () => openSheet('settings'));
closeAddSheetBtn.addEventListener('click', closeSheet);
addSheetBackdrop.addEventListener('click', (e) => {
  if (e.target === addSheetBackdrop) closeSheet();
});
linkFormBackBtn.addEventListener('click', () => openSheet('picker'));
renameCancelBtn.addEventListener('click', closeSheet);

function triggerFilePicker(kind) {
  const spec = FILE_UPLOAD_SPECS[kind];
  if (!spec) return;
  pendingUploadKind = kind;
  fileUploadInput.accept = spec.accept;
  fileUploadInput.multiple = spec.multiple;
  fileUploadInput.click();
}

addPickerView.querySelectorAll('.add-tile').forEach((tile) => {
  tile.addEventListener('click', () => {
    const kind = tile.dataset.uploadKind;
    if (kind === 'link') {
      if (!client?.connected) {
        showToast('צריך להיות מחובר למסך כדי להוסיף קישור');
        return;
      }
      openSheet('link');
    } else {
      triggerFilePicker(kind);
    }
  });
});

// --- Background Manager Actions ---
bgUploadNewBtn.addEventListener('click', () => triggerFilePicker('backgrounds'));
bgRestoreDefaultBtn.addEventListener('click', async () => {
  library.activeBackgroundId = null;
  await saveLibrary(library);
  client?.send({ type: 'remote:set-background', assetId: null });
  showToast('רקע ברירת המחדל הופעל');
  closeSheet();
  renderDockControls();
});

async function renderBgPickerList() {
  bgPickerList.innerHTML = '';
  const stageBgId = stageState
    ? stageState.masterBackgroundAssetId
    : library.backgrounds.find((b) => b.id === library.activeBackgroundId)?.assetId || null;

  const options = [
    ...library.backgrounds.map((b) => ({ id: b.id, title: b.title, assetId: b.assetId, thumbId: b.thumbId })),
    { id: 'default', title: 'רקע סטודיו ברירת מחדל', assetId: null, url: './assets/default-master-bg.svg', isDefault: true },
  ];

  for (const bg of options) {
    const isActive = (bg.isDefault && !stageBgId) || (!bg.isDefault && bg.assetId === stageBgId);
    const url = bg.isDefault ? bg.url : await getObjectUrl(bg.thumbId || bg.assetId);
    const card = document.createElement('div');
    card.className = `bg-option-card${isActive ? ' is-active' : ''}`;
    card.setAttribute('role', 'button');
    card.tabIndex = 0;

    const img = document.createElement('img');
    img.className = 'bg-option-thumb';
    img.alt = '';
    if (url) img.src = url;

    const foot = document.createElement('div');
    foot.className = 'bg-option-foot';
    const lbl = document.createElement('div');
    lbl.className = 'bg-option-label';
    if (isActive) {
      lbl.innerHTML = svgIcon('check', 13);
      const t = document.createElement('span');
      t.textContent = bg.title;
      lbl.appendChild(t);
    } else {
      lbl.textContent = bg.title;
    }
    foot.appendChild(lbl);

    if (!bg.isDefault) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'option-del-btn';
      delBtn.title = 'מחק תמונת רקע';
      delBtn.innerHTML = svgIcon('trash', 13);
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await deleteBackgroundById(bg.id);
        await renderBgPickerList();
      });
      foot.appendChild(delBtn);
    }

    card.append(img, foot);
    card.addEventListener('click', async () => {
      await activateBackground(bg);
      closeSheet();
    });
    bgPickerList.appendChild(card);
  }
}

async function deleteBackgroundById(bgId) {
  const idx = library.backgrounds.findIndex((b) => b.id === bgId);
  if (idx === -1) return;
  const [removed] = library.backgrounds.splice(idx, 1);
  if (removed.assetId) await deleteBlob(removed.assetId).catch(() => {});
  if (removed.thumbId) await deleteBlob(removed.thumbId).catch(() => {});
  if (library.activeBackgroundId === bgId) {
    library.activeBackgroundId = library.backgrounds[0]?.id || null;
    const nextBg = library.backgrounds[0];
    if (client?.connected) {
      if (nextBg) {
        const ok = await ensureAssetOnStage(nextBg.assetId, 'רקע ראשי', true, { urgent: true, optimizeIfHeavyImage: true });
        if (ok) client.send({ type: 'remote:set-background', assetId: nextBg.assetId });
      } else {
        client.send({ type: 'remote:set-background', assetId: null });
      }
    }
  }
  await saveLibrary(library);
  renderDockControls();
  showToast('תמונת הרקע נמחקה');
}

async function activateBackground(bg) {
  library.activeBackgroundId = bg.isDefault ? null : bg.id;
  applyOptimisticState((st) => {
    st.masterBackgroundAssetId = bg.isDefault ? null : bg.assetId;
  });
  const savePromise = saveLibrary(library);
  if (client?.connected) {
    if (bg.isDefault) {
      client.send({ type: 'remote:set-background', assetId: null });
    } else if (stageCachedAssets.has(bg.assetId)) {
      // Already pre-synced on Stage -> INSTANT 0ms switch!
      client.send({ type: 'remote:set-background', assetId: bg.assetId });
    } else {
      const ok = await ensureAssetOnStage(bg.assetId, 'רקע ראשי', true, { urgent: true, optimizeIfHeavyImage: true });
      if (ok) client.send({ type: 'remote:set-background', assetId: bg.assetId });
    }
  }
  await savePromise;
  showToast('הרקע הראשי עודכן');
  renderDockControls();
}

// --- Background Music Manager Actions (Local Audio File + Audio-Only YouTube) ---
audioUploadNewBtn.addEventListener('click', () => triggerFilePicker('audios'));
audioAddYtToggleBtn.addEventListener('click', () => {
  ytAudioForm.classList.toggle('hidden');
  if (!ytAudioForm.classList.contains('hidden')) {
    ytAudioUrlInput.value = '';
    ytAudioTitleInput.value = '';
    ytAudioUrlInput.classList.remove('is-invalid');
    setTimeout(() => ytAudioUrlInput.focus(), 50);
  }
});
ytAudioCancelBtn.addEventListener('click', () => ytAudioForm.classList.add('hidden'));

ytAudioForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const normalized = normalizeUrl(ytAudioUrlInput.value);
  const info = normalized ? classifyUrl(normalized) : null;
  if (!normalized || info?.kind !== 'youtube') {
    ytAudioUrlInput.classList.add('is-invalid');
    showToast('נא להדביק קישור תקין של YouTube');
    ytAudioUrlInput.focus();
    return;
  }

  const id = makeId('audyt');
  const title = ytAudioTitleInput.value.trim() || `מוזיקת YouTube (${info.videoId || 'פלייליסט'})`;
  const item = { id, kind: 'youtube', title, url: normalized, createdAt: Date.now() };
  library.audios.unshift(item);
  library.activeAudioId = id;
  await saveLibrary(library);

  ytAudioForm.classList.add('hidden');
  await selectAndLoadAudioItem(item, true);
  renderAudioPickerList();
  renderDockControls();
  closeSheet();
  showToast('מוזיקת הרקע מ-YouTube הופעלה (שמע בלבד)');
});

async function selectAndLoadAudioItem(item, autoPlay = false) {
  if (!item) return;
  library.activeAudioId = item.id;
  await saveLibrary(library);
  renderDockControls();

  if (!client?.connected) {
    showToast('נשמר — יופעל אוטומטית בחיבור למסך');
    return;
  }

  if (item.kind === 'youtube' && item.url) {
    client.send({
      type: 'remote:audio-control',
      action: autoPlay ? 'play-youtube' : 'load-youtube',
      itemId: item.id,
      title: item.title,
      url: item.url,
    });
  } else if (item.assetId) {
    const ok = await ensureAssetOnStage(item.assetId, 'מוזיקת רקע', autoPlay, { urgent: autoPlay });
    if (ok) {
      client.send({
        type: 'remote:audio-control',
        action: autoPlay ? 'play-track' : 'load-track',
        itemId: item.id,
        title: item.title,
        assetId: item.assetId,
      });
    }
  }
}

async function deleteAudioById(audId) {
  const idx = library.audios.findIndex((a) => a.id === audId);
  if (idx === -1) return;
  const [removed] = library.audios.splice(idx, 1);
  if (removed.assetId) await deleteBlob(removed.assetId).catch(() => {});
  if (stageState?.audio?.itemId === audId) {
    client?.send({ type: 'remote:audio-control', action: 'stop' });
  }
  if (library.activeAudioId === audId) {
    library.activeAudioId = library.audios[0]?.id || null;
  }
  await saveLibrary(library);
  renderDockControls();
  renderAudioPickerList();
  showToast('מוזיקת הרקע נמחקה');
}

function renderAudioPickerList() {
  audioPickerList.innerHTML = '';
  const activeId = library.activeAudioId || library.audios[0]?.id || null;

  if (!library.audios.length) {
    const empty = document.createElement('div');
    empty.className = 'audio-empty-hint';
    empty.textContent = 'עדיין לא נוספה מוזיקת רקע. העלו קובץ שמע או הוסיפו קישור YouTube (שמע בלבד).';
    audioPickerList.appendChild(empty);
    return;
  }

  for (const aud of library.audios) {
    const isSelected = aud.id === activeId;
    const isPlaying = stageState?.audio?.itemId === aud.id && Boolean(stageState?.audio?.playing);
    const isYt = aud.kind === 'youtube';
    const isSynced = isYt || stageCachedAssets.has(aud.assetId);

    const row = document.createElement('div');
    row.className = `audio-option-row${isSelected ? ' is-active' : ''}`;

    const info = document.createElement('div');
    info.className = 'audio-option-info';
    const titleEl = document.createElement('div');
    titleEl.className = 'audio-option-title';
    titleEl.textContent = aud.title || 'מוזיקת רקע';
    const subEl = document.createElement('div');
    subEl.className = 'audio-option-sub';
    subEl.textContent = isYt
      ? 'YouTube · שמע בלבד'
      : isSynced
      ? 'קובץ שמע · מוכן במסך'
      : 'קובץ שמע מקומי';
    info.append(titleEl, subEl);

    const btns = document.createElement('div');
    btns.className = 'audio-option-btns';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = `btn btn-xs ${isPlaying ? 'btn-clear' : 'btn-primary'}`;
    playBtn.innerHTML = isPlaying ? `${svgIcon('pause', 13)}<span>השהה</span>` : `${svgIcon('play', 13)}<span>נגן</span>`;
    playBtn.addEventListener('click', async () => {
      if (stageState?.audio?.itemId === aud.id) {
        client?.send({ type: 'remote:audio-control', action: 'toggle' });
      } else {
        await selectAndLoadAudioItem(aud, true);
      }
      closeSheet();
    });

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'm-btn';
    renameBtn.title = 'שינוי שם';
    renameBtn.innerHTML = svgIcon('rename', 13);
    renameBtn.addEventListener('click', () => {
      openSheet('rename', { type: 'audio', id: aud.id, item: aud });
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'option-del-btn';
    delBtn.title = 'מחק';
    delBtn.innerHTML = svgIcon('trash', 13);
    delBtn.addEventListener('click', () => deleteAudioById(aud.id));

    btns.append(playBtn, renameBtn, delBtn);
    row.append(info, btns);
    audioPickerList.appendChild(row);
  }
}

// --- Links Ops + Add Link + Rename Any Entry ---
function sendLinksOp(op) {
  if (!client?.connected) {
    showToast('צריך להיות מחובר למסך כדי לעדכן קישורים');
    return false;
  }
  client.send({ type: 'remote:links-op', op });
  clearTimeout(linksOpTimer);
  linksOpTimer = setTimeout(() => {
    showToast('המסך לא הגיב — רעננו את דף המסך במחשב (Ctrl+F5)');
  }, 5500);
  return true;
}

linkFormView.addEventListener('submit', (e) => {
  e.preventDefault();
  const normalized = normalizeUrl(linkUrlInput.value);
  if (!normalized) {
    linkUrlInput.classList.add('is-invalid');
    linkUrlInput.focus();
    return;
  }
  const fields = {
    url: normalized,
    title: linkTitleInput.value.trim() || hostOf(normalized),
    mode: linkWindowCheck.checked ? 'window' : undefined,
  };
  if (sendLinksOp({ op: 'add', item: fields })) {
    showToast('הקישור נוסף לרשימה');
  }
  closeSheet();
});

renameFormView.addEventListener('submit', async (e) => {
  e.preventDefault();
  const entry = renamingEntry;
  const nextTitle = renameInput.value.trim().slice(0, 160);
  if (!entry || !nextTitle) return;

  if (entry.type === 'link') {
    if (sendLinksOp({ op: 'rename', id: entry.id, title: nextTitle })) {
      showToast('השם עודכן');
    }
    closeSheet();
    return;
  }

  const catKey = ITEM_TYPES[entry.type]?.key;
  const item = catKey ? library[catKey]?.find((x) => x.id === entry.id) : null;
  if (item) {
    item.title = nextTitle;
    await saveLibrary(library);
    lastListStructureSig = '';
    await renderUnifiedList(true);
    renderDockControls();
    if (preview?.itemId === entry.id) previewTitle.textContent = nextTitle;
    showToast('השם עודכן');
  }
  closeSheet();
});

// --- Switch Screen Code ---
switchSessionBtn.addEventListener('click', () => {
  closeSheet();
  forgetSavedSession();
  showPairPrompt();
  pairCodeInput.value = '';
  setTimeout(() => pairCodeInput.focus(), 60);
});

// --- Reset All (Universal Clean Slate with Inline Confirmation) ---
resetAllBtn.addEventListener('click', () => {
  resetAllBtn.classList.add('hidden');
  resetAllConfirm.classList.remove('hidden');
});

resetAllNoBtn.addEventListener('click', () => {
  resetAllConfirm.classList.add('hidden');
  resetAllBtn.classList.remove('hidden');
});

resetAllYesBtn.addEventListener('click', async () => {
  clearTimeout(presyncDelayTimer);
  presyncGeneration += 1;
  client?.abortBackgroundTransfer();
  closePreview();
  await clearAllData().catch(() => {});
  library = createEmptyLibrary();
  await saveLibrary(library);
  links = [];
  saveLinksCache([]);
  stageCachedAssets.clear();
  setPresyncStatus('');
  if (client?.connected) {
    client.send({ type: 'remote:reset-all' });
  }
  lastListStructureSig = '';
  await renderUnifiedList(true);
  renderDockControls();
  closeSheet();
  showToast('המערכת אופסה לחלוטין ומוכנה לאירוע חדש');
});

// --- File Upload Handling ---
fileUploadInput.addEventListener('change', async () => {
  const files = Array.from(fileUploadInput.files || []);
  fileUploadInput.value = '';
  const kind = pendingUploadKind;
  pendingUploadKind = null;
  if (!files.length || !kind) return;

  closeSheet();
  setProgress(true, 10, 'מעבד קבצים...');

  try {
    if (kind === 'decks') {
      const first = files[0];
      const lower = first.name.toLowerCase();
      let slideObjs = [];
      let title = baseName(first.name);

      if (files.length === 1 && /\.(pptx|ppsx|odp|pdf|txt|md)$/i.test(lower)) {
        slideObjs = await convertPresentationFile(first, (done, total, stageMsg) => {
          const pct = total > 0 ? Math.max(4, Math.min(82, Math.round((done / total) * 82))) : 6;
          setProgress(true, pct, stageMsg ? `${stageMsg} (${pct}%)` : `ממיר שקף ${done}/${total} (${pct}%)`);
        });
      } else {
        const sorted = files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        slideObjs = [];
        for (let i = 0; i < sorted.length; i++) {
          const pct = Math.max(5, Math.round(((i + 1) / sorted.length) * 80));
          setProgress(true, pct, `מייעל שקף ${i + 1}/${sorted.length} (${pct}%)...`);
          const optimized = await optimizeImageForStage(sorted[i]);
          slideObjs.push({ blob: optimized, notes: '' });
        }
        if (sorted.length > 1) title = `מצגת תמונות (${sorted.length} שקפים)`;
      }

      const deckId = makeId('deck');
      const slides = [];
      for (let i = 0; i < slideObjs.length; i++) {
        const savePct = 82 + Math.round(((i + 1) / slideObjs.length) * 18);
        setProgress(true, savePct, `שומר שקף ${i + 1}/${slideObjs.length} (${savePct}%)...`);
        const assetId = `${deckId}_s${i}`;
        await putBlob(assetId, slideObjs[i].blob);
        let thumbId = null;
        if (i === 0) {
          const thumbBlob = await createThumbnailBlob(slideObjs[i].blob);
          if (thumbBlob) {
            thumbId = `${assetId}_t`;
            await putBlob(thumbId, thumbBlob);
          }
        }
        slides.push({ index: i, assetId, thumbId, notes: slideObjs[i].notes || '' });
      }

      library.decks.unshift({ id: deckId, title, slides, createdAt: Date.now() });
      library.order = prependToOrder(library.order, makeUnifiedKey('deck', deckId));
      await saveLibrary(library);
      showToast(`המצגת "${title}" נוספה (${slides.length} שקפים) — מתחיל העלאה למסך`);
    } else if (kind === 'images') {
      const newKeys = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setProgress(true, Math.round(((i + 1) / files.length) * 100), `מייעל ושומר תמונה ${i + 1} מתוך ${files.length}...`);
        const optimized = await optimizeImageForStage(file);
        const id = makeId('img');
        const assetId = `${id}_blob`;
        await putBlob(assetId, optimized);
        let thumbId = null;
        const thumbBlob = await createThumbnailBlob(optimized);
        if (thumbBlob) {
          thumbId = `${id}_t`;
          await putBlob(thumbId, thumbBlob);
        }
        library.images.unshift({ id, title: baseName(file.name), assetId, thumbId, createdAt: Date.now() });
        newKeys.push(makeUnifiedKey('image', id));
      }
      library.order = prependToOrder(library.order, newKeys);
      await saveLibrary(library);
      showToast(files.length === 1 ? 'התמונה נוספה לרשימה' : `${files.length} תמונות נוספו`);
    } else if (kind === 'videos') {
      const file = files[0];
      const id = makeId('vid');
      const assetId = `${id}_blob`;
      await putBlob(assetId, file);
      library.videos.unshift({ id, title: baseName(file.name), assetId, createdAt: Date.now() });
      library.order = prependToOrder(library.order, makeUnifiedKey('video', id));
      await saveLibrary(library);
      showToast('הסרטון נוסף לרשימה');
    } else if (kind === 'audios') {
      const file = files[0];
      const id = makeId('aud');
      const assetId = `${id}_blob`;
      await putBlob(assetId, file);
      const item = { id, kind: 'file', title: baseName(file.name), assetId, createdAt: Date.now() };
      library.audios.unshift(item);
      library.activeAudioId = id;
      await saveLibrary(library);
      renderDockControls();
      // Immediately send local BGM to Stage (loaded & ready!)
      if (client?.connected) {
        const ok = await ensureAssetOnStage(assetId, 'מוזיקת רקע', true, { urgent: true });
        if (ok) {
          client.send({
            type: 'remote:audio-control',
            action: 'load-track',
            itemId: item.id,
            title: item.title,
            assetId,
          });
        }
      }
      showToast('מוזיקת הרקע נוספה ומוכנה לנגינה למעלה');
    } else if (kind === 'backgrounds') {
      const file = files[0];
      setProgress(true, 35, 'מייעל תמונת רקע להחלפה מהירה...');
      const optimized = await optimizeImageForStage(file, { maxWidth: 1920, maxHeight: 1080, quality: 0.84 });
      const id = makeId('bg');
      const assetId = `${id}_blob`;
      await putBlob(assetId, optimized);
      let thumbId = null;
      const thumbBlob = await createThumbnailBlob(optimized);
      if (thumbBlob) {
        thumbId = `${id}_t`;
        await putBlob(thumbId, thumbBlob);
      }
      library.backgrounds.unshift({ id, title: baseName(file.name), assetId, thumbId, createdAt: Date.now() });
      library.activeBackgroundId = id;
      await saveLibrary(library);
      renderDockControls();
      if (client?.connected) {
        const ok = await ensureAssetOnStage(assetId, 'רקע ראשי', true, { urgent: true });
        if (ok) client.send({ type: 'remote:set-background', assetId });
      }
      showToast('הרקע הראשי עודכן');
    }

    lastListStructureSig = '';
    await renderUnifiedList(true);
    // Start uploading newly added content to Stage IMMEDIATELY (unless user commands something else!)
    client?.clearUserQuietWindow();
    schedulePresync(60);
  } catch (err) {
    console.error('[remote] Upload error:', err);
    showToast(err.message || 'שגיאה בהוספת הקובץ');
  } finally {
    setProgress(false);
  }
});

// --- Top Dock Controls (QR, Clear, Live Deck, Unified Video + YouTube, Background Music) ---
qrToggleBtn.addEventListener('click', () => {
  applyOptimisticState((st) => { st.showQr = !st.showQr; });
  client?.send({ type: 'remote:toggle-qr' });
});
clearToBgBtn.addEventListener('click', () => {
  applyOptimisticState((st) => {
    st.visual = { ...(st.visual || {}), type: 'idle', itemId: null, title: '', assetId: null, playing: false };
  });
  client?.send({ type: 'remote:clear-visual' });
  showToast('חוזר לרקע הראשי');
});

async function pushDeckSlideLive(deck, slideIndex) {
  if (!deck || !deck.slides.length) return;
  const idx = Math.max(0, Math.min(slideIndex, deck.slides.length - 1));
  const slide = deck.slides[idx];
  const alreadyCached = stageCachedAssets.has(slide.assetId);
  if (alreadyCached) {
    applyOptimisticState((st) => {
      st.visual = {
        ...(st.visual || {}),
        type: 'deck',
        itemId: deck.id,
        title: deck.title,
        assetId: slide.assetId,
        slideIndex: idx,
        slideCount: deck.slides.length,
        playing: false,
      };
    });
  }
  const ok = await ensureAssetOnStage(slide.assetId, `שקף ${idx + 1}`, true, { urgent: true, itemId: deck.id });
  if (!ok) return;
  if (!alreadyCached) {
    applyOptimisticState((st) => {
      st.visual = {
        ...(st.visual || {}),
        type: 'deck',
        itemId: deck.id,
        title: deck.title,
        assetId: slide.assetId,
        slideIndex: idx,
        slideCount: deck.slides.length,
        playing: false,
      };
    });
  }
  client.send({
    type: 'remote:go-live',
    visualType: 'deck',
    itemId: deck.id,
    title: deck.title,
    assetId: slide.assetId,
    slideIndex: idx,
    slideCount: deck.slides.length,
  });
  pretransferAdjacentSlides(deck, idx);
}

livePrevSlideBtn.addEventListener('click', () => {
  if (stageState?.visual?.type !== 'deck') return;
  const deck = library.decks.find((d) => d.id === stageState.visual.itemId);
  if (deck) pushDeckSlideLive(deck, (stageState.visual.slideIndex || 0) - 1);
});

liveNextSlideBtn.addEventListener('click', () => {
  if (stageState?.visual?.type !== 'deck') return;
  const deck = library.decks.find((d) => d.id === stageState.visual.itemId);
  if (deck) pushDeckSlideLive(deck, (stageState.visual.slideIndex || 0) + 1);
});

openLiveDeckPreviewBtn.addEventListener('click', () => {
  if (stageState?.visual?.type !== 'deck') return;
  openPreview('deck', stageState.visual.itemId, stageState.visual.slideIndex || 0);
});

// Unified Video + YouTube Control Handlers (with 0ms optimistic state + throttled sliders)
videoPlayPauseBtn.addEventListener('click', () => {
  applyOptimisticState((st) => {
    if (st.visual) st.visual.playing = !st.visual.playing;
  });
  if (isLiveYoutube()) {
    client?.send({ type: 'remote:yt-control', action: 'toggle' });
  } else {
    client?.send({ type: 'remote:video-control', action: 'toggle' });
  }
});

videoRestartBtn.addEventListener('click', () => {
  applyOptimisticState((st) => {
    if (st.visual) {
      st.visual.currentTime = 0;
      st.visual.playing = true;
    }
  });
  if (isLiveYoutube()) {
    client?.send({ type: 'remote:yt-control', action: 'restart' });
  } else {
    client?.send({ type: 'remote:video-control', action: 'restart' });
  }
});

videoMuteBtn.addEventListener('click', () => {
  if (isLiveYoutube()) {
    const nextMuted = !Boolean(stageState?.visual?.ytMuted);
    applyOptimisticState((st) => { if (st.visual) st.visual.ytMuted = nextMuted; });
    client?.send({ type: 'remote:yt-control', action: nextMuted ? 'mute' : 'unmute' });
  } else {
    applyOptimisticState((st) => { if (st.visual) st.visual.muted = !st.visual.muted; });
    client?.send({ type: 'remote:video-control', action: 'mute' });
  }
});

videoSeekSlider.addEventListener('pointerdown', () => { isScrubbingVideo = true; });
videoSeekSlider.addEventListener('input', () => { videoTimeCurrent.textContent = formatTime(videoSeekSlider.value); });
videoSeekSlider.addEventListener('change', () => {
  isScrubbingVideo = false;
  const val = Number(videoSeekSlider.value);
  if (isLiveYoutube()) {
    client?.send({ type: 'remote:yt-control', action: 'seek', value: val });
  } else {
    client?.send({ type: 'remote:video-control', action: 'seek', value: val });
  }
});

let ytVolThrottleTimer = null;
let lastYtVolSentAt = 0;
function sendYtVolumeThrottled(val, immediate = false) {
  clearTimeout(ytVolThrottleTimer);
  const now = Date.now();
  if (immediate || now - lastYtVolSentAt >= 80) {
    lastYtVolSentAt = now;
    client?.send({ type: 'remote:yt-control', action: 'volume', value: val });
  } else {
    ytVolThrottleTimer = setTimeout(() => {
      lastYtVolSentAt = Date.now();
      client?.send({ type: 'remote:yt-control', action: 'volume', value: val });
    }, 80);
  }
}

ytVolumeSlider.addEventListener('pointerdown', () => { isDraggingYtVolume = true; });
ytVolumeSlider.addEventListener('input', () => {
  const val = Number(ytVolumeSlider.value);
  ytVolumePct.textContent = `${val}%`;
  sendYtVolumeThrottled(val, false);
});
ytVolumeSlider.addEventListener('change', () => {
  isDraggingYtVolume = false;
  sendYtVolumeThrottled(Number(ytVolumeSlider.value), true);
});

// Background Music Controls (File OR YouTube Audio-Only!)
audioPlayPauseBtn.addEventListener('click', async () => {
  if (!client?.connected) {
    showToast('מסך הבמה לא מחובר כרגע');
    return;
  }
  const stageHasAudio = Boolean(stageState?.audio?.assetId || stageState?.audio?.url);
  if (stageHasAudio) {
    applyOptimisticState((st) => {
      if (st.audio) {
        st.audio.playing = !(st.audio.playing && !st.audio.fadingOut);
        st.audio.fadingOut = false;
        st.audio.pausedByVideo = false;
      }
    });
    client.send({ type: 'remote:audio-control', action: 'toggle' });
    return;
  }
  const localAud = getActiveAudioItem();
  if (localAud) {
    await selectAndLoadAudioItem(localAud, true);
  } else {
    openSheet('bg-audio', 'audio');
  }
});

audioFadeBtn.addEventListener('click', () => {
  applyOptimisticState((st) => { if (st.audio) st.audio.fadingOut = true; });
  client?.send({ type: 'remote:audio-control', action: 'fade-out' });
  showToast('דועך את מוזיקת הרקע בהדרגה...');
});
audioLoopBtn.addEventListener('click', () => {
  applyOptimisticState((st) => { if (st.audio) st.audio.loop = st.audio.loop === false; });
  client?.send({ type: 'remote:audio-control', action: 'loop' });
});
audioStopBtn.addEventListener('click', () => {
  applyOptimisticState((st) => {
    if (st.audio) {
      st.audio.playing = false;
      st.audio.fadingOut = false;
      st.audio.fadingIn = false;
      st.audio.pausedByVideo = false;
      st.audio.currentTime = 0;
    }
  });
  client?.send({ type: 'remote:audio-control', action: 'stop' });
});

let bgmVolThrottleTimer = null;
let lastBgmVolSentAt = 0;
function sendBgmVolumeThrottled(val, immediate = false) {
  clearTimeout(bgmVolThrottleTimer);
  const now = Date.now();
  if (immediate || now - lastBgmVolSentAt >= 80) {
    lastBgmVolSentAt = now;
    client?.send({ type: 'remote:audio-control', action: 'volume', value: val });
  } else {
    bgmVolThrottleTimer = setTimeout(() => {
      lastBgmVolSentAt = Date.now();
      client?.send({ type: 'remote:audio-control', action: 'volume', value: val });
    }, 80);
  }
}

audioVolumeSlider.addEventListener('pointerdown', () => { isDraggingVolume = true; });
audioVolumeSlider.addEventListener('input', () => {
  const val = Number(audioVolumeSlider.value);
  audioVolumePct.textContent = `${Math.round(val * 100)}%`;
  sendBgmVolumeThrottled(val, false);
});
audioVolumeSlider.addEventListener('change', () => {
  isDraggingVolume = false;
  sendBgmVolumeThrottled(Number(audioVolumeSlider.value), true);
});

// --- Local Preview Panel (Phone-only slide inspector for Decks) ---
function openPreview(type, itemId, slideIndex = 0) {
  preview = { type, itemId, slideIndex };
  renderPreview();
  updateRowStatesOnly();
  controllerMain.scrollTo({ top: 0, behavior: 'smooth' });
}

function closePreview() {
  preview = null;
  renderedPreviewDeckId = null;
  renderedPreviewSlideCount = 0;
  previewVideo.pause();
  previewVideo.removeAttribute('src');
  previewPanel.classList.add('hidden');
  updateRowStatesOnly();
}

closePreviewBtn.addEventListener('click', closePreview);

function stepPreviewSlide(delta) {
  if (!preview || preview.type !== 'deck') return;
  const deck = library.decks.find((d) => d.id === preview.itemId);
  if (!deck?.slides?.length) return;
  const next = Math.max(0, Math.min(preview.slideIndex + delta, deck.slides.length - 1));
  if (next !== preview.slideIndex) {
    preview.slideIndex = next;
    renderPreview();
  }
}

previewPrevBtn.addEventListener('click', () => stepPreviewSlide(-1));
previewNextBtn.addEventListener('click', () => stepPreviewSlide(1));

let touchStartX = 0;
let touchStartY = 0;
previewStageBox.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 1) return;
  touchStartX = e.touches[0].clientX;
  touchStartY = e.touches[0].clientY;
}, { passive: true });
previewStageBox.addEventListener('touchend', (e) => {
  if (!preview || preview.type !== 'deck' || e.changedTouches.length !== 1) return;
  const dx = e.changedTouches[0].clientX - touchStartX;
  const dy = e.changedTouches[0].clientY - touchStartY;
  if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy)) {
    stepPreviewSlide(dx > 0 ? 1 : -1);
  }
}, { passive: true });

async function playEntryLive(entry, slideIndex = 0, triggerBtn = null) {
  if (!client?.connected) {
    showToast('לא מחובר למסך');
    return;
  }
  if (triggerBtn) triggerBtn.classList.add('is-loading');
  try {
    if (entry.type === 'deck') {
      await pushDeckSlideLive(entry.item, slideIndex);
      showToast(`שקף ${slideIndex + 1} מוצג על המסך`);
    } else if (entry.type === 'image') {
      const ok = await ensureAssetOnStage(entry.item.assetId, 'תמונה', true, { urgent: true, optimizeIfHeavyImage: true, itemId: entry.id });
      if (ok) {
        applyOptimisticState((st) => {
          st.visual = { ...(st.visual || {}), type: 'image', itemId: entry.id, title: entry.item.title, assetId: entry.item.assetId };
        });
        client.send({
          type: 'remote:go-live',
          visualType: 'image',
          itemId: entry.id,
          title: entry.item.title,
          assetId: entry.item.assetId,
        });
        showToast('התמונה מוצגת על המסך');
      }
    } else if (entry.type === 'video') {
      previewVideo.pause();
      const ok = await ensureAssetOnStage(entry.item.assetId, 'סרטון', true, { urgent: true, itemId: entry.id });
      if (ok) {
        applyOptimisticState((st) => {
          st.visual = { ...(st.visual || {}), type: 'video', itemId: entry.id, title: entry.item.title, assetId: entry.item.assetId, playing: true, currentTime: 0 };
        });
        client.send({
          type: 'remote:go-live',
          visualType: 'video',
          itemId: entry.id,
          title: entry.item.title,
          assetId: entry.item.assetId,
        });
        showToast('הסרטון הופעל על המסך');
      }
    } else if (entry.type === 'link') {
      const info = classifyUrl(entry.item.url);
      applyOptimisticState((st) => {
        st.visual = {
          ...(st.visual || {}),
          type: info.kind === 'video' ? 'video' : 'link',
          itemId: entry.id,
          title: entry.item.title,
          url: entry.item.url,
          linkKind: info.kind,
          linkNote: '',
          playing: info.kind === 'youtube' || info.kind === 'video',
          currentTime: 0,
        };
      });
      client.send({
        type: 'remote:open-link',
        itemId: entry.id,
        title: entry.item.title,
        url: entry.item.url,
        mode: entry.item.mode || 'auto',
      });
      showToast('הקישור נשלח למסך');
    }
  } finally {
    if (triggerBtn) triggerBtn.classList.remove('is-loading');
  }
}

goLiveBtn.addEventListener('click', async () => {
  if (!preview) return;
  goLiveBtn.disabled = true;
  try {
    const catKey = ITEM_TYPES[preview.type]?.key;
    const item = catKey ? library[catKey]?.find((x) => x.id === preview.itemId) : null;
    if (item) {
      await playEntryLive({ type: preview.type, id: item.id, item }, preview.slideIndex || 0);
    }
  } finally {
    goLiveBtn.disabled = false;
  }
});

async function renderPreview() {
  if (!preview) {
    previewPanel.classList.add('hidden');
    return;
  }

  previewPanel.classList.remove('hidden');
  previewImage.classList.add('hidden');
  previewVideo.classList.add('hidden');
  previewLoader.classList.add('hidden');
  previewSlideIndicator.classList.add('hidden');
  previewIsLiveTag.classList.add('hidden');
  previewSpeakerNotes.classList.add('hidden');
  previewDeckTools.classList.add('hidden');

  const liveVis = stageState?.visual;

  if (preview.type === 'deck') {
    const deck = library.decks.find((d) => d.id === preview.itemId);
    if (!deck || !deck.slides.length) return closePreview();
    previewTitle.textContent = deck.title;

    const total = deck.slides.length;
    preview.slideIndex = Math.max(0, Math.min(preview.slideIndex, total - 1));
    const currentSlide = deck.slides[preview.slideIndex];

    const url = await getObjectUrl(currentSlide.assetId);
    if (url) {
      previewImage.src = url;
      previewImage.classList.remove('hidden');
    }

    if (currentSlide.notes) {
      previewSpeakerNotesText.textContent = currentSlide.notes;
      previewSpeakerNotes.classList.remove('hidden');
    }

    previewSlideIndicator.textContent = `שקף ${preview.slideIndex + 1} מתוך ${total}`;
    previewSlideIndicator.classList.remove('hidden');
    previewDeckTools.classList.remove('hidden');
    previewPrevBtn.disabled = preview.slideIndex <= 0;
    previewNextBtn.disabled = preview.slideIndex >= total - 1;

    const isExactLive =
      liveVis?.type === 'deck' && liveVis.itemId === deck.id && liveVis.slideIndex === preview.slideIndex;
    previewIsLiveTag.classList.toggle('hidden', !isExactLive);
    goLiveBtn.disabled = false;
    goLiveLabel.textContent = isExactLive
      ? `שקף ${preview.slideIndex + 1} כבר בשידור (רענן)`
      : `הצג על המסך (שקף ${preview.slideIndex + 1})`;

    if (renderedPreviewDeckId !== deck.id || renderedPreviewSlideCount !== total) {
      renderedPreviewDeckId = deck.id;
      renderedPreviewSlideCount = total;
      previewThumbStrip.innerHTML = '';

      const urls = await Promise.all(deck.slides.map((s) => getObjectUrl(s.thumbId || s.assetId)));
      const frag = document.createDocumentFragment();
      deck.slides.forEach((_s, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'thumb-item';
        const img = document.createElement('img');
        if (urls[idx]) img.src = urls[idx];
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = `שקף ${idx + 1}`;
        btn.appendChild(img);

        const num = document.createElement('span');
        num.className = 'thumb-num';
        num.textContent = String(idx + 1);
        btn.appendChild(num);

        const liveTag = document.createElement('span');
        liveTag.className = 'thumb-live-dot hidden';
        liveTag.textContent = 'LIVE';
        btn.appendChild(liveTag);

        btn.addEventListener('click', () => {
          preview.slideIndex = idx;
          renderPreview();
        });
        frag.appendChild(btn);
      });
      previewThumbStrip.appendChild(frag);
    }

    const buttons = previewThumbStrip.querySelectorAll('.thumb-item');
    buttons.forEach((btn, idx) => {
      const isThumbLive = liveVis?.type === 'deck' && liveVis.itemId === deck.id && liveVis.slideIndex === idx;
      btn.classList.toggle('is-preview', idx === preview.slideIndex);
      btn.classList.toggle('is-live', isThumbLive);
      btn.querySelector('.thumb-live-dot')?.classList.toggle('hidden', !isThumbLive);
      if (idx === preview.slideIndex) {
        requestAnimationFrame(() => btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }));
      }
    });
  }
}

// --- Render Pinned Top Dock State (Live Program + Background Add/Switch + Background Music) ---
function updateVideoProgressUI(currentTime, duration, playing, muted) {
  videoTimeCurrent.textContent = formatTime(currentTime);
  videoTimeDuration.textContent = formatTime(duration);
  if (!isScrubbingVideo) {
    videoSeekSlider.max = String(Math.max(1, duration || 0));
    videoSeekSlider.value = String(Math.min(currentTime || 0, Math.max(1, duration || 0)));
  }
  setIconIfChanged(videoPlayIcon, playing ? 'pause' : 'play', 15);
  const nextLbl = playing ? 'השהה' : 'נגן';
  if (videoPlayLabel.textContent !== nextLbl) videoPlayLabel.textContent = nextLbl;
  if (typeof muted === 'boolean') {
    setIconIfChanged(videoMuteIcon, muted ? 'mute' : 'volume', 15);
    videoMuteBtn.classList.toggle('is-muted', muted);
  }
}

// --- Pinch-to-zoom on the live slide, mirrored live on the stage ---
const liveThumbWrap = liveSlideThumb.parentElement;
let zoomSeq = 0;
let zoomTimer = null;
let zoomPending = null;
let zoomLastSentAt = 0;
let zoomKey = '';
let zoomHoldUntil = 0; // ignore the stage's zoom echo right after our own gesture / a slide change

function nextZoomSeq() {
  zoomSeq = Math.max(zoomSeq + 1, Date.now());
  return zoomSeq;
}
function zoomGeometry() {
  const W = liveThumbWrap.clientWidth || 1;
  const H = liveThumbWrap.clientHeight || 1;
  return { W, H, rect: contentRect(W, H, liveSlideThumb.naturalWidth, liveSlideThumb.naturalHeight) };
}
function paintZoom(view) {
  const { W, H, rect } = zoomGeometry();
  liveSlideThumb.style.transform = isFit(view) ? '' : transformCss(viewToTransform(view, rect, W, H));
  zoomResetBtn.classList.toggle('hidden', isFit(view));
}
function sendZoom(view, final) {
  const payload = { type: 'remote:zoom', scale: view.scale, cx: view.cx, cy: view.cy, final, zseq: nextZoomSeq() };
  client?.send(payload, { isBackground: false });
}
function queueLiveZoom(view) {
  zoomPending = view;
  if (zoomTimer) return;
  // ~25 updates/s, latest wins (no ack/retry: the next frame supersedes a lost one)
  zoomTimer = setTimeout(() => {
    zoomTimer = null;
    if (!zoomPending) return;
    zoomLastSentAt = Date.now();
    sendZoom(zoomPending, false);
    zoomPending = null;
  }, Math.max(0, 40 - (Date.now() - zoomLastSentAt)));
}
const zoomGesture = createZoomGesture(liveThumbWrap, {
  getGeometry: zoomGeometry,
  isEnabled: () => stageState?.visual?.type === 'deck' && Boolean(client?.connected),
  onView: (view) => {
    paintZoom(view);
    queueLiveZoom(view);
  },
  onEnd: (view) => {
    // The very last position goes reliably (acked + retried), so the stage always ends exactly where the phone is.
    clearTimeout(zoomTimer);
    zoomTimer = null;
    zoomPending = null;
    zoomHoldUntil = Date.now() + 1500;
    sendZoom(view, true);
  },
});
zoomResetBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  zoomGesture.reset(true);
});
window.addEventListener('resize', () => paintZoom(zoomGesture.getView()));
liveSlideThumb.addEventListener('load', () => paintZoom(zoomGesture.getView()));

/** Called on every render of the stage state: zoom resets with the slide, and follows the stage after a reconnect. */
function syncZoomWithStage(vis) {
  const key = vis?.type === 'deck' ? `${vis.itemId}:${vis.slideIndex || 0}` : '';
  if (key !== zoomKey) {
    zoomKey = key;
    zoomGesture.reset(false);
    paintZoom(FIT_VIEW);
    zoomHoldUntil = Date.now() + 1500;
    return;
  }
  const z = stageState?.zoom;
  if (key && z && !zoomGesture.isActive() && Date.now() > zoomHoldUntil) {
    const cur = zoomGesture.getView();
    if (Math.abs(cur.scale - z.scale) > 0.01 || Math.abs(cur.cx - z.cx) > 0.01 || Math.abs(cur.cy - z.cy) > 0.01) {
      zoomGesture.setView(z);
      paintZoom(zoomGesture.getView());
    }
  }
}

async function renderPresenterStrip(deck, slideIndex) {
  const curSlide = deck?.slides?.[slideIndex];
  const nextSlide = deck?.slides?.[slideIndex + 1];

  if (curSlide) {
    const curUrl = await getObjectUrl(curSlide.assetId);
    if (curUrl) liveSlideThumb.src = curUrl;
    if (curSlide.notes) {
      liveSpeakerNotesText.textContent = curSlide.notes;
      liveSpeakerNotes.classList.remove('hidden');
    } else {
      liveSpeakerNotes.classList.add('hidden');
    }
  } else {
    liveSpeakerNotes.classList.add('hidden');
  }

  if (nextSlide) {
    const nextUrl = await getObjectUrl(nextSlide.thumbId || nextSlide.assetId);
    if (nextUrl) nextSlideThumb.src = nextUrl;
    nextSlideThumb.classList.remove('hidden');
    nextSlideEnd.classList.add('hidden');
  } else {
    nextSlideThumb.classList.add('hidden');
    nextSlideEnd.classList.remove('hidden');
  }
}

function renderDockControls() {
  const vis = stageState?.visual || { type: 'idle' };
  const isLive = vis.type !== 'idle';
  const hasCustomBg = library.backgrounds.length > 0 || Boolean(stageState?.masterBackgroundAssetId);

  // Master Background add/change button vs Clear-to-Background button
  quickAddBgBtn.classList.toggle('hidden', isLive);
  clearToBgBtn.classList.toggle('hidden', !isLive);
  clearToBgBtn.disabled = !isLive;
  quickAddBgLabel.textContent = hasCustomBg ? 'החלף רקע' : 'הוסף רקע';

  // Background Music Strip: Empty "+ הוסף מוזיקת רקע" vs Active Player
  const aud = stageState?.audio || {};
  const localAud = getActiveAudioItem();
  const stageHasTrack = Boolean(aud.assetId || aud.url);
  const hasAnyAudio = stageHasTrack || Boolean(localAud);

  musicEmptyState.classList.toggle('hidden', hasAnyAudio);
  musicPlayerState.classList.toggle('hidden', !hasAnyAudio);
  musicStrip.classList.toggle('is-playing', Boolean(aud.playing));
  musicEq.classList.toggle('playing', Boolean(aud.playing));

  if (hasAnyAudio) {
    const isYt = stageHasTrack ? aud.sourceType === 'youtube' : localAud?.kind === 'youtube';
    const title = stageHasTrack ? aud.title : localAud?.title;
    audioTrackTitle.textContent = title || 'מוזיקת רקע';
    audioSourceTag.classList.toggle('hidden', !isYt);

    audioPlayPauseBtn.disabled = false;
    audioStopBtn.disabled = !stageHasTrack || (!aud.playing && !aud.pausedByVideo);
    audioFadeBtn.disabled = !stageHasTrack || !aud.playing || Boolean(aud.fadingOut);
    audioLoopBtn.classList.toggle('loop-on', aud.loop !== false);
    setIconIfChanged(audioPlayIcon, aud.playing ? 'pause' : 'play', 14);

    if (!stageHasTrack) {
      audioTrackMeta.textContent = isYt ? 'YouTube שמע · הקש ▶ לניגון' : 'מוכן במסך · הקש ▶ לניגון';
    } else if (aud.fadingOut) {
      audioTrackMeta.textContent = 'דועך בהדרגה...';
    } else if (aud.fadingIn) {
      audioTrackMeta.textContent = 'חוזר בעלייה הדרגתית...';
    } else if (aud.playing) {
      audioTrackMeta.textContent = aud.duration > 0
        ? `מתנגן · ${formatTime(aud.currentTime)} / ${formatTime(aud.duration)}`
        : 'מתנגן ברקע...';
    } else if (aud.pausedByVideo) {
      audioTrackMeta.textContent = 'הושהתה בזמן סרטון · תחזור בסיומו';
    } else {
      audioTrackMeta.textContent = 'מושהה · מוכן לניגון';
    }

    if (!isDraggingVolume && typeof aud.volume === 'number') {
      audioVolumeSlider.value = String(aud.volume);
      audioVolumePct.textContent = `${Math.round(aud.volume * 100)}%`;
    }
  }
}

function renderStageState() {
  if (!stageState) {
    renderDockControls();
    return;
  }
  stageUnlockWarn.classList.toggle('hidden', Boolean(stageState.stageAudioUnlocked));
  qrToggleBtn.classList.toggle('qr-active', Boolean(stageState.showQr));
  qrToggleLabel.textContent = 'QR';
  qrToggleBtn.setAttribute('aria-pressed', String(Boolean(stageState.showQr)));

  const vis = stageState.visual || { type: 'idle' };
  syncZoomWithStage(vis);
  const isLive = vis.type !== 'idle';
  liveCard.classList.toggle('is-live', isLive);
  liveDeckControls.classList.add('hidden');
  liveVideoControls.classList.add('hidden');
  liveVideoVolRow.classList.add('hidden');

  const badgeIconWrap = liveBadge.querySelector('.badge-ic');

  if (!isLive) {
    liveBadge.className = 'status-badge badge-idle';
    setIconIfChanged(badgeIconWrap, 'background', 13);
    liveBadgeText.textContent = 'רקע ראשי';
    const activeBgObj = library.backgrounds.find((b) => b.assetId === stageState.masterBackgroundAssetId);
    liveTitle.textContent = activeBgObj ? `רקע פעיל: ${activeBgObj.title}` : 'המסך מציג את הרקע הראשי';
  } else if (vis.type === 'image') {
    liveBadge.className = 'status-badge badge-live';
    setIconIfChanged(badgeIconWrap, 'radio', 13);
    liveBadgeText.textContent = 'בשידור חי · LIVE';
    liveTitle.textContent = vis.title;
  } else if (vis.type === 'deck') {
    liveBadge.className = 'status-badge badge-live';
    setIconIfChanged(badgeIconWrap, 'radio', 13);
    liveBadgeText.textContent = 'מצגת בשידור · LIVE';
    liveTitle.textContent = vis.title;
    liveDeckControls.classList.remove('hidden');
    const total = Math.max(1, vis.slideCount || 1);
    liveSlideCounter.textContent = `${(vis.slideIndex || 0) + 1} / ${total}`;
    livePrevSlideBtn.disabled = vis.slideIndex <= 0;
    liveNextSlideBtn.disabled = vis.slideIndex >= total - 1;
    const deck = library.decks.find((d) => d.id === vis.itemId);
    if (deck) renderPresenterStrip(deck, vis.slideIndex || 0);
  } else if (vis.type === 'link') {
    liveBadge.className = 'status-badge badge-live';
    setIconIfChanged(badgeIconWrap, 'radio', 13);
    liveBadgeText.textContent = vis.linkKind === 'youtube' ? 'YouTube בשידור · LIVE' : 'קישור בשידור · LIVE';
    liveTitle.textContent =
      vis.linkNote === 'window'
        ? `${vis.title} (חלון נפרד)`
        : vis.linkNote === 'fallback'
        ? `${vis.title} (לחצו על המסך לפתיחה)`
        : vis.title;

    if (vis.linkKind === 'youtube' && !vis.linkNote) {
      liveVideoControls.classList.remove('hidden');
      liveVideoVolRow.classList.remove('hidden');
      updateVideoProgressUI(vis.currentTime || 0, vis.duration || 0, Boolean(vis.playing), Boolean(vis.ytMuted));
      if (!isDraggingYtVolume && typeof vis.ytVolume === 'number') {
        ytVolumeSlider.value = String(vis.ytVolume);
        ytVolumePct.textContent = vis.ytMuted ? 'מושתק' : `${Math.round(vis.ytVolume)}%`;
      }
    }
  } else if (vis.type === 'video') {
    liveBadge.className = 'status-badge badge-live';
    setIconIfChanged(badgeIconWrap, 'radio', 13);
    liveBadgeText.textContent = 'וידאו בשידור · LIVE';
    liveTitle.textContent = vis.title;
    liveVideoControls.classList.remove('hidden');
    updateVideoProgressUI(vis.currentTime, vis.duration, vis.playing, vis.muted);
  }

  renderDockControls();
  if (preview) renderPreview();
  updateRowStatesOnly();
}

// --- Delete Entry (Triggered ONLY via Swipe Confirmation Stop) ---
async function deleteEntry(entry) {
  if (entry.type === 'link') {
    if (!sendLinksOp({ op: 'remove', id: entry.id })) return;
    library.order = removeFromOrder(library.order, entry.uKey);
    await saveLibrary(library);
    showToast('הקישור הוסר');
    return;
  }

  const catKey = ITEM_TYPES[entry.type]?.key;
  if (!catKey) return;
  const list = library[catKey];
  const idx = list.findIndex((x) => x.id === entry.id);
  if (idx === -1) return;
  const [removed] = list.splice(idx, 1);

  if (removed.assetId) await deleteBlob(removed.assetId);
  if (removed.thumbId) await deleteBlob(removed.thumbId);
  if (Array.isArray(removed.slides)) {
    for (const s of removed.slides) {
      if (s.assetId) await deleteBlob(s.assetId);
      if (s.thumbId) await deleteBlob(s.thumbId);
    }
  }

  if (stageState?.visual?.itemId === entry.id) client?.send({ type: 'remote:clear-visual' });
  if (preview?.itemId === entry.id) closePreview();

  library.order = removeFromOrder(library.order, entry.uKey);
  await saveLibrary(library);
  lastListStructureSig = '';
  await renderUnifiedList(true);
  showToast('הפריט נמחק');
}

// --- Long-Press Drag Reorder Commit (Instant zero-snap-back UI + async IndexedDB persist!) ---
async function applyUnifiedReorder(fromIndex, toIndex) {
  const fullList = buildUnifiedList(library, links);
  const fromEntry = currentVisibleEntries[fromIndex];
  const toEntry = currentVisibleEntries[toIndex];
  if (!fromEntry || !toEntry || fromEntry.uKey === toEntry.uKey) return;

  const fullFrom = fullList.findIndex((e) => e.uKey === fromEntry.uKey);
  const fullTo = fullList.findIndex((e) => e.uKey === toEntry.uKey);
  if (fullFrom === -1 || fullTo === -1) return;

  library.order = reorderUnifiedKeys(fullList, fullFrom, fullTo);

  // Immediately re-render DOM BEFORE awaiting IndexedDB write so the dropped card NEVER snaps back!
  lastListStructureSig = '';
  const renderDone = renderUnifiedList(true);

  if (client?.connected && (fromEntry.type === 'link' || toEntry.type === 'link')) {
    const orderedLinkIds = library.order
      .filter((k) => k.startsWith('link:'))
      .map((k) => k.slice(5));
    if (orderedLinkIds.length) sendLinksOp({ op: 'reorder', ids: orderedLinkIds });
  }

  await Promise.all([renderDone, saveLibrary(library)]);
  // Recalculate background pre-sync order so upcoming items match the new rundown order!
  schedulePresync();
}

// --- Fast State Patching on Existing Tiles (Zero DOM thrashing!) ---
function isEntryFullySynced(type, id, assetId) {
  if (type === 'link') return true;
  if (type === 'deck') {
    const d = library.decks.find((x) => x.id === id);
    return Boolean(d?.slides?.length && d.slides.every((s) => stageCachedAssets.has(s.assetId)));
  }
  return Boolean(assetId && stageCachedAssets.has(assetId));
}

function updateRowStatesOnly() {
  const liveVis = stageState?.visual;
  const rows = unifiedListEl.querySelectorAll('.swipe-item');

  rows.forEach((row) => {
    const type = row.dataset.type;
    const id = row.dataset.id;
    const assetId = row.dataset.assetId || '';

    const isLive = Boolean(
      (type === 'deck' && liveVis?.type === 'deck' && liveVis.itemId === id) ||
      (type === 'image' && liveVis?.type === 'image' && liveVis.itemId === id) ||
      (type === 'video' && liveVis?.type === 'video' && liveVis.itemId === id) ||
      (type === 'link' && (liveVis?.type === 'link' || liveVis?.type === 'video') && liveVis.itemId === id)
    );

    const isPrev = Boolean(preview && preview.type === type && preview.itemId === id);
    const nextState = isLive ? 'live' : isPrev ? 'prev' : 'idle';

    if (row.dataset.rState !== nextState) {
      row.dataset.rState = nextState;
      row.classList.toggle('is-live', isLive);
      row.classList.toggle('is-preview', isPrev);

      const pill = row.querySelector('.state-pill');
      if (pill) {
        if (isLive) {
          pill.className = 'state-pill pill-live';
          pill.innerHTML = `${svgIcon('radio', 11)}<span>LIVE</span>`;
        } else if (isPrev) {
          pill.className = 'state-pill pill-preview';
          pill.innerHTML = `${svgIcon('eye', 11)}<span>תצוגה</span>`;
        } else {
          pill.className = 'state-pill hidden';
          pill.textContent = '';
        }
      }

      const playBtn = row.querySelector('.row-play-btn');
      if (playBtn) {
        playBtn.classList.toggle('is-live-btn', isLive);
        playBtn.innerHTML = isLive
          ? `${svgIcon('radio', 13)}<span>בשידור</span>`
          : `${svgIcon('play', 13)}<span>הפעל</span>`;
      }
    }

    if (type !== 'link') {
      const readyStr = isEntryFullySynced(type, id, assetId) ? '1' : '0';
      if (row.dataset.rSync !== readyStr) {
        row.dataset.rSync = readyStr;
        const syncPill = row.querySelector('.row-sync-pill');
        if (syncPill) syncPill.classList.toggle('hidden', readyStr !== '1');
      }
    }
  });
}

// --- Tile Type Icon Helper ---
const TYPE_SVG_MAP = {
  deck: 'slides',
  image: 'image',
  video: 'video',
  link: 'link',
};

// --- Render Unified Rundown List (NO backgrounds or audio here!) ---
async function renderUnifiedList(force = false) {
  const allEntries = buildUnifiedList(library, links);
  currentVisibleEntries = allEntries;

  const sig = JSON.stringify(
    allEntries.map((e) => [e.uKey, e.item.title, e.item.url || '', e.item.slides?.length || 0, e.item.mode || ''])
  );

  listTotalCount.textContent =
    allEntries.length === 1 ? 'פריט אחד ברשימה' : `${allEntries.length} פריטים ברשימה`;

  if (!force && sig === lastListStructureSig) {
    updateRowStatesOnly();
    return;
  }
  lastListStructureSig = sig;

  if (allEntries.length === 0) {
    unifiedListEl.innerHTML = '';
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.innerHTML = `
      <div class="empty-state-ic">${svgIcon('slides', 26)}</div>
      <div><strong>הרשימה ריקה ומוכנה לאירוע</strong></div>
      <div>לחצו על <strong>"+ הוסף תוכן לרשימה"</strong> למעלה כדי להוסיף מצגות, תמונות, סרטונים או קישורים.</div>
    `;
    unifiedListEl.appendChild(empty);
    return;
  }

  // Resolve thumbnails BEFORE touching the live DOM -> ZERO blank-list flash!
  const thumbUrls = await Promise.all(
    allEntries.map((entry) => {
      if (entry.type === 'deck') {
        const s0 = entry.item.slides?.[0];
        return s0 ? getObjectUrl(s0.thumbId || s0.assetId) : Promise.resolve(null);
      }
      if (entry.type === 'image') {
        return getObjectUrl(entry.item.thumbId || entry.item.assetId);
      }
      return Promise.resolve(null);
    })
  );

  // Abort stale render if another list mutation happened while thumbnails resolved
  if (lastListStructureSig !== sig) return;

  const frag = document.createDocumentFragment();

  allEntries.forEach((entry, index) => {
    const meta = ITEM_TYPES[entry.type];
    const iconName = TYPE_SVG_MAP[entry.type] || 'link';
    const wrapper = document.createElement('div');
    wrapper.className = 'swipe-item';
    wrapper.dataset.uKey = entry.uKey;
    wrapper.dataset.type = entry.type;
    wrapper.dataset.id = entry.id;
    if (entry.item.assetId) wrapper.dataset.assetId = entry.item.assetId;

    // Swipe Confirmation Tray: Delete Confirm + Rename + Cancel
    const actions = document.createElement('div');
    actions.className = 'swipe-actions';
    actions.innerHTML = `
      <div class="swipe-actions-inner">
        <button class="swipe-confirm-btn" type="button" aria-label="אישור מחיקה">
          ${svgIcon('trash', 15)}
          <span>מחק?</span>
        </button>
        <button class="swipe-rename-btn" type="button" aria-label="שינוי שם">
          ${svgIcon('rename', 14)}
          <span>שם</span>
        </button>
        <button class="swipe-cancel-btn" type="button">ביטול</button>
      </div>
    `;

    const surface = document.createElement('div');
    surface.className = 'swipe-surface';

    // 1. Thumbnail
    const thumb = document.createElement('div');
    thumb.className = 'row-thumb';
    if (entry.type === 'link') {
      attachThumb(thumb, entry.item);
    } else if (thumbUrls[index]) {
      const img = document.createElement('img');
      img.src = thumbUrls[index];
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = '';
      thumb.classList.add('has-img');
      thumb.appendChild(img);
    } else {
      const ph = document.createElement('span');
      ph.className = 'row-thumb-ph';
      ph.innerHTML = svgIcon(iconName, 20);
      thumb.appendChild(ph);
    }

    // 2. Title + Type Pill + Synced indicator + Live State Pill
    const body = document.createElement('div');
    body.className = 'row-body';
    const titleEl = document.createElement('div');
    titleEl.className = 'row-title';
    titleEl.dir = 'auto';
    titleEl.textContent = entry.item.title || entry.item.url || 'ללא שם';

    const metaRow = document.createElement('div');
    metaRow.className = 'row-meta';

    const typePill = document.createElement('span');
    typePill.className = `type-pill ${meta.badgeClass}`;
    let pillIcon = iconName;
    let pillLabel = meta.label;
    if (entry.type === 'deck') {
      pillLabel = `מצגת · ${entry.item.slides?.length || 0} שקפים`;
    } else if (entry.type === 'link') {
      const info = classifyUrl(entry.item.url);
      if (info.kind === 'youtube') {
        pillIcon = 'video';
        pillLabel = 'YouTube';
      } else if (info.kind === 'slides') {
        pillIcon = 'slides';
        pillLabel = 'Google Slides';
      } else if (info.kind === 'video') {
        pillIcon = 'video';
        pillLabel = 'וידאו ברשת';
      } else {
        pillIcon = 'globe';
        pillLabel = hostOf(entry.item.url) || 'אתר';
      }
    }
    typePill.innerHTML = `${svgIcon(pillIcon, 11)}<span>${pillLabel}</span>`;
    metaRow.appendChild(typePill);

    if (entry.type !== 'link') {
      const syncPill = document.createElement('span');
      syncPill.className = 'row-sync-pill hidden';
      syncPill.innerHTML = `${svgIcon('synced', 11)}<span>מוכן</span>`;
      metaRow.appendChild(syncPill);

      const uploadPill = document.createElement('span');
      uploadPill.className = 'row-upload-pill hidden';
      metaRow.appendChild(uploadPill);
    }

    const statePill = document.createElement('span');
    statePill.className = 'state-pill hidden';
    metaRow.appendChild(statePill);

    body.append(titleEl, metaRow);

    // 3. Action Buttons Group: Dedicated Play Button ONLY activates playback! (Plus optional Eye preview for decks)
    const btnGroup = document.createElement('div');
    btnGroup.className = 'row-actions-group no-swipe no-drag';

    if (entry.type === 'deck') {
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'row-preview-btn no-swipe no-drag';
      prevBtn.title = 'עיון בשקפים בטלפון בלבד';
      prevBtn.setAttribute('aria-label', 'עיון בשקפים בטלפון');
      prevBtn.innerHTML = svgIcon('eye', 16);
      prevBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeAnyOpenSwipe();
        const liveVis = stageState?.visual;
        const isLive = liveVis?.type === 'deck' && liveVis.itemId === entry.id;
        openPreview('deck', entry.id, isLive ? liveVis.slideIndex || 0 : 0);
      });
      btnGroup.appendChild(prevBtn);
    }

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'row-play-btn no-swipe no-drag';
    playBtn.innerHTML = `${svgIcon('play', 13)}<span>הפעל</span>`;
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAnyOpenSwipe();
      const liveVis = stageState?.visual;
      const slideIdx = entry.type === 'deck' && liveVis?.itemId === entry.id ? liveVis.slideIndex || 0 : 0;
      playEntryLive(entry, slideIdx, playBtn);
    });
    btnGroup.appendChild(playBtn);

    const uploadBar = document.createElement('div');
    uploadBar.className = 'row-upload-bar hidden';
    uploadBar.innerHTML = '<div class="row-upload-fill"></div>';

    surface.append(thumb, body, btnGroup, uploadBar);
    wrapper.append(actions, surface);

    // Conflict-free Long-Press Floating Drag-to-Reorder
    const dragCtrl = attachLongPressDrag(unifiedListEl, wrapper, index, {
      scrollContainer: controllerMain,
      onDragStart: () => closeAnyOpenSwipe(),
      onReorder: (fromIdx, toIdx) => applyUnifiedReorder(fromIdx, toIdx),
    });

    // Swipe-to-Delete with Confirmation Stop + Rename (Tapping the tile body itself NEVER plays!)
    attachSwipeDelete(wrapper, surface, {
      label: entry.item.title || 'פריט',
      isDragActive: () => dragCtrl.isDragging(),
      canDelete: () => entry.type !== 'link' || Boolean(client?.connected),
      canRename: () => entry.type !== 'link' || Boolean(client?.connected),
      onBlocked: () => showToast('צריך להיות מחובר למסך כדי לערוך קישור'),
      onDelete: () => deleteEntry(entry),
      onRename: () => openSheet('rename', entry),
      onTap: () => {
        // Deliberately no-op: ONLY the dedicated "הפעל" button starts playback!
      },
    });

    frag.appendChild(wrapper);
  });

  unifiedListEl.replaceChildren(frag);
  updateRowStatesOnly();
  for (const [id, info] of activeTileProgress.entries()) {
    setTileUploadProgress(id, info.pct, info.text);
  }
}

// Close any swiped row when tapping outside + immediately yield background pre-sync on any button tap!
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest?.('.swipe-item')) closeAnyOpenSwipe();
  if (e.target.closest?.('button, input[type="range"]')) {
    client?.noteUserActivity(3000);
  }
});

// --- Boot ---
async function init() {
  hydrateStaticIcons();
  library = await loadLibrary();
  renderDockControls();
  await renderUnifiedList(true);

  const params = new URLSearchParams(window.location.search);
  const urlCode = (params.get('session') || '').trim().toUpperCase();
  const hashSecret = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('k') || '';
  const savedCode = (() => { try { return localStorage.getItem(LAST_SESSION_KEY); } catch { return null; } })();
  const savedSecret = (() => { try { return localStorage.getItem(LAST_SECRET_KEY) || ''; } catch { return ''; } })();
  const bParam = Number(params.get('b') || 0);
  if (urlCode && hashSecret) {
    // Fresh QR scan: the secret in the link wins.
    connectToSession(urlCode, hashSecret.trim().toUpperCase(), bParam);
  } else if (savedCode && savedSecret && (!urlCode || urlCode === savedCode)) {
    connectToSession(savedCode, savedSecret, bParam);
  } else {
    showPairPrompt(urlCode ? '⚠ הקישור חסר קוד אבטחה (או שהמסך החליף קוד). סרקו שוב את ה-QR מהמסך.' : '');
    if (urlCode) pairCodeInput.value = urlCode;
  }
}

init();
