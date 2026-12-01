/**
 * Pure, testable model for the unified rundown library (decks, images, videos, audios, backgrounds, links).
 * Keeps all item types in ONE clean ordered list; category selection is only shown when uploading.
 */

export const ITEM_TYPES = {
  deck: { key: 'decks', label: 'מצגת', icon: '📑', badgeClass: 'type-deck' },
  image: { key: 'images', label: 'תמונה', icon: '🖼️', badgeClass: 'type-image' },
  video: { key: 'videos', label: 'וידאו', icon: '🎬', badgeClass: 'type-video' },
  audio: { key: 'audios', label: 'מוזיקה', icon: '🎵', badgeClass: 'type-audio' },
  background: { key: 'backgrounds', label: 'רקע', icon: '🌄', badgeClass: 'type-bg' },
  link: { key: 'links', label: 'קישור', icon: '🔗', badgeClass: 'type-link' },
};

export function makeUnifiedKey(type, id) {
  return `${type}:${id}`;
}

export function parseUnifiedKey(key) {
  const idx = String(key || '').indexOf(':');
  if (idx < 1) return null;
  return { type: key.slice(0, idx), id: key.slice(idx + 1) };
}

/**
 * Detect upload category automatically from file extension/MIME when using smart upload.
 */
export function detectUploadCategory(files) {
  const list = Array.from(files || []);
  if (list.length === 0) return null;
  if (list.length > 1) {
    const allImages = list.every((f) => isImageFile(f));
    if (allImages) return 'decks'; // Multiple images selected together -> slide deck
  }
  const first = list[0];
  const name = String(first?.name || '').toLowerCase();
  const mime = String(first?.type || '').toLowerCase();

  if (/\.(pptx|ppsx|odp|pdf|txt|md)$/i.test(name) || mime === 'application/pdf') return 'decks';
  if (/\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(name) || mime.startsWith('video/')) return 'videos';
  if (/\.(mp3|wav|m4a|ogg|aac|flac|opus)$/i.test(name) || mime.startsWith('audio/')) return 'audios';
  if (isImageFile(first)) return 'images';
  return null;
}

export function isImageFile(file) {
  const name = String(file?.name || '').toLowerCase();
  const mime = String(file?.type || '').toLowerCase();
  return mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(name);
}

/**
 * Build a unified, ordered list of all playable/selectable items across local library + synced links.
 * - Custom order stored in `library.order` (array of `${type}:${id}`).
 * - Newly uploaded local items not yet in `order` are placed at the TOP (most recent first).
 * - Links not yet in `order` follow in their native stage order.
 * - Backgrounds are also included (with default background accessible via quick picker or list).
 */
export function buildUnifiedList(library, links = []) {
  const map = new Map();
  const newLocalEntries = [];
  const newLinkEntries = [];

  const addItem = (type, item, bucket) => {
    const uKey = makeUnifiedKey(type, item.id);
    const entry = { uKey, type, id: item.id, item };
    map.set(uKey, entry);
    bucket.push(entry);
  };

  for (const d of library?.decks || []) addItem('deck', d, newLocalEntries);
  for (const img of library?.images || []) addItem('image', img, newLocalEntries);
  for (const v of library?.videos || []) addItem('video', v, newLocalEntries);
  for (const a of library?.audios || []) addItem('audio', a, newLocalEntries);
  for (const b of library?.backgrounds || []) addItem('background', b, newLocalEntries);
  for (const l of links || []) addItem('link', l, newLinkEntries);

  // Sort unseen local entries newest-first so freshly uploaded files appear immediately at the top
  newLocalEntries.sort((a, b) => (Number(b.item.createdAt) || 0) - (Number(a.item.createdAt) || 0));

  const savedOrder = Array.isArray(library?.order) ? library.order : [];
  const seen = new Set();
  const orderedExisting = [];

  for (const key of savedOrder) {
    if (map.has(key) && !seen.has(key)) {
      seen.add(key);
      orderedExisting.push(map.get(key));
    }
  }

  const unseenLocal = newLocalEntries.filter((e) => !seen.has(e.uKey));
  unseenLocal.forEach((e) => seen.add(e.uKey));

  const unseenLinks = newLinkEntries.filter((e) => !seen.has(e.uKey));
  unseenLinks.forEach((e) => seen.add(e.uKey));

  return [...unseenLocal, ...orderedExisting, ...unseenLinks];
}

/**
 * Filter unified entries by a free-text query (matches Hebrew, Russian, English title, group, host, or type label).
 */
export function filterUnifiedList(entries, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return entries;
  return entries.filter(({ type, item }) => {
    const typeLabel = ITEM_TYPES[type]?.label || '';
    const haystack = [
      item.title || '',
      item.group || '',
      item.url || '',
      typeLabel,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

/**
 * Reorder an item from `fromKey` to `toKey` (or by index) and return the new persisted order array.
 */
export function reorderUnifiedKeys(currentEntries, fromIndex, toIndex) {
  const keys = currentEntries.map((e) => e.uKey);
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= keys.length ||
    toIndex >= keys.length ||
    fromIndex === toIndex
  ) {
    return keys;
  }
  const [moved] = keys.splice(fromIndex, 1);
  keys.splice(toIndex, 0, moved);
  return keys;
}

/**
 * Prepend one or more newly created unified keys to `library.order` (deduplicated).
 */
export function prependToOrder(existingOrder, newKeys) {
  const add = Array.isArray(newKeys) ? newKeys : [newKeys];
  const addSet = new Set(add);
  const rest = (Array.isArray(existingOrder) ? existingOrder : []).filter((k) => !addSet.has(k));
  return [...add, ...rest];
}

/**
 * Remove a unified key from `library.order`.
 */
export function removeFromOrder(existingOrder, keyToRemove) {
  return (Array.isArray(existingOrder) ? existingOrder : []).filter((k) => k !== keyToRemove);
}
