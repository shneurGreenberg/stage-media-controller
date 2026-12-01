import {
  loadLibrary,
  saveLibrary,
  putBlob,
  getBlob,
  deleteBlob,
  getObjectUrl,
  makeId,
} from './db.js';
import { convertPresentationFile, createThumbnailBlob } from './client-converter.js';
import { RemoteClient } from './p2p.js';
import { loadLinksCache, saveLinksCache, hostOf, normalizeUrl, classifyUrl } from './links.js';
import { attachThumb } from './link-thumbs.js';
import {
  ITEM_TYPES,
  makeUnifiedKey,
  buildUnifiedList,
  filterUnifiedList,
  reorderUnifiedKeys,
  prependToOrder,
  removeFromOrder,
} from './library-model.js';
import { attachSwipeDelete, closeAnyOpenSwipe } from './swipe-delete.js';

// --- DOM References ---
const connBadge = document.getElementById('connBadge');
const connIcon = document.getElementById('connIcon');
const connShortText = document.getElementById('connShortText');
const connSubtitle = document.getElementById('connSubtitle');
const sessionBadge = document.getElementById('sessionBadge');
const qrToggleBtn = document.getElementById('qrToggleBtn');
const qrToggleLabel = document.getElementById('qrToggleLabel');
const bgQuickBtn = document.getElementById('bgQuickBtn');
const pairPrompt = document.getElementById('pairPrompt');
const pairForm = document.getElementById('pairForm');
const pairCodeInput = document.getElementById('pairCodeInput');
const controllerMain = document.getElementById('controllerMain');
const stageUnlockWarn = document.getElementById('stageUnlockWarn');
const transferBanner = document.getElementById('transferBanner');
const transferProgressFill = document.getElementById('transferProgressFill');
const transferProgressText = document.getElementById('transferProgressText');

// Live program & Presenter Controls DOM
const liveCard = document.querySelector('.live-card');
const liveBadge = document.getElementById('liveBadge');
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
const liveVideoControls = document.getElementById('liveVideoControls');
const liveYtControls = document.getElementById('liveYtControls');
const ytUnmuteBtn = document.getElementById('ytUnmuteBtn');
const ytVolumeSlider = document.getElementById('ytVolumeSlider');
const ytVolumePct = document.getElementById('ytVolumePct');
const videoTimeCurrent = document.getElementById('videoTimeCurrent');
const videoTimeDuration = document.getElementById('videoTimeDuration');
const videoSeekSlider = document.getElementById('videoSeekSlider');
const videoPlayPauseBtn = document.getElementById('videoPlayPauseBtn');
const videoRestartBtn = document.getElementById('videoRestartBtn');
const videoMuteBtn = document.getElementById('videoMuteBtn');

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

// Unified List & Toolbar DOM
const openAddSheetBtn = document.getElementById('openAddSheetBtn');
const searchInput = document.getElementById('searchInput');
const reorderModeBtn = document.getElementById('reorderModeBtn');
const linksHint = document.getElementById('linksHint');
const listTotalCount = document.getElementById('listTotalCount');
const unifiedListEl = document.getElementById('unifiedList');
const resetLinksBtn = document.getElementById('resetLinksBtn');
const resetLinksConfirm = document.getElementById('resetLinksConfirm');
const resetLinksYesBtn = document.getElementById('resetLinksYesBtn');
const resetLinksNoBtn = document.getElementById('resetLinksNoBtn');

// Audio Bar DOM
const audioLiveDot = document.getElementById('audioLiveDot');
const audioTrackTitle = document.getElementById('audioTrackTitle');
const audioTrackMeta = document.getElementById('audioTrackMeta');
const audioPlayPauseBtn = document.getElementById('audioPlayPauseBtn');
const audioFadeBtn = document.getElementById('audioFadeBtn');
const audioLoopBtn = document.getElementById('audioLoopBtn');
const audioStopBtn = document.getElementById('audioStopBtn');
const audioVolumeSlider = document.getElementById('audioVolumeSlider');
const audioVolumePct = document.getElementById('audioVolumePct');

// Bottom Sheet (Upload Picker / Link Form / Background Picker)
const addSheetBackdrop = document.getElementById('addSheetBackdrop');
const addSheetTitle = document.getElementById('addSheetTitle');
const closeAddSheetBtn = document.getElementById('closeAddSheetBtn');
const addPickerView = document.getElementById('addPickerView');
const linkFormView = document.getElementById('linkFormView');
const linkUrlInput = document.getElementById('linkUrlInput');
const linkTitleInput = document.getElementById('linkTitleInput');
const linkWindowCheck = document.getElementById('linkWindowCheck');
const linkFormBackBtn = document.getElementById('linkFormBackBtn');
const linkFormSaveBtn = document.getElementById('linkFormSaveBtn');
const bgPickerView = document.getElementById('bgPickerView');
const bgUploadNewBtn = document.getElementById('bgUploadNewBtn');
const bgRestoreDefaultBtn = document.getElementById('bgRestoreDefaultBtn');
const bgPickerList = document.getElementById('bgPickerList');
const fileUploadInput = document.getElementById('fileUploadInput');

const toastEl = document.getElementById('toast');

// --- App State ---
let sessionId = null;
let client = null;
let library = { activeBackgroundId: null, order: [], backgrounds: [], images: [], videos: [], audios: [], decks: [] };
let stageState = null;
let links = loadLinksCache();
let bgSyncPending = false;
let linksOpTimer = null;
const stageCachedAssets = new Set();

let preview = null; // { type: 'deck'|'image'|'video', itemId, slideIndex }
let renderedPreviewDeckId = null;
let renderedPreviewSlideCount = 0;

let searchQuery = '';
let reorderMode = false;
let pendingUploadKind = null;
let editingLinkId = null;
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

// --- P2P Asset Transfer with Caching & Adjacent Slide Preloading ---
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

  const isLarge = blob.size > 200 * 1024;
  if (showProgress && isLarge) {
    setProgress(true, 6, `מעביר ${label} למסך...`);
  }

  try {
    await client.sendAsset(assetId, blob, (pct) => {
      if (showProgress && isLarge) {
        setProgress(true, pct, `מעביר ${label} למסך (${pct}%)...`);
      }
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
function setConnectionUI(mode, subtitle) {
  connBadge.className = `conn-chip is-${mode}`;
  if (mode === 'online') {
    connIcon.textContent = '✓';
    connShortText.textContent = 'מחובר';
  } else if (mode === 'connecting') {
    connIcon.textContent = '⏳';
    connShortText.textContent = 'מתחבר';
  } else {
    connIcon.textContent = '⚠';
    connShortText.textContent = 'מנותק';
  }
  if (subtitle) connSubtitle.textContent = subtitle;
  linksHint.classList.toggle('hidden', mode === 'online');
}

function connectToSession(code) {
  sessionId = code.trim().toUpperCase();
  sessionBadge.textContent = sessionId;
  pairPrompt.classList.add('hidden');
  controllerMain.classList.remove('hidden');

  const url = new URL(window.location.href);
  url.searchParams.set('session', sessionId);
  window.history.replaceState({}, '', url.toString());

  client = new RemoteClient(sessionId, {
    onStatusChange: (status, detail) => {
      if (status === 'connected') {
        setConnectionUI('online', 'מסך הבמה מחובר בזמן אמת');
        bgSyncPending = true;
        client.send({ type: 'remote:links-request' });
      } else if (status === 'reconnecting') {
        const reasons = {
          'peer-unavailable': 'המסך עדיין לא נמצא — ודאו שדף המסך פתוח',
          timeout: 'החיבור מתעכב, מנסה שוב...',
          network: 'אין חיבור לרשת, מנסה שוב...',
          'server-error': 'שרת התיאום לא זמין, מנסה שוב...',
          'socket-error': 'שרת התיאום לא זמין, מנסה שוב...',
          'socket-closed': 'שרת התיאום נסגר, מנסה שוב...',
          webrtc: 'שגיאת חיבור ישיר, מנסה שוב...',
        };
        setConnectionUI('offline', reasons[detail?.reason] || 'מנסה להתחבר מחדש למסך...');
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
      } else if (msg.type === 'stage:video-progress' && stageState?.visual?.type === 'video') {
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
  if (code) connectToSession(code);
});

// --- Bottom Sheet: Upload Categories (Shown ONLY When Adding Content) ---
const FILE_UPLOAD_SPECS = {
  decks: { accept: '.pptx,.ppsx,.odp,.pdf,.txt,.md,image/*', multiple: true },
  images: { accept: 'image/*', multiple: true },
  videos: { accept: 'video/mp4,video/webm,video/quicktime,video/*', multiple: false },
  audios: { accept: 'audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac', multiple: false },
  backgrounds: { accept: 'image/*', multiple: false },
};

function openSheet(mode = 'picker', linkItem = null) {
  closeAnyOpenSwipe();
  addPickerView.classList.add('hidden');
  linkFormView.classList.add('hidden');
  bgPickerView.classList.add('hidden');

  if (mode === 'picker') {
    addSheetTitle.textContent = 'הוספת תוכן לרשימה';
    addPickerView.classList.remove('hidden');
  } else if (mode === 'link') {
    editingLinkId = linkItem?.id || null;
    addSheetTitle.textContent = linkItem ? 'עריכת קישור' : 'הוספת קישור חדש';
    linkUrlInput.value = linkItem?.url || '';
    linkTitleInput.value = linkItem?.title || '';
    linkWindowCheck.checked = linkItem?.mode === 'window';
    linkUrlInput.classList.remove('is-invalid');
    linkFormSaveBtn.textContent = linkItem ? 'שמור שינויים' : 'הוסף לרשימה';
    linkFormView.classList.remove('hidden');
    setTimeout(() => linkUrlInput.focus(), 60);
  } else if (mode === 'backgrounds') {
    addSheetTitle.textContent = 'תמונת רקע ראשית';
    bgPickerView.classList.remove('hidden');
    renderBgPickerList();
  }

  addSheetBackdrop.classList.remove('hidden');
  addSheetBackdrop.setAttribute('aria-hidden', 'false');
}

function closeSheet() {
  addSheetBackdrop.classList.add('hidden');
  addSheetBackdrop.setAttribute('aria-hidden', 'true');
  editingLinkId = null;
}

openAddSheetBtn.addEventListener('click', () => openSheet('picker'));
bgQuickBtn.addEventListener('click', () => openSheet('backgrounds'));
closeAddSheetBtn.addEventListener('click', closeSheet);
addSheetBackdrop.addEventListener('click', (e) => {
  if (e.target === addSheetBackdrop) closeSheet();
});
linkFormBackBtn.addEventListener('click', () => {
  if (editingLinkId) closeSheet();
  else openSheet('picker');
});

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
  renderUnifiedList();
});

async function renderBgPickerList() {
  bgPickerList.innerHTML = '';
  const stageBgId = stageState
    ? stageState.masterBackgroundAssetId
    : library.backgrounds.find((b) => b.id === library.activeBackgroundId)?.assetId || null;

  const options = [
    ...library.backgrounds.map((b) => ({ id: b.id, title: b.title, assetId: b.assetId, thumbId: b.thumbId })),
    { id: 'default', title: 'רקע ברירת מחדל (י״ט כסלו)', assetId: null, url: './assets/default-bg-19kislev.jpg', isDefault: true },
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
  showToast('הרקע הראשי עודכן!');
  updateRowStatesOnly();
}

// --- Link Add / Edit Form Submit ---
function sendLinksOp(op) {
  if (!client?.connected) {
    showToast('צריך להיות מחובר למסך כדי לערוך קישורים');
    return false;
  }
  client.send({ type: 'remote:links-op', op });
  clearTimeout(linksOpTimer);
  linksOpTimer = setTimeout(() => {
    showToast('המסך לא הגיב. רעננו את דף המסך במחשב (Ctrl+F5) ונסו שוב');
  }, 4500);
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
  if (editingLinkId) {
    sendLinksOp({ op: 'update', id: editingLinkId, fields });
    showToast('הקישור עודכן');
  } else {
    sendLinksOp({ op: 'add', item: fields });
    showToast('הקישור נוסף לרשימה');
  }
  closeSheet();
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

      const deck = { id: deckId, title, slides, createdAt: Date.now() };
      library.decks.unshift(deck);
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
      showToast(files.length === 1 ? 'התמונה נוספה לרשימה' : `${files.length} תמונות נוספו לרשימה`);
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
      showToast('הרקע הראשי עודכן!');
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

// --- Topbar & Live Controls ---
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

videoPlayPauseBtn.addEventListener('click', () => client?.send({ type: 'remote:video-control', action: 'toggle' }));
videoRestartBtn.addEventListener('click', () => client?.send({ type: 'remote:video-control', action: 'restart' }));
videoMuteBtn.addEventListener('click', () => client?.send({ type: 'remote:video-control', action: 'mute' }));

videoSeekSlider.addEventListener('pointerdown', () => { isScrubbingVideo = true; });
videoSeekSlider.addEventListener('input', () => { videoTimeCurrent.textContent = formatTime(videoSeekSlider.value); });
videoSeekSlider.addEventListener('change', () => {
  isScrubbingVideo = false;
  client?.send({ type: 'remote:video-control', action: 'seek', value: Number(videoSeekSlider.value) });
});

ytUnmuteBtn.addEventListener('click', () => {
  const muted = Boolean(stageState?.visual?.ytMuted);
  client?.send({ type: 'remote:yt-control', action: muted ? 'unmute' : 'mute' });
});
ytVolumeSlider.addEventListener('pointerdown', () => { isDraggingYtVolume = true; });
ytVolumeSlider.addEventListener('input', () => {
  const val = Number(ytVolumeSlider.value);
  ytVolumePct.textContent = `${val}%`;
  client?.send({ type: 'remote:yt-control', action: 'volume', value: val });
});
ytVolumeSlider.addEventListener('change', () => { isDraggingYtVolume = false; });

// --- Persistent Background Audio Bar ---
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

// --- Local PREVIEW Panel (O(1) thumbnail updates without flicker!) ---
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

goLiveBtn.addEventListener('click', async () => {
  if (!preview) return;
  goLiveBtn.disabled = true;
  try {
    if (preview.type === 'deck') {
      const deck = library.decks.find((d) => d.id === preview.itemId);
      if (deck) {
        await pushDeckSlideLive(deck, preview.slideIndex);
        showToast(`שקף ${preview.slideIndex + 1} מוצג כעת על המסך`);
      }
    } else if (preview.type === 'image') {
      const img = library.images.find((i) => i.id === preview.itemId);
      if (img) {
        const ok = await ensureAssetOnStage(img.assetId, 'תמונה', true);
        if (ok) {
          client.send({
            type: 'remote:go-live',
            visualType: 'image',
            itemId: img.id,
            title: img.title,
            assetId: img.assetId,
          });
          showToast('התמונה מוצגת כעת על המסך');
        }
      }
    } else if (preview.type === 'video') {
      const vid = library.videos.find((v) => v.id === preview.itemId);
      if (vid) {
        previewVideo.pause();
        const ok = await ensureAssetOnStage(vid.assetId, 'סרטון', true);
        if (ok) {
          client.send({
            type: 'remote:go-live',
            visualType: 'video',
            itemId: vid.id,
            title: vid.title,
            assetId: vid.assetId,
          });
          showToast('הסרטון הופעל על המסך');
        }
      }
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
    goLiveBtn.textContent = '▶ הצג תמונה על המסך';
    previewIsLiveTag.classList.toggle('hidden', !(liveVis?.type === 'image' && liveVis.itemId === img.id));
    return;
  }

  if (preview.type === 'video') {
    const vid = library.videos.find((v) => v.id === preview.itemId);
    if (!vid) return closePreview();
    previewTitle.textContent = vid.title;
    const url = await getObjectUrl(vid.assetId);
    if (url && previewVideo.getAttribute('src') !== url) {
      previewVideo.src = url;
    }
    previewVideo.classList.remove('hidden');
    goLiveBtn.disabled = false;
    goLiveBtn.textContent = '▶ הפעל סרטון על המסך';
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
    goLiveBtn.textContent = isExactLive
      ? `📡 שקף ${preview.slideIndex + 1} כבר בשידור (רענן)`
      : `▶ הצג על המסך (שקף ${preview.slideIndex + 1})`;

    // Rebuild thumbnail DOM ONLY when deck changes; otherwise patch classes in O(1)!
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
        btn.dataset.slideIdx = String(idx);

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

    // Fast O(1) class updates on existing thumbnails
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

// --- Render Live Program Card + Presenter Thumbnails + Audio Bar ---
function updateVideoProgressUI(currentTime, duration, playing, muted) {
  videoTimeCurrent.textContent = formatTime(currentTime);
  videoTimeDuration.textContent = formatTime(duration);
  if (!isScrubbingVideo) {
    videoSeekSlider.max = String(Math.max(1, duration || 0));
    videoSeekSlider.value = String(currentTime || 0);
  }
  videoPlayPauseBtn.textContent = playing ? '⏸ השהה' : '▶ נגן';
  if (typeof muted === 'boolean') videoMuteBtn.textContent = muted ? '🔇' : '🔊';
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
  qrToggleLabel.textContent = stageState.showQr ? 'QR מוצג' : 'QR מוסתר';

  const vis = stageState.visual || { type: 'idle' };
  const isLive = vis.type !== 'idle';
  liveCard.classList.toggle('is-live', isLive);
  clearToBgBtn.disabled = !isLive;
  liveDeckControls.classList.add('hidden');
  liveVideoControls.classList.add('hidden');
  liveYtControls.classList.add('hidden');

  if (!isLive) {
    liveBadge.className = 'status-badge badge-idle';
    liveBadge.textContent = '🌄 רקע ראשי';
    liveTitle.textContent = 'המסך מציג את תמונת הרקע הראשית';
  } else if (vis.type === 'image') {
    liveBadge.className = 'status-badge badge-live';
    liveBadge.textContent = '📡 בשידור חי · LIVE';
    liveTitle.textContent = `תמונה: ${vis.title}`;
  } else if (vis.type === 'deck') {
    liveBadge.className = 'status-badge badge-live';
    liveBadge.textContent = '📡 מצגת בשידור · LIVE';
    liveTitle.textContent = vis.title;
    liveDeckControls.classList.remove('hidden');
    const total = Math.max(1, vis.slideCount || 1);
    const cur = (vis.slideIndex || 0) + 1;
    liveSlideCounter.textContent = `${cur} / ${total}`;
    livePrevSlideBtn.disabled = vis.slideIndex <= 0;
    liveNextSlideBtn.disabled = vis.slideIndex >= total - 1;
    const deck = library.decks.find((d) => d.id === vis.itemId);
    if (deck) renderPresenterStrip(deck, vis.slideIndex || 0);
  } else if (vis.type === 'link') {
    liveBadge.className = 'status-badge badge-live';
    liveBadge.textContent = '📡 קישור בשידור · LIVE';
    liveTitle.textContent =
      vis.linkNote === 'window'
        ? `${vis.title} (נפתח בחלון נפרד)`
        : vis.linkNote === 'fallback'
        ? `${vis.title} (ממתין ללחיצה על המסך)`
        : vis.title;
    if (vis.linkKind === 'youtube' && !vis.linkNote) {
      liveYtControls.classList.remove('hidden');
      ytUnmuteBtn.textContent = vis.ytMuted ? '🔊 הפעל קול' : '🔇 השתק';
      ytUnmuteBtn.classList.toggle('btn-warn', Boolean(vis.ytMuted));
      if (!isDraggingYtVolume && typeof vis.ytVolume === 'number') {
        ytVolumeSlider.value = String(vis.ytVolume);
        ytVolumePct.textContent = vis.ytMuted ? 'מושתק' : `${Math.round(vis.ytVolume)}%`;
      }
    }
  } else if (vis.type === 'video') {
    liveBadge.className = 'status-badge badge-live';
    liveBadge.textContent = '📡 וידאו בשידור · LIVE';
    liveTitle.textContent = vis.title;
    liveVideoControls.classList.remove('hidden');
    updateVideoProgressUI(vis.currentTime, vis.duration, vis.playing, vis.muted);
  }

  // Independent Background Audio Bar
  const aud = stageState.audio || {};
  const hasTrack = Boolean(aud.assetId);
  audioPlayPauseBtn.disabled = !hasTrack;
  audioStopBtn.disabled = !hasTrack || (!aud.playing && !aud.pausedByVideo);
  audioFadeBtn.disabled = !hasTrack || !aud.playing || Boolean(aud.fadingOut);
  audioLoopBtn.classList.toggle('loop-on', Boolean(aud.loop));
  audioLiveDot.classList.toggle('playing', Boolean(aud.playing));

  if (!hasTrack) {
    audioTrackTitle.textContent = 'מוזיקת רקע — לא נבחרה רצועה';
    audioTrackMeta.textContent = 'הוסיפו קובץ שמע והקישו עליו לניגון ברקע';
    audioPlayPauseBtn.textContent = '▶';
  } else {
    audioTrackTitle.textContent = aud.title || 'רצועת שמע';
    audioTrackMeta.textContent = aud.fadingOut
      ? aud.playing && stageState.visual?.type && stageState.visual.type !== 'idle'
        ? 'דועך בהדרגה בגלל הסרטון...'
        : 'דועך בהדרגה...'
      : aud.playing
      ? `מתנגן ברקע · ${formatTime(aud.currentTime)} / ${formatTime(aud.duration)}`
      : aud.pausedByVideo
      ? 'הושהתה בזמן סרטון · הקש ▶ להמשך'
      : 'מושהה';
    audioPlayPauseBtn.textContent = aud.playing ? '⏸' : '▶';
  }

  if (!isDraggingVolume && typeof aud.volume === 'number') {
    audioVolumeSlider.value = String(aud.volume);
    audioVolumePct.textContent = `${Math.round(aud.volume * 100)}%`;
  }

  renderPreview();
  updateRowStatesOnly();
}

// --- Delete Any Unified Entry (Called ONLY after swipe-to-delete confirmation stop!) ---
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

// --- Reordering (Touch/Mouse Drag Handle + Arrow Step Buttons in Reorder Mode) ---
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

  // Sync link order to stage too if links order changed
  if (client?.connected && (fromEntry.type === 'link' || toEntry.type === 'link')) {
    const orderedLinkIds = library.order
      .filter((k) => k.startsWith('link:'))
      .map((k) => k.slice(5));
    if (orderedLinkIds.length) sendLinksOp({ op: 'reorder', ids: orderedLinkIds });
  }

  lastListStructureSig = '';
  await renderUnifiedList(true);
}

// Pointer-based touch+mouse drag reorder on the small ⋮⋮ handle (never fights normal scrolling!)
let dragState = null;
function bindDragHandle(handleEl, rowEl, index) {
  handleEl.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeAnyOpenSwipe();
    dragState = { fromIndex: index, overIndex: index, rowEl };
    rowEl.classList.add('is-dragging-order');
    try { handleEl.setPointerCapture(e.pointerId); } catch {}
  });

  handleEl.addEventListener('pointermove', (e) => {
    if (!dragState || dragState.rowEl !== rowEl) return;
    const rows = Array.from(unifiedListEl.querySelectorAll('.swipe-item'));
    rows.forEach((r) => r.classList.remove('drag-over-top'));
    for (let i = 0; i < rows.length; i++) {
      const rect = rows[i].getBoundingClientRect();
      if (e.clientY >= rect.top && e.clientY <= rect.bottom) {
        dragState.overIndex = i;
        if (i !== dragState.fromIndex) rows[i].classList.add('drag-over-top');
        break;
      }
    }
  });

  const endDrag = (e) => {
    if (!dragState || dragState.rowEl !== rowEl) return;
    try { handleEl.releasePointerCapture(e.pointerId); } catch {}
    const { fromIndex, overIndex } = dragState;
    dragState = null;
    unifiedListEl.querySelectorAll('.swipe-item').forEach((r) => {
      r.classList.remove('is-dragging-order', 'drag-over-top');
    });
    if (fromIndex !== overIndex) {
      applyUnifiedReorder(fromIndex, overIndex);
    }
  };
  handleEl.addEventListener('pointerup', endDrag);
  handleEl.addEventListener('pointercancel', endDrag);
}

// --- Row State Patching (O(n) fast class updates without destroying DOM or swipes!) ---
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
        pill.textContent = '📡 LIVE';
      } else if (isPrev) {
        pill.className = 'state-pill pill-preview';
        pill.textContent = '👁 תצוגה';
      } else if (isPlayingAudio) {
        pill.className = 'state-pill pill-playing';
        pill.textContent = '♪ מתנגן';
      } else if (isActiveBg) {
        pill.className = 'state-pill pill-bg-active';
        pill.textContent = '✓ רקע פעיל';
      } else {
        pill.className = 'state-pill hidden';
        pill.textContent = '';
      }
    }

    if (type === 'audio') {
      const playBtn = row.querySelector('.row-audio-btn');
      if (playBtn) playBtn.textContent = isPlayingAudio ? '⏸' : '▶';
    }
  });
}

// --- Open / Play an Entry on Tap ---
async function handleEntryTap(entry) {
  if (entry.type === 'deck') {
    const liveVis = stageState?.visual;
    const isLive = liveVis?.type === 'deck' && liveVis.itemId === entry.id;
    openPreview('deck', entry.id, isLive ? liveVis.slideIndex || 0 : 0);
  } else if (entry.type === 'image') {
    openPreview('image', entry.id);
  } else if (entry.type === 'video') {
    openPreview('video', entry.id);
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

// --- Render Unified List (Diffed by structure signature + Parallel Thumbnails) ---
async function renderUnifiedList(force = false) {
  const allEntries = buildUnifiedList(library, links);
  const visible = filterUnifiedList(allEntries, searchQuery);
  currentVisibleEntries = visible;

  const sig = JSON.stringify([
    visible.map((e) => [e.uKey, e.item.title, e.item.url || '', e.item.slides?.length || 0, e.item.mode || '']),
    reorderMode,
  ]);

  listTotalCount.textContent = searchQuery.trim()
    ? `מציג ${visible.length} מתוך ${allEntries.length} פריטים`
    : `${allEntries.length} פריטים ברשימה`;

  if (!force && sig === lastListStructureSig) {
    updateRowStatesOnly();
    return;
  }
  lastListStructureSig = sig;
  unifiedListEl.innerHTML = '';

  if (visible.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = searchQuery.trim()
      ? 'לא נמצאו פריטים תואמים לחיפוש.'
      : 'הרשימה ריקה. לחצו על "+ הוסף תוכן" למעלה כדי להוסיף מצגות, תמונות, סרטונים, מוזיקה או קישורים.';
    unifiedListEl.appendChild(empty);
    return;
  }

  // Resolve all local thumbnails in parallel for instant render
  const thumbUrls = await Promise.all(
    visible.map((entry) => {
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

  visible.forEach((entry, index) => {
    const meta = ITEM_TYPES[entry.type];
    const wrapper = document.createElement('div');
    wrapper.className = 'swipe-item';
    wrapper.dataset.uKey = entry.uKey;
    wrapper.dataset.type = entry.type;
    wrapper.dataset.id = entry.id;
    if (entry.item.assetId) wrapper.dataset.assetId = entry.item.assetId;

    // Swipe-to-Delete Confirmation Tray underneath
    const actions = document.createElement('div');
    actions.className = 'swipe-actions';
    actions.innerHTML = `
      <div class="swipe-actions-inner">
        <button class="swipe-confirm-btn" type="button" aria-label="אישור מחיקה">
          <span aria-hidden="true">🗑</span>
          <span>מחק?</span>
        </button>
        <button class="swipe-cancel-btn" type="button">ביטול</button>
      </div>
    `;

    // Foreground Row Surface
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
      ph.textContent = meta.icon;
      thumb.appendChild(ph);
    }

    // 2. Title + Type Badge + State Pill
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
    let pillText = `${meta.icon} ${meta.label}`;
    if (entry.type === 'deck') {
      pillText = `${meta.icon} מצגת · ${entry.item.slides?.length || 0} שקפים`;
    } else if (entry.type === 'link') {
      const info = classifyUrl(entry.item.url);
      pillText =
        info.kind === 'youtube'
          ? '▶ YouTube'
          : info.kind === 'slides'
          ? '📑 Google Slides'
          : info.kind === 'video'
          ? '🎬 וידאו ברשת'
          : `🔗 ${hostOf(entry.item.url) || 'אתר'}`;
    }
    typePill.textContent = pillText;
    metaRow.appendChild(typePill);

    if (entry.type === 'link' && entry.item.group) {
      const grp = document.createElement('span');
      grp.textContent = entry.item.group;
      metaRow.appendChild(grp);
    }

    const statePill = document.createElement('span');
    statePill.className = 'state-pill hidden';
    metaRow.appendChild(statePill);

    body.append(titleEl, metaRow);

    // 3. Trailing Quick Controls
    const controls = document.createElement('div');
    controls.className = 'row-controls';

    if (reorderMode) {
      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'row-icon-btn no-swipe';
      upBtn.textContent = '▲';
      upBtn.disabled = index === 0;
      upBtn.setAttribute('aria-label', 'הזז למעלה');
      upBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        applyUnifiedReorder(index, index - 1);
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'row-icon-btn no-swipe';
      downBtn.textContent = '▼';
      downBtn.disabled = index === visible.length - 1;
      downBtn.setAttribute('aria-label', 'הזז למטה');
      downBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        applyUnifiedReorder(index, index + 1);
      });
      controls.append(upBtn, downBtn);
    } else {
      if (entry.type === 'audio') {
        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'row-icon-btn row-audio-btn no-swipe';
        playBtn.textContent = '▶';
        playBtn.setAttribute('aria-label', 'נגן או השהה מוזיקת רקע');
        playBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          handleEntryTap(entry);
        });
        controls.appendChild(playBtn);
      } else if (entry.type === 'link') {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'row-icon-btn no-swipe';
        editBtn.textContent = '✎';
        editBtn.setAttribute('aria-label', 'ערוך קישור');
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!client?.connected) {
            showToast('צריך להיות מחובר למסך כדי לערוך קישור');
            return;
          }
          openSheet('link', entry.item);
        });
        controls.appendChild(editBtn);
      }
    }

    const handle = document.createElement('span');
    handle.className = 'drag-handle';
    handle.textContent = '⋮⋮';
    handle.title = 'גרור לשינוי סדר';
    handle.setAttribute('aria-label', 'גרור לשינוי סדר');
    bindDragHandle(handle, wrapper, index);
    controls.appendChild(handle);

    surface.append(thumb, body, controls);
    wrapper.append(actions, surface);

    attachSwipeDelete(wrapper, surface, {
      label: entry.item.title || 'פריט',
      canDelete: () => entry.type !== 'link' || Boolean(client?.connected),
      onBlocked: () => showToast('צריך להיות מחובר למסך כדי למחוק קישור'),
      onDelete: () => deleteEntry(entry),
      onTap: () => handleEntryTap(entry),
    });

    frag.appendChild(wrapper);
  });

  unifiedListEl.appendChild(frag);
  updateRowStatesOnly();
}

// --- Search, Reorder Toggle, Inline Reset Default Links ---
let searchDebounce = null;
searchInput.addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => {
    searchQuery = searchInput.value;
    renderUnifiedList();
  }, 90);
});

reorderModeBtn.addEventListener('click', () => {
  reorderMode = !reorderMode;
  reorderModeBtn.classList.toggle('active', reorderMode);
  reorderModeBtn.setAttribute('aria-pressed', String(reorderMode));
  closeAnyOpenSwipe();
  renderUnifiedList(true);
});

resetLinksBtn.addEventListener('click', () => {
  if (!client?.connected) {
    showToast('צריך להיות מחובר למסך כדי לשחזר קישורים');
    return;
  }
  resetLinksBtn.classList.add('hidden');
  resetLinksConfirm.classList.remove('hidden');
});

resetLinksNoBtn.addEventListener('click', () => {
  resetLinksConfirm.classList.add('hidden');
  resetLinksBtn.classList.remove('hidden');
});

resetLinksYesBtn.addEventListener('click', () => {
  resetLinksConfirm.classList.add('hidden');
  resetLinksBtn.classList.remove('hidden');
  if (sendLinksOp({ op: 'reset' })) {
    showToast('רשימת קישורי ברירת המחדל שוחזרה');
  }
});

// Close any swiped row when user taps outside the list
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest?.('.swipe-item')) {
    closeAnyOpenSwipe();
  }
});

// --- Boot ---
async function init() {
  library = await loadLibrary();
  await renderUnifiedList(true);

  const params = new URLSearchParams(window.location.search);
  const code = params.get('session');
  if (code) {
    connectToSession(code);
  } else {
    pairPrompt.classList.remove('hidden');
    controllerMain.classList.add('hidden');
  }
}

init();
