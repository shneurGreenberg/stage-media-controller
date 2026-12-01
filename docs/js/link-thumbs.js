/**
 * Thumbnails for the links list.
 *  - YouTube: i.ytimg.com poster.
 *  - Direct video files: one frame captured client-side (hidden <video> + <canvas>), cached in localStorage.
 *  - Pages: favicon on a placeholder.
 * Every thumbnail starts as a placeholder and is upgraded when the image is available; failures keep the placeholder.
 */
import { classifyUrl, hostOf } from './links.js';
import { svgIcon } from './icons.js';

const CACHE_KEY = 'smc_thumb_cache_v1';
const MAX_CACHE = 80;

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function writeCache(cache) {
  const keys = Object.keys(cache);
  if (keys.length > MAX_CACHE) keys.slice(0, keys.length - MAX_CACHE).forEach((k) => delete cache[k]);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // quota exceeded: drop the cache, thumbnails are re-created on demand
    try { localStorage.removeItem(CACHE_KEY); } catch { /* ignore */ }
  }
}

// --- sequential mp4 frame capture ---
const failed = new Set();
const inflight = new Map();
let chain = Promise.resolve();

function captureFrame(url) {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.crossOrigin = 'anonymous';
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 20000);
    video.addEventListener('error', () => finish(null));
    video.addEventListener('loadedmetadata', () => {
      const d = Number.isFinite(video.duration) ? video.duration : 0;
      try {
        video.currentTime = Math.min(Math.max(d * 0.1, 1), Math.max(d - 0.1, 0));
      } catch {
        finish(null);
      }
    });
    video.addEventListener('seeked', () => {
      try {
        const w = 320;
        const h = Math.round((w * (video.videoHeight || 9)) / (video.videoWidth || 16));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(video, 0, 0, w, h);
        finish(canvas.toDataURL('image/jpeg', 0.7));
      } catch {
        finish(null); // tainted canvas (no CORS) or decode failure
      }
    });
    video.src = url;
  });
}

function videoThumb(url) {
  const cache = readCache();
  if (cache[url]) return Promise.resolve(cache[url]);
  if (failed.has(url)) return Promise.resolve(null);
  if (inflight.has(url)) return inflight.get(url);
  const p = (chain = chain.then(() => captureFrame(url))).then((data) => {
    inflight.delete(url);
    if (!data) {
      failed.add(url);
      return null;
    }
    const c = readCache();
    c[url] = data;
    writeCache(c);
    return data;
  });
  inflight.set(url, p);
  return p;
}

/** Fill `el` (a .lk-thumb container) with a thumbnail for the link item. */
export function attachThumb(el, item) {
  const info = classifyUrl(item.url);
  el.classList.add(`kind-${info.kind}`);
  const ph = document.createElement('span');
  ph.className = 'lk-thumb-ph';
  if (info.kind === 'youtube') {
    ph.innerHTML = svgIcon('play', 18);
  } else if (info.kind === 'video') {
    ph.innerHTML = svgIcon('video', 20);
  } else if (info.kind === 'slides') {
    ph.innerHTML = svgIcon('slides', 20);
  } else {
    ph.innerHTML = svgIcon('globe', 18);
  }
  el.appendChild(ph);

  const addImg = (src, cls = '') => {
    const img = document.createElement('img');
    img.className = `lk-thumb-img ${cls}`.trim();
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('load', () => el.classList.add('has-img'));
    img.addEventListener('error', () => img.remove());
    img.src = src;
    el.appendChild(img);
  };

  if (info.kind === 'youtube' && info.videoId) {
    addImg(`https://i.ytimg.com/vi/${encodeURIComponent(info.videoId)}/mqdefault.jpg`);
  } else if (info.kind === 'video') {
    videoThumb(item.url).then((data) => {
      if (data && el.isConnected !== false) addImg(data);
    });
  } else if (info.kind === 'page') {
    const host = hostOf(item.url);
    if (host) addImg(`https://${host}/favicon.ico`, 'is-favicon');
  }
}
