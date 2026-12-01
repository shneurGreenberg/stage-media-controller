/**
 * Universal Links / Playlist store and URL classification (YouTube, Google Slides, direct video, web pages).
 * Stage is the source of truth (persisted in localStorage); Mobile Remote syncs bidirectionally.
 */

export const DEFAULTS_VERSION = 3;

// Clean universal default (no event-specific hardcoded links)
export const DEFAULT_LINKS = [];

// Sites known to refuse being shown inside an iframe (X-Frame-Options / CSP frame-ancestors).
const NO_FRAME_HOSTS = ['chabad.org', 'chabadpedia.co.il', 'wikipedia.org', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com'];

const STAGE_KEY = 'smc_stage_links_v2';
const CACHE_KEY = 'smc_links_cache_v2';
const MAX_LINKS = 500;

const cloneDefaults = () => DEFAULT_LINKS.map((l) => ({ ...l }));

/** Stage side (source of truth): { links, removed } persisted in localStorage. */
export function loadStageLinks() {
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(STAGE_KEY) || 'null');
  } catch {
    stored = null;
  }
  if (!stored || !Array.isArray(stored.links)) {
    const fresh = { v: DEFAULTS_VERSION, links: cloneDefaults(), removed: [] };
    saveStageLinks(fresh);
    return fresh;
  }
  stored.removed = Array.isArray(stored.removed) ? stored.removed : [];
  if ((stored.v || 1) < DEFAULTS_VERSION) {
    stored.v = DEFAULTS_VERSION;
    saveStageLinks(stored);
  }
  return stored;
}

export function saveStageLinks(store) {
  try {
    localStorage.setItem(STAGE_KEY, JSON.stringify({ v: store.v || DEFAULTS_VERSION, links: store.links, removed: store.removed || [] }));
  } catch {
    // storage unavailable: still works for this session
  }
}

function cleanItem(raw, fallbackId) {
  const url = normalizeUrl(raw?.url);
  if (!url) return null;
  const item = {
    id: String(raw.id || fallbackId || makeLinkId()).slice(0, 80),
    title: String(raw.title || hostOf(url)).trim().slice(0, 200) || hostOf(url),
    url,
  };
  if (raw.group) item.group = String(raw.group).slice(0, 80);
  if (raw.mode === 'window') item.mode = 'window';
  return item;
}

/** Apply one edit operation (from the stage UI or the phone) to a store. Returns true if changed. */
export function applyLinksOp(store, op) {
  const list = store.links;
  const idx = (id) => list.findIndex((l) => l.id === id);
  switch (op?.op) {
    case 'add': {
      if (list.length >= MAX_LINKS) return false;
      const item = cleanItem({ ...op.item, id: makeLinkId() });
      if (!item) return false;
      list.unshift(item);
      return true;
    }
    case 'update': {
      const i = idx(op.id);
      if (i < 0) return false;
      const merged = cleanItem({
        ...list[i],
        ...op.fields,
        mode: op.fields && 'mode' in op.fields ? op.fields.mode : list[i].mode,
        id: list[i].id,
      });
      if (!merged) return false;
      list[i] = merged;
      return true;
    }
    case 'rename': {
      const i = idx(op.id);
      if (i < 0) return false;
      const nextTitle = String(op.title || '').trim().slice(0, 200);
      if (!nextTitle) return false;
      list[i] = { ...list[i], title: nextTitle };
      return true;
    }
    case 'remove': {
      const i = idx(op.id);
      if (i < 0) return false;
      list.splice(i, 1);
      return true;
    }
    case 'move': {
      const i = idx(op.id);
      const j = i + (Number(op.delta) < 0 ? -1 : 1);
      if (i < 0 || j < 0 || j >= list.length) return false;
      [list[i], list[j]] = [list[j], list[i]];
      return true;
    }
    case 'reorder': {
      if (!Array.isArray(op.ids) || op.ids.length === 0) return false;
      const byId = new Map(list.map((l) => [l.id, l]));
      const next = [];
      const seen = new Set();
      for (const id of op.ids) {
        if (byId.has(id) && !seen.has(id)) {
          seen.add(id);
          next.push(byId.get(id));
        }
      }
      for (const l of list) {
        if (!seen.has(l.id)) next.push(l);
      }
      store.links = next;
      return true;
    }
    case 'reset':
    case 'clear-all': {
      store.links = cloneDefaults();
      store.removed = [];
      return true;
    }
    default:
      return false;
  }
}

/** Phone side: last list received from the stage, cached for offline display. */
export function loadLinksCache() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // ignore
  }
  return cloneDefaults();
}

export function saveLinksCache(list) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function makeLinkId() {
  return `lnk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.href;
  } catch {
    return null;
  }
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function parseStart(u) {
  const raw = u.searchParams.get('t') || u.searchParams.get('start');
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) return Number(raw);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw);
  return m ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
}

/** -> { kind: 'youtube', videoId?, listId?, start } | { kind: 'video' } | { kind: 'slides', embedUrl } | { kind: 'page' } */
export function classifyUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return { kind: 'page' };
  }
  const host = u.hostname.replace(/^www\./, '').replace(/^m\./, '');
  if (host === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0];
    if (id) return { kind: 'youtube', videoId: id, start: parseStart(u) };
  }
  if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    const v = u.searchParams.get('v');
    if (v) return { kind: 'youtube', videoId: v, start: parseStart(u) };
    const m = /^\/(?:embed|shorts|live)\/([\w-]{6,})/.exec(u.pathname);
    if (m && m[1] !== 'videoseries') return { kind: 'youtube', videoId: m[1], start: parseStart(u) };
    const list = u.searchParams.get('list');
    if (list) return { kind: 'youtube', listId: list, start: 0 };
  }
  if (host === 'docs.google.com') {
    const m = /^\/presentation\/d\/([\w-]{10,})/.exec(u.pathname);
    if (m) {
      return {
        kind: 'slides',
        embedUrl: `https://docs.google.com/presentation/d/${encodeURIComponent(m[1])}/embed?start=false&loop=false&delayms=60000`,
      };
    }
  }
  if (/\.(mp4|webm|mov|m4v|ogv)$/i.test(u.pathname)) return { kind: 'video' };
  return { kind: 'page' };
}

export function youtubeEmbedUrl(info, { muted = false, origin = '' } = {}) {
  const p = new URLSearchParams({ autoplay: '1', rel: '0', playsinline: '1', enablejsapi: '1', modestbranding: '1' });
  const resolvedOrigin =
    origin ||
    (typeof globalThis !== 'undefined' &&
    globalThis.location &&
    /^https?:$/i.test(globalThis.location.protocol)
      ? globalThis.location.origin
      : '');
  if (resolvedOrigin) p.set('origin', resolvedOrigin);
  if (muted) p.set('mute', '1');
  if (info.start) p.set('start', String(info.start));
  if (info.videoId) return `https://www.youtube.com/embed/${encodeURIComponent(info.videoId)}?${p}`;
  p.set('list', info.listId);
  return `https://www.youtube.com/embed/videoseries?${p}`;
}

export function isFrameBlockedHost(url) {
  const h = hostOf(url);
  return NO_FRAME_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}
