/**
 * Links / playlist: default farbrengen list, localStorage persistence (phone controller side)
 * and URL classification (used by the stage to decide how to show a link fullscreen).
 */

const STORAGE_KEY = 'smc_links_v1';

export const DEFAULTS_VERSION = 2;

const G_KISLEV = '19 Кислева — סרטונים';
const G_RELEASE = 'שחרור אדמו״ר הזקן — שיעורים';
const G_PADA = 'ניגון פדה בשלום';
const G_ARBA = 'ניגון ארבע בבות';
const G_MORE = 'ניגונים נוספים';
const G_KIDS = 'סרטי ילדים';
const G_READ = 'קריאה ומאמרים';

const YT = (id, title, group, extra = {}) => ({
  id: `yt_${id}`,
  title,
  group,
  url: `https://www.youtube.com/watch?v=${id}`,
  ...extra,
});

const PAGE = (id, title, group, url) => ({ id, title, group, url, mode: 'window' });

// Preloaded list for the 19 Kislev farbrengen (collected from the Chrome tabs and tab history).
export const DEFAULT_LINKS = [
  YT('akFkBs0EtjY', '19 кислева — новый год хасидизма (МЕОЦ)', G_KISLEV),
  YT('M5RytUCXp8w', '19 Кислева — Новый год хасидизма (STMEGI TV)', G_KISLEV),
  YT('OY5cj77SOlc', 'Видео 19 Кислева (DARKEINU)', G_KISLEV),
  YT('XL75EiPm-WY', '19 Кислева (DARKEINU)', G_KISLEV),
  YT('dx8_l1LiX_g', 'Новый Год хасидизма — 19 Кислева (EveryJew)', G_KISLEV),
  YT('V_DqOy1qh4E', '19 Кислева, Новый год хасидизма (Синагога Петербурга)', G_KISLEV),
  YT('l1BiWDJ6j5Y', '19 кислева — День, когда «осветилась» и ожила Тора', G_KISLEV),
  YT('U79w9oawHNU', '19 Кислева (א׳מעשה, детям)', G_KISLEV, { url: 'https://www.youtube.com/watch?v=U79w9oawHNU&t=529s' }),

  YT('YppfPRsp2SA', 'Чему нас учит освобождение Алтер Ребе из тюрьмы?', G_RELEASE),
  YT('snO5wWqudZU', '«Он избавил с миром» — Будущее избавление', G_RELEASE),
  YT('BaIHVvN53Wk', 'Небольшой вопрос в тюрьме, который изменил всё', G_RELEASE),

  YT('qHSJ-sQ9zaw', 'Padah Beshalom (JEM)', G_PADA),
  YT('jni7QGwkml0', 'Нигун «Пада бешалом»', G_PADA),
  YT('5RWYMbel1Fo', 'פדה בשלום — נמואל הרוש, מענדי ג׳רופי, שמחה פרידמן', G_PADA),
  YT('CGAeHiuyLZs', 'פדה בשלום נפשי — הקליפ הרשמי (ג׳רופי, פרידמן, הרוש)', G_PADA),
  YT('vqVY6U8t-d4', 'פדה בשלום — אברהם פריד ואביתר בנאי', G_PADA),
  YT('_NUO6QbKI_c', 'פדה בשלום — מיכאל אזולאי', G_PADA),
  YT('xa669whpDTE', 'פדה בשלום // י״ט כסלו — חג הגאולה (ניגוני חב״ד)', G_PADA),
  YT('TjA0yqq1KZE', '"Podoh BeSholom" — RebbeDaily #1932', G_PADA),
  PAGE('page_podo_vesholoim', 'Подо вэшолойм — текст и перевод (Habad.ru)', G_PADA, 'https://ru.chabad.org/library/article_cdo/aid/1407102'),

  YT('HDrvxGTtcjE', 'ניגון ארבע בבות', G_ARBA),
  YT('3mqtueYy56c', "ניגון ד' בבות — מתוך מופע 'צמאה' תשפ״ג", G_ARBA),
  YT('zbnGmqVWXfI', 'ארבע בבות — אור ונעם שפייר', G_ARBA),
  YT('xKyP-baD0xI', 'ארבע בבות — שמוליק ברגר ושרגא פראנק', G_ARBA),
  YT('LiFgYemjeVM', 'ארבע בבות — ארבע עולמות (צמאה תשפ״ו)', G_ARBA),
  YT('SKGSrvXpqQQ', "ד' בבות חב״ד — מקהלת שירה ודוד הלר", G_ARBA),
  YT('lV7O2Cd9j38', 'ניגון ארבע בבות של אדמו״ר הזקן (שער הניגון)', G_ARBA),
  YT('eYzaFwzCy0E', 'Arba Bavot — Jewish Wedding Violin Niggun', G_ARBA),
  PAGE('page_arba_bavot', 'Нигун Четырех Врат (Арба Бавот) — Habad.ru', G_ARBA, 'https://ru.chabad.org/library/article_cdo/aid/2097076'),

  YT('TBEGnslWVBc', 'Niggun Nyet Nyet Nikavo — The Lubavitcher Rebbe', G_MORE),
  YT('V7zZwnhz_r0', 'Борис Финкельштейн — Нет, нет никого кроме Бога одного', G_MORE),
  YT('nGk-knYTD4c', "Niggun Tzomah L'cha Nafshi — The Lubavitcher Rebbe", G_MORE),

  {
    id: 'mp4_yudtes_ep03',
    title: 'Йуд-Тэс Кислев, серия 3 (Chabad Kids)',
    group: G_KIDS,
    url: 'https://chabadkidsvideos.com/v/YudTes_Kislev_Ep03_RU.mp4',
  },
  {
    id: 'mp4_rebbe_teaches',
    title: 'Ребе объясняет: Йуд-Тэс Кислев (Chabad Kids)',
    group: G_KIDS,
    url: 'https://chabadkidsvideos.com/v/Rebbe_Teaches_YudTesKislev_RU.mp4',
  },

  PAGE('page_new_year_hasidism', 'Что такое Новый год хасидизма — Habad.ru', G_READ, 'https://ru.chabad.org/library/article_cdo/aid/788709'),
  PAGE(
    'page_hayom_yom',
    'היום יום — י״ט כסלו (חב״דפדיה)',
    G_READ,
    'https://chabadpedia.co.il/wiki/%D7%AA%D7%91%D7%A0%D7%99%D7%AA:%D7%94%D7%99%D7%95%D7%9D_%D7%99%D7%95%D7%9D/%D7%99%22%D7%98_%D7%9B%D7%A1%D7%9C%D7%95',
  ),
];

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
    // New default links shipped: append the ones the user has not seen or removed.
    const have = new Set(stored.links.map((l) => l.id));
    const gone = new Set(stored.removed);
    for (const d of cloneDefaults()) {
      if (!have.has(d.id) && !gone.has(d.id)) stored.links.push(d);
    }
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
      list.push(item);
      return true;
    }
    case 'update': {
      const i = idx(op.id);
      if (i < 0) return false;
      const merged = cleanItem({ ...list[i], ...op.fields, mode: op.fields && 'mode' in op.fields ? op.fields.mode : list[i].mode, id: list[i].id });
      if (!merged) return false;
      list[i] = merged;
      return true;
    }
    case 'remove': {
      const i = idx(op.id);
      if (i < 0) return false;
      list.splice(i, 1);
      if (DEFAULT_LINKS.some((d) => d.id === op.id)) {
        store.removed = Array.from(new Set([...(store.removed || []), op.id]));
      }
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
    case 'reset': {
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
  return m ? (Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0)) : 0;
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

export function youtubeEmbedUrl(info, { muted = false } = {}) {
  const p = new URLSearchParams({ autoplay: '1', rel: '0', playsinline: '1', enablejsapi: '1', modestbranding: '1' });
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
