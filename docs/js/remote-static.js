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
import { convertPresentationFile, createThumbnailBlob } from './client-converter.js';
import { RemoteClient } from './p2p.js';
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
const connShortText = document.getElementById('connShortText');
const connNotice = document.getElementById('connNotice');
const sessionBadge = document.getElementById('sessionBadge');
const qrToggleBtn = document.getElementById('qrToggleBtn');
const qrToggleLabel = document.getElementById('qrToggleLabel');
const bgQuickBtn = document.getElementById('bgQuickBtn');
const settingsBtn = document.getElementById('settingsBtn');
const pairPrompt = document.getElementById('pairPrompt');
const pairForm = document.getElementById('pairForm');
const pairCodeInput = document.getElementById('pairCodeInput');
const controllerMain = document.getElementById('controllerMain');
const stageUnlockWarn = document.getElementById('stageUnlockWarn');
const transferBanner = document.getElementById('transferBanner');
const transferProgressFill = document.getElementById('transferProgressFill');
const transferProgressText = document.getElementById('transferProgressText');

// Live program & Presenter Controls DOM (Inside Sticky Top Dock)
const liveCard = document.getElementById('liveCard');
const liveBadge = document.getElementById('liveBadge');
const liveBadgeText = document.getElementById('liveBadgeText');
const liveTitle = document.getElementById('liveTitle');
const clearToBgBtn = document.getElementById('clearToBgBtn');
const liveDeckControls = document.getElementById('liveDeckControls');
const liveSlideCounter = document.getElementById('liveSlideCounter');
const liveSlideThumb = document.getElementById('liveSlideThumb');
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

// Integrated Sticky Background Music Strip DOM
const musicStrip = document.querySelector('.music-strip');
const musicEq = document.getElementById('musicEq');
const audioTrackTitle = document.getElementById('audioTrackTitle');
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
const bgPickerView = document.getElementById('bgPickerView');
const bgUploadNewBtn = document.getElementById('bgUploadNewBtn');
const bgRestoreDefaultBtn = document.getElementById('bgRestoreDefaultBtn');
const bgPickerList = document.getElementById('bgPickerList');
const settingsView = document.getElementById('settingsView');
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
let bgSyncPending = false;
let linksOpTimer = null;
const stageCachedAssets = new Set();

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

// --- Asset Transfer & Adjacent Slide Preloading ---
async function ensureAssetOnStage(assetId, label = 'קובץ', showProgress = true) {
  if (!client || !client.connected) {
    showToast('מסך הבמה לא מחובר כרגע');
    return false;
  }
  if (!assetId || stageCachedAssets.has(assetId)) return true;

  const blob = await getBlob(assetId);
  if (!blob) {
    showToast('הקובץ לא נמצא בזיכרון המכשיר');
    return false;
  }

  const isLarge = blob.size > 160 * 1024;
  if (showProgress && isLarge) setProgress(true, 6, `מעביר ${label} למסך...`);

  try {
    await client.sendAsset(assetId, blob, (pct) => {
      if (showProgress && isLarge) setProgress(true, pct, `מעביר ${label} למסך (${pct}%)...`);
    });
    stageCachedAssets.add(assetId);
    return true;
  } catch (err) {
    showToast(err.message || 'שגיאה בהעברת הקובץ למסך');
    return false;
  } finally {
    if (showProgress && isLarge) setProgress(false);
  }
}

function pretransferAdjacentSlides(deck, slideIndex) {
  if (!deck?.slides?.length || !client?.connected) return;
  const neighbors = [slideIndex + 1, slideIndex - 1, slideIndex + 2];
  (async () => {
    for (const idx of neighbors) {
      if (idx < 0 || idx >= deck.slides.length) continue;
      const assetId = deck.slides[idx].assetId;
      if (!stageCachedAssets.has(assetId)) {
        await ensureAssetOnStage(assetId, 'שקף', false);
      }
    }
  })();
}

// --- Connection ---
function setConnectionUI(mode, noticeText = '') {
  connBadge.className = `conn-chip is-${mode}`;
  if (mode === 'online') {
    connIcon.innerHTML = svgIcon('wifi', 13);
    connShortText.textContent = 'מחובר';
  } else if (mode === 'connecting') {
    connIcon.innerHTML = svgIcon('radio', 13);
    connShortText.textContent = 'מתחבר';
  } else {
    connIcon.innerHTML = svgIcon('wifiOff', 13);
    connShortText.textContent = 'מנותק';
  }
  if (noticeText) {
    connNotice.textContent = noticeText;
    connNotice.classList.remove('hidden');
  } else {
    connNotice.classList.add('hidden');
  }
}

function connectToSession(code, prefBroker = 0) {
  sessionId = code.trim().toUpperCase();
  brokerIndex = Number.isInteger(Number(prefBroker)) ? Number(prefBroker) : 0;
  sessionBadge.textContent = sessionId;
  pairPrompt.classList.add('hidden');
  controllerMain.classList.remove('hidden');

  const url = new URL(window.location.href);
  url.searchParams.set('session', sessionId);
  window.history.replaceState({}, '', url.toString());

  client = new RemoteClient(sessionId, {
    brokerIndex,
    onStatusChange: (status, detail) => {
      if (status === 'connected') {
        setConnectionUI('online', '');
        bgSyncPending = true;
        client.send({ type: 'remote:links-request' });
      } else if (status === 'reconnecting') {
        const reasons = {
          'peer-unavailable': 'מחפש את מסך הבמה — ודאו שדף המסך פתוח',
          timeout: 'החיבור מתעכב, עובר לשרת חלופי...',
          network: 'אין חיבור לרשת, מנסה שוב...',
          'socket-closed': 'החיבור נותק, מתחבר מחדש...',
        };
        setConnectionUI('offline', reasons[detail?.reason] || 'מתחבר מחדש למסך הבמה...');
      } else {
        setConnectionUI('connecting', 'מתחבר למסך הבמה...');
      }
    },
    onMessage: (msg) => {
      if (msg.type === 'links:sync' && Array.isArray(msg.links)) {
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
        stageState = msg.state;
        if (bgSyncPending) {
          bgSyncPending = false;
          const bg = library.backgrounds.find((b) => b.id === library.activeBackgroundId);
          if (bg && !stageState.bgLocked) {
            ensureAssetOnStage(bg.assetId, 'רקע ראשי', false).then((ok) => {
              if (ok) client.send({ type: 'remote:set-background', assetId: bg.assetId });
            });
          }
        }
        if (Array.isArray(msg.state.cachedAssetIds)) {
          msg.state.cachedAssetIds.forEach((id) => stageCachedAssets.add(id));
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
        if (msg.playing && !stageState.audio.fadingOut) {
          audioTrackMeta.textContent = `מתנגן ברקע · ${formatTime(msg.currentTime)} / ${formatTime(msg.duration)}`;
        }
      }
    },
  });
}

pairForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const code = pairCodeInput.value.trim().toUpperCase();
  if (code) connectToSession(code, 0);
});

// --- Bottom Sheet Management ---
const FILE_UPLOAD_SPECS = {
  decks: { accept: '.pptx,.ppsx,.odp,.pdf,.txt,.md,image/*', multiple: true },
  images: { accept: 'image/*', multiple: true },
  videos: { accept: 'video/mp4,video/webm,video/quicktime,video/*', multiple: false },
  audios: { accept: 'audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac', multiple: false },
  backgrounds: { accept: 'image/*', multiple: false },
};

function openSheet(mode = 'picker', payload = null) {
  closeAnyOpenSwipe();
  addPickerView.classList.add('hidden');
  linkFormView.classList.add('hidden');
  renameFormView.classList.add('hidden');
  bgPickerView.classList.add('hidden');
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
    addSheetTitle.textContent = 'שינוי שם להצגה ברשימה';
    renameInput.value = payload.item.title || '';
    renameFormView.classList.remove('hidden');
    setTimeout(() => {
      renameInput.focus();
      renameInput.select();
    }, 60);
  } else if (mode === 'backgrounds') {
    addSheetTitle.textContent = 'תמונת רקע ראשית';
    bgPickerView.classList.remove('hidden');
    renderBgPickerList();
  } else if (mode === 'settings') {
    addSheetTitle.textContent = 'הגדרות ואיפוס';
    settingsView.classList.remove('hidden');
  }

  addSheetBackdrop.classList.remove('hidden');
  addSheetBackdrop.setAttribute('aria-hidden', 'false');
}

function closeSheet() {
  addSheetBackdrop.classList.add('hidden');
  addSheetBackdrop.setAttribute('aria-hidden', 'true');
  renamingEntry = null;
}

openAddSheetBtn.addEventListener('click', () => openSheet('picker'));
bgQuickBtn.addEventListener('click', () => openSheet('backgrounds'));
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
    } else if (kind === 'backgrounds') {
      openSheet('backgrounds');
    } else {
      triggerFilePicker(kind);
    }
  });
});

bgUploadNewBtn.addEventListener('click', () => triggerFilePicker('backgrounds'));
bgRestoreDefaultBtn.addEventListener('click', async () => {
  library.activeBackgroundId = null;
  await saveLibrary(library);
  client?.send({ type: 'remote:set-background', assetId: null });
  showToast('רקע ברירת המחדל הופעל');
  closeSheet();
  updateRowStatesOnly();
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
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `bg-option-card${isActive ? ' is-active' : ''}`;
    btn.innerHTML = `<img class="bg-option-thumb" alt="" /><div class="bg-option-label"></div>`;
    if (url) btn.querySelector('img').src = url;
    btn.querySelector('.bg-option-label').textContent = isActive ? `✓ ${bg.title}` : bg.title;
    btn.addEventListener('click', async () => {
      await activateBackground(bg);
      closeSheet();
    });
    bgPickerList.appendChild(btn);
  }
}

async function activateBackground(bg) {
  library.activeBackgroundId = bg.isDefault ? null : bg.id;
  await saveLibrary(library);
  if (client?.connected) {
    if (bg.isDefault) {
      client.send({ type: 'remote:set-background', assetId: null });
    } else {
      const ok = await ensureAssetOnStage(bg.assetId, 'רקע ראשי', true);
      if (ok) client.send({ type: 'remote:set-background', assetId: bg.assetId });
    }
  }
  showToast('הרקע הראשי עודכן');
  updateRowStatesOnly();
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
    if (preview?.itemId === entry.id) previewTitle.textContent = nextTitle;
    showToast('השם עודכן');
  }
  closeSheet();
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
  closePreview();
  await clearAllData().catch(() => {});
  library = createEmptyLibrary();
  await saveLibrary(library);
  links = [];
  saveLinksCache([]);
  stageCachedAssets.clear();
  if (client?.connected) {
    client.send({ type: 'remote:reset-all' });
  }
  lastListStructureSig = '';
  await renderUnifiedList(true);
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
        slideObjs = await convertPresentationFile(first, (done, total) => {
          setProgress(true, Math.round((done / total) * 100), `ממיר שקף ${done} מתוך ${total}...`);
        });
      } else {
        const sorted = files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        slideObjs = sorted.map((blob) => ({ blob, notes: '' }));
        if (sorted.length > 1) title = `מצגת תמונות (${sorted.length} שקפים)`;
      }

      const deckId = makeId('deck');
      const slides = [];
      for (let i = 0; i < slideObjs.length; i++) {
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
      showToast(`המצגת "${title}" נוספה (${slides.length} שקפים)`);
    } else if (kind === 'images') {
      const newKeys = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setProgress(true, Math.round(((i + 1) / files.length) * 100), `שומר תמונה ${i + 1} מתוך ${files.length}...`);
        const id = makeId('img');
        const assetId = `${id}_blob`;
        await putBlob(assetId, file);
        let thumbId = null;
        const thumbBlob = await createThumbnailBlob(file);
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
      library.audios.unshift({ id, title: baseName(file.name), assetId, createdAt: Date.now() });
      library.order = prependToOrder(library.order, makeUnifiedKey('audio', id));
      await saveLibrary(library);
      showToast('מוזיקת הרקע נוספה לרשימה');
    } else if (kind === 'backgrounds') {
      const file = files[0];
      const id = makeId('bg');
      const assetId = `${id}_blob`;
      await putBlob(assetId, file);
      let thumbId = null;
      const thumbBlob = await createThumbnailBlob(file);
      if (thumbBlob) {
        thumbId = `${id}_t`;
        await putBlob(thumbId, thumbBlob);
      }
      library.backgrounds.unshift({ id, title: baseName(file.name), assetId, thumbId, createdAt: Date.now() });
      library.activeBackgroundId = id;
      library.order = prependToOrder(library.order, makeUnifiedKey('background', id));
      await saveLibrary(library);
      if (client?.connected) {
        const ok = await ensureAssetOnStage(assetId, 'רקע ראשי', true);
        if (ok) client.send({ type: 'remote:set-background', assetId });
      }
      showToast('הרקע הראשי עודכן');
    }

    lastListStructureSig = '';
    await renderUnifiedList(true);
  } catch (err) {
    console.error('[remote] Upload error:', err);
    showToast(err.message || 'שגיאה בהוספת הקובץ');
  } finally {
    setProgress(false);
  }
});

// --- Top Dock Controls (QR, Clear, Live Deck, Unified Video + YouTube, Background Music) ---
qrToggleBtn.addEventListener('click', () => client?.send({ type: 'remote:toggle-qr' }));
clearToBgBtn.addEventListener('click', () => {
  client?.send({ type: 'remote:clear-visual' });
  showToast('חוזר לרקע הראשי');
});

async function pushDeckSlideLive(deck, slideIndex) {
  if (!deck || !deck.slides.length) return;
  const idx = Math.max(0, Math.min(slideIndex, deck.slides.length - 1));
  const slide = deck.slides[idx];
  const ok = await ensureAssetOnStage(slide.assetId, `שקף ${idx + 1}`, true);
  if (!ok) return;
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

// Unified Video + YouTube Control Handlers
videoPlayPauseBtn.addEventListener('click', () => {
  if (isLiveYoutube()) {
    client?.send({ type: 'remote:yt-control', action: 'toggle' });
  } else {
    client?.send({ type: 'remote:video-control', action: 'toggle' });
  }
});

videoRestartBtn.addEventListener('click', () => {
  if (isLiveYoutube()) {
    client?.send({ type: 'remote:yt-control', action: 'restart' });
  } else {
    client?.send({ type: 'remote:video-control', action: 'restart' });
  }
});

videoMuteBtn.addEventListener('click', () => {
  if (isLiveYoutube()) {
    const muted = Boolean(stageState?.visual?.ytMuted);
    client?.send({ type: 'remote:yt-control', action: muted ? 'unmute' : 'mute' });
  } else {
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

ytVolumeSlider.addEventListener('pointerdown', () => { isDraggingYtVolume = true; });
ytVolumeSlider.addEventListener('input', () => {
  const val = Number(ytVolumeSlider.value);
  ytVolumePct.textContent = `${val}%`;
  client?.send({ type: 'remote:yt-control', action: 'volume', value: val });
});
ytVolumeSlider.addEventListener('change', () => { isDraggingYtVolume = false; });

// Background Music Controls
audioPlayPauseBtn.addEventListener('click', () => client?.send({ type: 'remote:audio-control', action: 'toggle' }));
audioFadeBtn.addEventListener('click', () => {
  client?.send({ type: 'remote:audio-control', action: 'fade-out' });
  showToast('דועך את מוזיקת הרקע בהדרגה...');
});
audioLoopBtn.addEventListener('click', () => client?.send({ type: 'remote:audio-control', action: 'loop' }));
audioStopBtn.addEventListener('click', () => client?.send({ type: 'remote:audio-control', action: 'stop' }));

audioVolumeSlider.addEventListener('pointerdown', () => { isDraggingVolume = true; });
audioVolumeSlider.addEventListener('input', () => {
  const val = Number(audioVolumeSlider.value);
  audioVolumePct.textContent = `${Math.round(val * 100)}%`;
  client?.send({ type: 'remote:audio-control', action: 'volume', value: val });
});
audioVolumeSlider.addEventListener('change', () => { isDraggingVolume = false; });

// --- Local Preview Panel ---
function openPreview(type, itemId, slideIndex = 0) {
  preview = { type, itemId, slideIndex };
  renderPreview();
  updateRowStatesOnly();
  previewPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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

async function playEntryLive(entry, slideIndex = 0) {
  if (entry.type === 'deck') {
    await pushDeckSlideLive(entry.item, slideIndex);
    showToast(`שקף ${slideIndex + 1} מוצג על המסך`);
  } else if (entry.type === 'image') {
    const ok = await ensureAssetOnStage(entry.item.assetId, 'תמונה', true);
    if (ok) {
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
    const ok = await ensureAssetOnStage(entry.item.assetId, 'סרטון', true);
    if (ok) {
      client.send({
        type: 'remote:go-live',
        visualType: 'video',
        itemId: entry.id,
        title: entry.item.title,
        assetId: entry.item.assetId,
      });
      showToast('הסרטון הופעל על המסך');
    }
  } else if (entry.type === 'audio') {
    const isCurrent = stageState?.audio?.itemId === entry.id;
    if (isCurrent) {
      client?.send({ type: 'remote:audio-control', action: 'toggle' });
    } else {
      const ok = await ensureAssetOnStage(entry.item.assetId, 'מוזיקת רקע', true);
      if (ok) {
        client.send({
          type: 'remote:audio-control',
          action: 'play-track',
          itemId: entry.id,
          title: entry.item.title,
          assetId: entry.item.assetId,
        });
        showToast(`מנגן ברקע: ${entry.item.title}`);
      }
    }
  } else if (entry.type === 'background') {
    await activateBackground(entry.item);
  } else if (entry.type === 'link') {
    if (!client?.connected) {
      showToast('לא מחובר למסך');
      return;
    }
    client.send({
      type: 'remote:open-link',
      itemId: entry.id,
      title: entry.item.title,
      url: entry.item.url,
      mode: entry.item.mode || 'auto',
    });
    showToast('הקישור נשלח למסך');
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

  if (preview.type === 'image') {
    const img = library.images.find((i) => i.id === preview.itemId);
    if (!img) return closePreview();
    previewTitle.textContent = img.title;
    const url = await getObjectUrl(img.assetId);
    if (url) {
      previewImage.src = url;
      previewImage.classList.remove('hidden');
    }
    goLiveBtn.disabled = false;
    goLiveLabel.textContent = 'הצג תמונה על המסך';
    previewIsLiveTag.classList.toggle('hidden', !(liveVis?.type === 'image' && liveVis.itemId === img.id));
    return;
  }

  if (preview.type === 'video') {
    const vid = library.videos.find((v) => v.id === preview.itemId);
    if (!vid) return closePreview();
    previewTitle.textContent = vid.title;
    const url = await getObjectUrl(vid.assetId);
    if (url && previewVideo.getAttribute('src') !== url) previewVideo.src = url;
    previewVideo.classList.remove('hidden');
    goLiveBtn.disabled = false;
    goLiveLabel.textContent = 'הפעל סרטון על המסך';
    previewIsLiveTag.classList.toggle('hidden', !(liveVis?.type === 'video' && liveVis.itemId === vid.id));
    return;
  }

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

// --- Render Sticky Dock State (Live Program + Video/YouTube + Background Music) ---
function updateVideoProgressUI(currentTime, duration, playing, muted) {
  videoTimeCurrent.textContent = formatTime(currentTime);
  videoTimeDuration.textContent = formatTime(duration);
  if (!isScrubbingVideo) {
    videoSeekSlider.max = String(Math.max(1, duration || 0));
    videoSeekSlider.value = String(Math.min(currentTime || 0, Math.max(1, duration || 0)));
  }
  videoPlayIcon.innerHTML = svgIcon(playing ? 'pause' : 'play', 15);
  videoPlayLabel.textContent = playing ? 'השהה' : 'נגן';
  if (typeof muted === 'boolean') {
    videoMuteIcon.innerHTML = svgIcon(muted ? 'mute' : 'volume', 15);
    videoMuteBtn.classList.toggle('is-muted', muted);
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

function renderStageState() {
  if (!stageState) return;
  stageUnlockWarn.classList.toggle('hidden', Boolean(stageState.stageAudioUnlocked));
  qrToggleBtn.classList.toggle('qr-active', Boolean(stageState.showQr));
  qrToggleLabel.textContent = stageState.showQr ? 'QR מוצג' : 'QR';

  const vis = stageState.visual || { type: 'idle' };
  const isLive = vis.type !== 'idle';
  liveCard.classList.toggle('is-live', isLive);
  clearToBgBtn.disabled = !isLive;
  liveDeckControls.classList.add('hidden');
  liveVideoControls.classList.add('hidden');
  liveVideoVolRow.classList.add('hidden');

  const badgeIconWrap = liveBadge.querySelector('.badge-ic');

  if (!isLive) {
    liveBadge.className = 'status-badge badge-idle';
    if (badgeIconWrap) badgeIconWrap.innerHTML = svgIcon('background', 13);
    liveBadgeText.textContent = 'רקע ראשי';
    liveTitle.textContent = 'המסך מציג את הרקע הראשי';
  } else if (vis.type === 'image') {
    liveBadge.className = 'status-badge badge-live';
    if (badgeIconWrap) badgeIconWrap.innerHTML = svgIcon('radio', 13);
    liveBadgeText.textContent = 'בשידור חי · LIVE';
    liveTitle.textContent = vis.title;
  } else if (vis.type === 'deck') {
    liveBadge.className = 'status-badge badge-live';
    if (badgeIconWrap) badgeIconWrap.innerHTML = svgIcon('radio', 13);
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
    if (badgeIconWrap) badgeIconWrap.innerHTML = svgIcon('radio', 13);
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
    if (badgeIconWrap) badgeIconWrap.innerHTML = svgIcon('radio', 13);
    liveBadgeText.textContent = 'וידאו בשידור · LIVE';
    liveTitle.textContent = vis.title;
    liveVideoControls.classList.remove('hidden');
    updateVideoProgressUI(vis.currentTime, vis.duration, vis.playing, vis.muted);
  }

  // Background Music Strip (Sticky inside top dock)
  const aud = stageState.audio || {};
  const hasTrack = Boolean(aud.assetId);
  audioPlayPauseBtn.disabled = !hasTrack;
  audioStopBtn.disabled = !hasTrack || (!aud.playing && !aud.pausedByVideo);
  audioFadeBtn.disabled = !hasTrack || !aud.playing || Boolean(aud.fadingOut);
  audioLoopBtn.classList.toggle('loop-on', Boolean(aud.loop));
  musicStrip.classList.toggle('is-playing', Boolean(aud.playing));
  musicEq.classList.toggle('playing', Boolean(aud.playing));

  if (!hasTrack) {
    audioTrackTitle.textContent = 'מוזיקת רקע';
    audioTrackMeta.textContent = 'הוסיפו שמע והקישו ▶ לניגון ברקע';
    audioPlayIcon.innerHTML = svgIcon('play', 14);
  } else {
    audioTrackTitle.textContent = aud.title || 'רצועת שמע';
    audioTrackMeta.textContent = aud.fadingOut
      ? 'דועך בהדרגה...'
      : aud.playing
      ? `מתנגן · ${formatTime(aud.currentTime)} / ${formatTime(aud.duration)}`
      : aud.pausedByVideo
      ? 'הושהתה בזמן סרטון · הקש ▶ להמשך'
      : 'מושהה';
    audioPlayIcon.innerHTML = svgIcon(aud.playing ? 'pause' : 'play', 14);
  }

  if (!isDraggingVolume && typeof aud.volume === 'number') {
    audioVolumeSlider.value = String(aud.volume);
    audioVolumePct.textContent = `${Math.round(aud.volume * 100)}%`;
  }

  renderPreview();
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

  if (entry.type === 'background' && library.activeBackgroundId === entry.id) {
    library.activeBackgroundId = library.backgrounds[0]?.id || null;
    const nextBg = library.backgrounds[0];
    client?.send({ type: 'remote:set-background', assetId: nextBg?.assetId || null });
  }
  if (stageState?.visual?.itemId === entry.id) client?.send({ type: 'remote:clear-visual' });
  if (stageState?.audio?.itemId === entry.id) client?.send({ type: 'remote:audio-control', action: 'stop' });
  if (preview?.itemId === entry.id) closePreview();

  library.order = removeFromOrder(library.order, entry.uKey);
  await saveLibrary(library);
  lastListStructureSig = '';
  await renderUnifiedList(true);
  showToast('הפריט נמחק');
}

// --- Long-Press Drag Reorder Commit ---
async function applyUnifiedReorder(fromIndex, toIndex) {
  const fullList = buildUnifiedList(library, links);
  const fromEntry = currentVisibleEntries[fromIndex];
  const toEntry = currentVisibleEntries[toIndex];
  if (!fromEntry || !toEntry || fromEntry.uKey === toEntry.uKey) return;

  const fullFrom = fullList.findIndex((e) => e.uKey === fromEntry.uKey);
  const fullTo = fullList.findIndex((e) => e.uKey === toEntry.uKey);
  if (fullFrom === -1 || fullTo === -1) return;

  library.order = reorderUnifiedKeys(fullList, fullFrom, fullTo);
  await saveLibrary(library);

  if (client?.connected && (fromEntry.type === 'link' || toEntry.type === 'link')) {
    const orderedLinkIds = library.order
      .filter((k) => k.startsWith('link:'))
      .map((k) => k.slice(5));
    if (orderedLinkIds.length) sendLinksOp({ op: 'reorder', ids: orderedLinkIds });
  }

  lastListStructureSig = '';
  await renderUnifiedList(true);
}

// --- Fast State Patching on Existing Tiles (Zero DOM flicker!) ---
function updateRowStatesOnly() {
  const liveVis = stageState?.visual;
  const liveAud = stageState?.audio;
  const stageBgId = stageState
    ? stageState.masterBackgroundAssetId
    : library.backgrounds.find((b) => b.id === library.activeBackgroundId)?.assetId || null;

  const rows = unifiedListEl.querySelectorAll('.swipe-item');
  rows.forEach((row) => {
    const type = row.dataset.type;
    const id = row.dataset.id;
    const assetId = row.dataset.assetId || '';

    const isLive =
      (type === 'deck' && liveVis?.type === 'deck' && liveVis.itemId === id) ||
      (type === 'image' && liveVis?.type === 'image' && liveVis.itemId === id) ||
      (type === 'video' && liveVis?.type === 'video' && liveVis.itemId === id) ||
      (type === 'link' && (liveVis?.type === 'link' || liveVis?.type === 'video') && liveVis.itemId === id);

    const isPrev = preview && preview.type === type && preview.itemId === id;
    const isPlayingAudio = type === 'audio' && liveAud?.itemId === id && Boolean(liveAud?.playing);
    const isActiveBg = type === 'background' && Boolean(stageBgId && assetId === stageBgId);

    row.classList.toggle('is-live', Boolean(isLive));
    row.classList.toggle('is-preview', Boolean(isPrev));
    row.classList.toggle('is-playing-audio', Boolean(isPlayingAudio));
    row.classList.toggle('is-active-bg', Boolean(isActiveBg));

    const pill = row.querySelector('.state-pill');
    if (pill) {
      if (isLive) {
        pill.className = 'state-pill pill-live';
        pill.innerHTML = `${svgIcon('radio', 11)}<span>LIVE</span>`;
      } else if (isPrev) {
        pill.className = 'state-pill pill-preview';
        pill.innerHTML = `${svgIcon('eye', 11)}<span>תצוגה</span>`;
      } else if (isPlayingAudio) {
        pill.className = 'state-pill pill-playing';
        pill.innerHTML = `${svgIcon('music', 11)}<span>מתנגן</span>`;
      } else if (isActiveBg) {
        pill.className = 'state-pill pill-bg-active';
        pill.innerHTML = `${svgIcon('check', 11)}<span>רקע פעיל</span>`;
      } else {
        pill.className = 'state-pill hidden';
        pill.textContent = '';
      }
    }

    const playBtn = row.querySelector('.row-play-btn');
    if (playBtn) {
      playBtn.classList.toggle('is-live-btn', Boolean(isLive));
      playBtn.classList.toggle('is-active-btn', Boolean(isPlayingAudio || isActiveBg));
      if (type === 'audio') {
        playBtn.innerHTML = isPlayingAudio
          ? `${svgIcon('pause', 13)}<span>השהה</span>`
          : `${svgIcon('play', 13)}<span>נגן</span>`;
      } else if (type === 'background') {
        playBtn.innerHTML = isActiveBg
          ? `${svgIcon('check', 13)}<span>פעיל</span>`
          : `${svgIcon('play', 13)}<span>הגדר</span>`;
      } else if (isLive) {
        playBtn.innerHTML = `${svgIcon('radio', 13)}<span>בשידור</span>`;
      } else {
        playBtn.innerHTML = `${svgIcon('play', 13)}<span>הפעל</span>`;
      }
    }
  });
}

// --- Tile Type Icon Helper ---
const TYPE_SVG_MAP = {
  deck: 'slides',
  image: 'image',
  video: 'video',
  audio: 'music',
  background: 'background',
  link: 'link',
};

// --- Render Unified List ---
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
  unifiedListEl.innerHTML = '';

  if (allEntries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.innerHTML = `
      <div class="empty-state-ic">${svgIcon('slides', 26)}</div>
      <div><strong>הרשימה ריקה ומוכנה לאירוע</strong></div>
      <div>לחצו על <strong>"+ הוסף תוכן לרשימה"</strong> למעלה כדי להוסיף מצגות, תמונות, סרטונים, מוזיקת רקע או קישורים.</div>
    `;
    unifiedListEl.appendChild(empty);
    return;
  }

  const thumbUrls = await Promise.all(
    allEntries.map((entry) => {
      if (entry.type === 'deck') {
        const s0 = entry.item.slides?.[0];
        return s0 ? getObjectUrl(s0.thumbId || s0.assetId) : Promise.resolve(null);
      }
      if (entry.type === 'image' || entry.type === 'background') {
        return getObjectUrl(entry.item.thumbId || entry.item.assetId);
      }
      return Promise.resolve(null);
    })
  );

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

    // 2. Title + Type Pill + Live/Preview State Pill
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

    const statePill = document.createElement('span');
    statePill.className = 'state-pill hidden';
    metaRow.appendChild(statePill);

    body.append(titleEl, metaRow);

    // 3. Clear Dedicated Play / Show Button on EVERY Tile
    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'row-play-btn no-swipe no-drag';
    playBtn.innerHTML = `${svgIcon('play', 13)}<span>הפעל</span>`;
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAnyOpenSwipe();
      const liveVis = stageState?.visual;
      const slideIdx = entry.type === 'deck' && liveVis?.itemId === entry.id ? liveVis.slideIndex || 0 : 0;
      playEntryLive(entry, slideIdx);
    });

    surface.append(thumb, body, playBtn);
    wrapper.append(actions, surface);

    // Long-Press Floating Drag-to-Reorder (no dots, no reorder button!)
    const dragCtrl = attachLongPressDrag(unifiedListEl, wrapper, index, {
      onDragStart: () => closeAnyOpenSwipe(),
      onReorder: (fromIdx, toIdx) => applyUnifiedReorder(fromIdx, toIdx),
    });

    // Swipe-to-Delete with Confirmation Stop + Rename
    attachSwipeDelete(wrapper, surface, {
      label: entry.item.title || 'פריט',
      isDragActive: () => dragCtrl.isDragging(),
      canDelete: () => entry.type !== 'link' || Boolean(client?.connected),
      canRename: () => entry.type !== 'link' || Boolean(client?.connected),
      onBlocked: () => showToast('צריך להיות מחובר למסך כדי לערוך קישור'),
      onDelete: () => deleteEntry(entry),
      onRename: () => openSheet('rename', entry),
      onTap: () => {
        if (entry.type === 'deck') {
          const liveVis = stageState?.visual;
          const isLive = liveVis?.type === 'deck' && liveVis.itemId === entry.id;
          openPreview('deck', entry.id, isLive ? liveVis.slideIndex || 0 : 0);
        } else if (entry.type === 'image') {
          openPreview('image', entry.id);
        } else if (entry.type === 'video') {
          openPreview('video', entry.id);
        } else {
          playEntryLive(entry);
        }
      },
    });

    frag.appendChild(wrapper);
  });

  unifiedListEl.appendChild(frag);
  updateRowStatesOnly();
}

// Close any swiped row when tapping outside
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest?.('.swipe-item')) closeAnyOpenSwipe();
});

// --- Boot ---
async function init() {
  hydrateStaticIcons();
  library = await loadLibrary();
  await renderUnifiedList(true);

  const params = new URLSearchParams(window.location.search);
  const code = params.get('session');
  const bParam = Number(params.get('b') || 0);
  if (code) {
    connectToSession(code, bParam);
  } else {
    pairPrompt.classList.remove('hidden');
    controllerMain.classList.add('hidden');
  }
}

init();
