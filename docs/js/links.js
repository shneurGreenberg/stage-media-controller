/**
 * Links / playlist: default farbrengen list, localStorage persistence (phone controller side)
 * and URL classification (used by the stage to decide how to show a link fullscreen).
 */

const STORAGE_KEY = 'smc_links_v1';

const YT = (id, title, extra = {}) => ({
  id: `yt_${id}`,
  title,
  url: `https://www.youtube.com/watch?v=${id}`,
  ...extra,
});

// Preloaded list for the 19 Kislev farbrengen (collected from the open browser tabs).
export const DEFAULT_LINKS = [
  YT('akFkBs0EtjY', '19 кислева — новый год хасидизма (МЕОЦ)'),
  YT('M5RytUCXp8w', '19 Кислева — Новый год хасидизма (STMEGI TV)'),
  YT('OY5cj77SOlc', 'Видео 19 Кислева (DARKEINU)'),
  YT('dx8_l1LiX_g', 'Новый Год хасидизма — 19 Кислева (EveryJew)'),
  YT('U79w9oawHNU', '19 Кислева (א׳מעשה, детям)', { url: 'https://www.youtube.com/watch?v=U79w9oawHNU&t=529s' }),
  YT('qHSJ-sQ9zaw', 'Padah Beshalom (JEM)'),
  YT('jni7QGwkml0', 'Нигун «Пада бешалом»'),
  YT('TBEGnslWVBc', 'Niggun Nyet Nyet Nikavo — The Lubavitcher Rebbe'),
  YT('5RWYMbel1Fo', 'פדה בשלום — נמואל הרוש, מענדי ג׳רופי, שמחה פרידמן'),
  YT('HDrvxGTtcjE', 'ניגון ארבע בבות'),
  YT('3mqtueYy56c', "ניגון ד' בבות — מתוך מופע 'צמאה'"),
  YT('zbnGmqVWXfI', 'ארבע בבות — אור ונעם שפייר'),
  {
    id: 'mp4_yudtes_ep03',
    title: 'Йуд-Тэс Кислев, серия 3 (Chabad Kids)',
    url: 'https://chabadkidsvideos.com/v/YudTes_Kislev_Ep03_RU.mp4',
  },
  {
    id: 'mp4_rebbe_teaches',
    title: 'Ребе объясняет: Йуд-Тэс Кислев (Chabad Kids)',
    url: 'https://chabadkidsvideos.com/v/Rebbe_Teaches_YudTesKislev_RU.mp4',
  },
  {
    id: 'page_arba_bavot',
    title: 'Нигун Четырех Врат (Арба Бавот) — Habad.ru',
    url: 'https://ru.chabad.org/library/article_cdo/aid/2097076',
    mode: 'window',
  },
  {
    id: 'page_hayom_yom',
    title: 'היום יום — י״ט כסלו (חב״דפדיה)',
    url: 'https://chabadpedia.co.il/wiki/%D7%AA%D7%91%D7%A0%D7%99%D7%AA:%D7%94%D7%99%D7%95%D7%9D_%D7%99%D7%95%D7%9D/%D7%99%22%D7%98_%D7%9B%D7%A1%D7%9C%D7%95',
    mode: 'window',
  },
];

// Sites known to refuse being shown inside an iframe (X-Frame-Options / CSP frame-ancestors).
const NO_FRAME_HOSTS = ['chabad.org', 'chabadpedia.co.il', 'wikipedia.org', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com'];

export function loadLinks() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // fall through to defaults
  }
  const fresh = DEFAULT_LINKS.map((l) => ({ ...l }));
  saveLinks(fresh);
  return fresh;
}

export function saveLinks(list) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // storage full / disabled: list still works for this session
  }
}

export function resetLinks() {
  localStorage.removeItem(STORAGE_KEY);
  return loadLinks();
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

/** -> { kind: 'youtube', videoId?, listId?, start } | { kind: 'video' } | { kind: 'page' } */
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
