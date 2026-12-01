/**
 * Pure, testable background Pre-Sync queue builder.
 * Priority order when Remote connects to Stage:
 *   1. Local background music (active track first, then any other local audio tracks; skips YouTube BGM)
 *   2. Local master backgrounds (active background first, then all other saved backgrounds -> instant switching!)
 *   3. Local rundown items in exact list order (images, videos, and presentation slides in order)
 * Already-cached asset IDs on Stage are skipped cleanly.
 */
import { buildUnifiedList } from './library-model.js';

export function buildPresyncQueue(library, links = [], cachedAssetIds = new Set()) {
  const queue = [];
  const seen = new Set(cachedAssetIds instanceof Set ? cachedAssetIds : Array.from(cachedAssetIds || []));

  const enqueue = (assetId, kind, label, itemId = null) => {
    if (!assetId || seen.has(assetId)) return;
    seen.add(assetId);
    queue.push({ assetId, kind, label: label || 'קובץ', itemId });
  };

  // 1. Local background music FIRST (so BGM is immediately ready on Stage!)
  const audios = Array.isArray(library?.audios) ? library.audios : [];
  const activeAudio = audios.find((a) => a.id === library?.activeAudioId);
  if (activeAudio && activeAudio.kind !== 'youtube' && activeAudio.assetId) {
    enqueue(activeAudio.assetId, 'audio', activeAudio.title || 'מוזיקת רקע', activeAudio.id);
  }
  for (const a of audios) {
    if (a.kind !== 'youtube' && a.assetId) {
      enqueue(a.assetId, 'audio', a.title || 'מוזיקת רקע', a.id);
    }
  }

  // 2. Local master backgrounds SECOND (active first, then all others so background switching is instant!)
  const backgrounds = Array.isArray(library?.backgrounds) ? library.backgrounds : [];
  const activeBg = backgrounds.find((b) => b.id === library?.activeBackgroundId);
  if (activeBg?.assetId) {
    enqueue(activeBg.assetId, 'background', activeBg.title || 'רקע ראשי', activeBg.id);
  }
  for (const b of backgrounds) {
    if (b?.assetId) {
      enqueue(b.assetId, 'background', b.title || 'רקע ראשי', b.id);
    }
  }

  // 3. Rundown list items in exact presenter order
  const unified = buildUnifiedList(library, links);
  for (const entry of unified) {
    if (entry.type === 'image' && entry.item?.assetId) {
      enqueue(entry.item.assetId, 'image', entry.item.title || 'תמונה', entry.id);
    } else if (entry.type === 'video' && entry.item?.assetId) {
      enqueue(entry.item.assetId, 'video', entry.item.title || 'סרטון', entry.id);
    } else if (entry.type === 'deck' && Array.isArray(entry.item?.slides)) {
      entry.item.slides.forEach((slide, idx) => {
        if (slide?.assetId) {
          enqueue(slide.assetId, 'deck', `${entry.item.title || 'מצגת'} (${idx + 1})`, entry.id);
        }
      });
    }
  }

  return queue;
}
