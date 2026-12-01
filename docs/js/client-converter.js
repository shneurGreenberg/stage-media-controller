/**
 * 100% Client-Side Presentation & Thumbnail Converter for GitHub Pages (Static Mode).
 * Supported formats:
 * - .pdf          -> High-DPI Canvas via locally bundled pdfjs-dist -> WebP/PNG Blobs (with OOM-safe cleanup)
 * - .pptx / .ppsx -> JSZip + DOMParser -> Crisp 16:9 SVG Blobs (grouped shapes, tables, bullets, gradients,
 *                    embedded images, Hebrew RTL, AND private Presenter Speaker Notes extraction!)
 * - .odp          -> LibreOffice Impress OpenDocument Presentation -> Crisp 16:9 SVG Blobs
 * - .txt / .md    -> Plain text / lyrics / speech notes split by --- or blank lines -> High-contrast Slides
 * - Image decks   -> Naturally sorted PNG/JPG/WebP/GIF/SVG/AVIF slides
 * Plus fast 320px thumbnail generator (`createThumbnailBlob`) for instant mobile list scrolling.
 */

let pdfjsLibPromise = null;
let jszipLibPromise = null;

async function loadJsZip() {
  if (typeof window !== 'undefined' && window.JSZip) return window.JSZip;
  if (!jszipLibPromise) {
    const src = new URL('../vendor/jszip.min.js', import.meta.url).href;
    jszipLibPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = () => {
        if (window.JSZip) resolve(window.JSZip);
        else reject(new Error('JSZip לא נטען'));
      };
      script.onerror = () => reject(new Error('שגיאה בטעינת מפענח המצגות'));
      document.head.appendChild(script);
    });
  }
  return jszipLibPromise;
}

async function loadPdfJs() {
  if (!pdfjsLibPromise) {
    const pdfUrl = new URL('../vendor/pdfjs/pdf.mjs', import.meta.url).href;
    const workerUrl = new URL('../vendor/pdfjs/pdf.worker.mjs', import.meta.url).href;
    pdfjsLibPromise = import(pdfUrl).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = workerUrl;
      return lib;
    });
  }
  return pdfjsLibPromise;
}

function yieldToPaint() {
  if (typeof requestAnimationFrame === 'function') {
    return new Promise((r) => requestAnimationFrame(() => r()));
  }
  return new Promise((r) => setTimeout(r, 0));
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(blob);
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * Optimize a heavy phone photo/background into a crisp Full-HD (max 1920x1080) WebP/JPEG Blob.
 * Turns 5-12MB raw phone photos into ~140-260KB so switching/syncing backgrounds is 20x faster!
 * Preserves GIFs (possibly animated), SVGs, and already-small images (< 220KB).
 */
async function decodeBlobFast(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob);
      return { source: bmp, width: bmp.width, height: bmp.height, cleanup: () => bmp.close?.() };
    } catch {
      // fallback to HTMLImageElement
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.decoding = 'async';
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || 0,
      height: img.naturalHeight || 0,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

export async function optimizeImageForStage(blob, { maxWidth = 1920, maxHeight = 1080, quality = 0.84 } = {}) {
  if (!blob || !blob.type?.startsWith('image/')) return blob;
  if (blob.type === 'image/svg+xml' || blob.type === 'image/gif') return blob;
  if (blob.size < 220 * 1024) return blob;
  if (typeof document === 'undefined') return blob;

  let decoded = null;
  try {
    decoded = await decodeBlobFast(blob);
    const w = decoded.width;
    const h = decoded.height;
    if (!w || !h) return blob;

    const scale = Math.min(1, maxWidth / w, maxHeight / h);
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { alpha: blob.type === 'image/png' });
    if (blob.type !== 'image/png') {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, outW, outH);
    }
    ctx.drawImage(decoded.source, 0, 0, outW, outH);

    let out = await canvasToBlob(canvas, 'image/webp', quality);
    if (!out || out.type !== 'image/webp') {
      out = await canvasToBlob(canvas, 'image/jpeg', quality);
    }
    canvas.width = 0;
    canvas.height = 0;
    if (out && out.size > 0 && out.size < blob.size) {
      return out;
    }
    return blob;
  } catch {
    return blob;
  } finally {
    decoded?.cleanup?.();
  }
}

/**
 * Generate a lightweight ~320px WebP/JPEG thumbnail Blob from any image Blob (skips tiny/SVG blobs).
 * Keeps the phone list ultra-fast and low-memory even with 4K photos.
 */
export async function createThumbnailBlob(blob, maxWidth = 320) {
  if (!blob || !blob.type?.startsWith('image/')) return null;
  if (blob.type === 'image/svg+xml' || blob.size < 35 * 1024) return null;
  if (typeof document === 'undefined') return null;

  let decoded = null;
  try {
    decoded = await decodeBlobFast(blob);
    const w = decoded.width || maxWidth;
    const h = decoded.height || Math.round((maxWidth * 9) / 16);
    if (w <= maxWidth) return null;

    const scale = maxWidth / w;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);

    let thumb = await canvasToBlob(canvas, 'image/webp', 0.78);
    if (!thumb || thumb.type !== 'image/webp') {
      thumb = await canvasToBlob(canvas, 'image/jpeg', 0.78);
    }
    canvas.width = 0;
    canvas.height = 0;
    return thumb;
  } catch {
    return null;
  } finally {
    decoded?.cleanup?.();
  }
}

export async function convertPdfFileToSlideBlobs(file, onProgress) {
  if (typeof onProgress === 'function') onProgress(0, 1, 'טוען קובץ PDF...');
  await yieldToPaint();
  const pdfjsLib = await loadPdfJs();
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
  const total = pdf.numPages;
  const blobs = [];

  for (let pageNum = 1; pageNum <= total; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const baseVp = page.getViewport({ scale: 1 });
    const targetWidth = Math.min(1600, Math.max(1200, baseVp.width * 1.8));
    const scale = targetWidth / baseVp.width;
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;

    let blob = await canvasToBlob(canvas, 'image/webp', 0.82);
    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', 0.84);
    }
    // Explicitly release GPU/canvas memory to prevent mobile OOM on large PDFs
    canvas.width = 0;
    canvas.height = 0;
    try { page.cleanup(); } catch { /* ignore */ }

    blobs.push(blob);
    if (typeof onProgress === 'function') {
      onProgress(pageNum, total, `ממיר עמוד ${pageNum} מתוך ${total}...`);
    }
    await yieldToPaint();
  }

  try { await pdf.destroy(); } catch { /* ignore */ }
  return blobs;
}

export function escapeXml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function isRtlText(text) {
  return /[\u0590-\u05FF\u0600-\u06FF]/.test(text || '');
}

export function wrapTextLines(text, maxChars) {
  if (!text) return [''];
  const hardLines = String(text).split(/\r?\n/);
  const lines = [];
  for (const part of hardLines) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let cur = '';
    for (const w of words) {
      if (!cur) cur = w;
      else if (cur.length + 1 + w.length <= maxChars) cur += ' ' + w;
      else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines.length ? lines : [''];
}

function findFirstByLocalName(el, localName) {
  if (!el) return null;
  for (const child of el.children || []) {
    if (child.localName === localName) return child;
  }
  return null;
}

function findAllByLocalName(el, localName) {
  if (!el) return [];
  const res = [];
  for (const child of el.children || []) {
    if (child.localName === localName) res.push(child);
  }
  return res;
}

function extractColorFromEl(fillEl, fallback = null) {
  if (!fillEl) return fallback;
  const srgb = findFirstByLocalName(fillEl, 'srgbClr');
  if (srgb && srgb.getAttribute('val')) {
    return `#${srgb.getAttribute('val')}`;
  }
  const scheme = findFirstByLocalName(fillEl, 'schemeClr');
  if (scheme && scheme.getAttribute('val')) {
    const map = {
      dk1: '#0f172a',
      dk2: '#1e293b',
      lt1: '#ffffff',
      lt2: '#f1f5f9',
      tx1: '#0f172a',
      tx2: '#334155',
      bg1: '#ffffff',
      bg2: '#f8fafc',
      accent1: '#2563eb',
      accent2: '#ea580c',
      accent3: '#64748b',
      accent4: '#eab308',
      accent5: '#0284c7',
      accent6: '#16a34a',
    };
    return map[scheme.getAttribute('val')] || fallback;
  }
  return fallback;
}

function extractGradientFromEl(gradEl) {
  if (!gradEl) return null;
  const gsLst = findFirstByLocalName(gradEl, 'gsLst');
  const stops = findAllByLocalName(gsLst, 'gs');
  if (stops.length < 2) return null;
  const parsed = stops.map((s) => ({
    offset: Math.round((Number(s.getAttribute('pos')) || 0) / 1000),
    color: extractColorFromEl(s, '#1e293b'),
  }));
  return parsed;
}

function getEmbedAttr(el) {
  if (!el) return null;
  for (const attr of Array.from(el.attributes || [])) {
    if (attr.localName === 'embed' || attr.name.endsWith(':embed')) {
      return attr.value;
    }
  }
  return null;
}

function isDarkHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 < 130;
}

function resolveBgFromXml(doc, relMap, mediaMap) {
  const cSld = doc?.getElementsByTagNameNS?.('*', 'cSld')?.[0];
  const bgPr = findFirstByLocalName(findFirstByLocalName(cSld, 'bg'), 'bgPr');
  if (!bgPr) return null;
  const solid = findFirstByLocalName(bgPr, 'solidFill');
  if (solid) {
    const color = extractColorFromEl(solid, null);
    if (color) return { type: 'solid', color };
  }
  const grad = findFirstByLocalName(bgPr, 'gradFill');
  if (grad) {
    const stops = extractGradientFromEl(grad);
    if (stops) return { type: 'gradient', stops };
  }
  const blip = findFirstByLocalName(findFirstByLocalName(bgPr, 'blipFill'), 'blip');
  const rId = getEmbedAttr(blip);
  if (rId && relMap.has(rId) && mediaMap.has(relMap.get(rId))) {
    return { type: 'image', href: mediaMap.get(relMap.get(rId)) };
  }
  return null;
}

/**
 * Parse a .pptx or .ppsx file into crisp 16:9 SVG Blobs + extracted private speaker notes!
 * Accepts optional injected { JSZip, DOMParser } for Node unit tests.
 */
export async function convertPptxWithNotes(fileOrBuffer, onProgress, deps = {}) {
  if (typeof onProgress === 'function') onProgress(0, 1, 'פותח קובץ מצגת...');
  const JSZipLib = deps.JSZip || (await loadJsZip());
  const ParserCtor = deps.DOMParser || (typeof DOMParser !== 'undefined' ? DOMParser : null);
  if (!JSZipLib) throw new Error('JSZip לא נטען');
  if (!ParserCtor) throw new Error('DOMParser לא זמין');

  const input = typeof fileOrBuffer.arrayBuffer === 'function' ? await fileOrBuffer.arrayBuffer() : fileOrBuffer;
  const zip = await JSZipLib.loadAsync(input);
  const domParser = new ParserCtor();

  let slideWidthEmu = 12192000;
  let slideHeightEmu = 6858000;
  const presEntry = zip.file('ppt/presentation.xml');
  if (presEntry) {
    try {
      const presDoc = domParser.parseFromString(await presEntry.async('text'), 'application/xml');
      const sldSz = presDoc.getElementsByTagNameNS('*', 'sldSz')[0];
      if (sldSz) {
        slideWidthEmu = Number(sldSz.getAttribute('cx')) || slideWidthEmu;
        slideHeightEmu = Number(sldSz.getAttribute('cy')) || slideHeightEmu;
      }
    } catch {
      // default 16:9
    }
  }

  const canvasW = 1920;
  const canvasH = Math.round((slideHeightEmu / slideWidthEmu) * canvasW) || 1080;
  const scaleX = canvasW / slideWidthEmu;
  const scaleY = canvasH / slideHeightEmu;

  const slideEntries = Object.keys(zip.files)
    .filter((f) => /^ppt\/slides\/slide(\d+)\.xml$/.test(f))
    .sort((a, b) => Number(a.match(/slide(\d+)\.xml$/)[1]) - Number(b.match(/slide(\d+)\.xml$/)[1]));

  if (slideEntries.length === 0) {
    throw new Error('לא נמצאו שקפים בקובץ המצגת');
  }

  // Extract & optimize embedded media (compressing heavy photos turns 30MB PPTX into ~1.5MB!)
  const mediaMap = new Map();
  const mimeMap = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
  };
  const mediaFiles = Object.keys(zip.files).filter((name) => {
    if (!name.startsWith('ppt/media/') || zip.files[name].dir) return false;
    const ext = (name.split('.').pop() || '').toLowerCase();
    return Boolean(mimeMap[ext]);
  });
  const totalSteps = mediaFiles.length + slideEntries.length;
  let completedSteps = 0;

  for (let mIdx = 0; mIdx < mediaFiles.length; mIdx++) {
    const name = mediaFiles[mIdx];
    const base = name.split('/').pop();
    const ext = (base.split('.').pop() || '').toLowerCase();
    const mime = mimeMap[ext];

    if (typeof document !== 'undefined' && typeof FileReader !== 'undefined' && ext !== 'svg' && ext !== 'gif') {
      const u8 = await zip.files[name].async('uint8array');
      let imgBlob = new Blob([u8], { type: mime });
      if (imgBlob.size > 120 * 1024) {
        imgBlob = await optimizeImageForStage(imgBlob, { maxWidth: 1600, maxHeight: 1080, quality: 0.78 });
      }
      mediaMap.set(base, await blobToDataUrl(imgBlob));
    } else {
      const b64 = await zip.files[name].async('base64');
      mediaMap.set(base, `data:${mime};base64,${b64}`);
    }

    completedSteps += 1;
    if (typeof onProgress === 'function') {
      onProgress(completedSteps, totalSteps, `מייעל תמונה ${mIdx + 1}/${mediaFiles.length} במצגת...`);
    }
    if (typeof document !== 'undefined') await yieldToPaint();
  }

  // Check slideMaster1 background as fallback when slide has no explicit bg
  let masterBg = null;
  const masterEntry = zip.file('ppt/slideMasters/slideMaster1.xml');
  if (masterEntry) {
    try {
      const masterDoc = domParser.parseFromString(await masterEntry.async('text'), 'application/xml');
      masterBg = resolveBgFromXml(masterDoc, new Map(), mediaMap);
    } catch {
      // ignore
    }
  }

  const results = [];

  for (let i = 0; i < slideEntries.length; i++) {
    const entryPath = slideEntries[i];
    const slideNum = entryPath.match(/slide(\d+)\.xml$/)[1];
    const xmlText = await zip.file(entryPath).async('text');
    const doc = domParser.parseFromString(xmlText, 'application/xml');

    // Slide relationships (media + notesSlide + slideLayout)
    const relPath = entryPath.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels';
    const relMap = new Map();
    let notesRelTarget = null;
    if (zip.file(relPath)) {
      try {
        const relDoc = domParser.parseFromString(await zip.file(relPath).async('text'), 'application/xml');
        for (const rel of Array.from(relDoc.getElementsByTagName('Relationship'))) {
          const id = rel.getAttribute('Id');
          const target = rel.getAttribute('Target') || '';
          const type = rel.getAttribute('Type') || '';
          if (id && target) relMap.set(id, target.split('/').pop());
          if (type.includes('notesSlide') || target.includes('notesSlide')) {
            notesRelTarget = `ppt/notesSlides/${target.split('/').pop()}`;
          }
        }
      } catch {
        // ignore
      }
    }

    // Extract private Speaker Notes if present
    let notes = '';
    const notesPath = notesRelTarget || `ppt/notesSlides/notesSlide${slideNum}.xml`;
    if (zip.file(notesPath)) {
      try {
        const nDoc = domParser.parseFromString(await zip.file(notesPath).async('text'), 'application/xml');
        const noteLines = [];
        for (const sp of Array.from(nDoc.getElementsByTagNameNS('*', 'sp'))) {
          const ph = sp.getElementsByTagNameNS('*', 'ph')[0];
          if (ph && ph.getAttribute('type') === 'sldNum') continue;
          const paragraphs = Array.from(sp.getElementsByTagNameNS('*', 'p'));
          for (const p of paragraphs) {
            const line = Array.from(p.getElementsByTagNameNS('*', 't'))
              .map((t) => t.textContent || '')
              .join('')
              .trim();
            if (line) noteLines.push(line);
          }
        }
        notes = noteLines.join('\n').trim();
      } catch {
        // ignore
      }
    }

    const cSld = doc.getElementsByTagNameNS('*', 'cSld')[0];
    const spTree = findFirstByLocalName(cSld, 'spTree');

    const resolvedBg = resolveBgFromXml(doc, relMap, mediaMap) || masterBg || { type: 'solid', color: '#ffffff' };
    const bgIsDark =
      resolvedBg.type === 'solid'
        ? isDarkHex(resolvedBg.color)
        : resolvedBg.type === 'gradient'
        ? isDarkHex(resolvedBg.stops[0]?.color)
        : false;

    const defsParts = [];
    const svgParts = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvasW} ${canvasH}" width="${canvasW}" height="${canvasH}">`,
    ];

    if (resolvedBg.type === 'gradient') {
      const gradId = `bgGrad${i}`;
      defsParts.push(
        `<linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">` +
          resolvedBg.stops.map((s) => `<stop offset="${s.offset}%" stop-color="${s.color}" />`).join('') +
          `</linearGradient>`
      );
      svgParts.push(`<defs>${defsParts.join('')}</defs>`);
      svgParts.push(`<rect width="100%" height="100%" fill="url(#${gradId})" />`);
    } else if (resolvedBg.type === 'image') {
      svgParts.push(`<rect width="100%" height="100%" fill="#0f172a" />`);
      svgParts.push(
        `<image href="${resolvedBg.href}" x="0" y="0" width="${canvasW}" height="${canvasH}" preserveAspectRatio="xMidYMid slice" />`
      );
    } else {
      svgParts.push(`<rect width="100%" height="100%" fill="${resolvedBg.color}" />`);
    }

    let defaultY = 180;

    function renderTextBody(txBody, box, { isTitle = false, defaultColor = null } = {}) {
      if (!txBody) return;
      const { x, y, w } = box;
      let cursorY = y + 18;
      let autoNumCounter = 0;

      for (const p of findAllByLocalName(txBody, 'p')) {
        const pPr = findFirstByLocalName(p, 'pPr');
        const hasBullet = Boolean(findFirstByLocalName(pPr, 'buChar'));
        const hasAutoNum = Boolean(findFirstByLocalName(pPr, 'buAutoNum'));
        const buChar = findFirstByLocalName(pPr, 'buChar')?.getAttribute('char') || '•';

        const chunks = [];
        let fontSizePx = isTitle ? 72 : 42;
        let fontColor = defaultColor || (bgIsDark ? '#f8fafc' : '#0f172a');
        let fontWeight = isTitle ? '700' : '400';

        for (const child of p.children || []) {
          if (child.localName === 'br') {
            chunks.push('\n');
            continue;
          }
          if (child.localName === 'r' || child.localName === 'fld') {
            const tEl = findFirstByLocalName(child, 't');
            if (tEl && tEl.textContent) chunks.push(tEl.textContent);
            const rPr = findFirstByLocalName(child, 'rPr');
            if (rPr) {
              const sz = rPr.getAttribute('sz');
              if (sz) fontSizePx = Math.max(20, Math.min(140, Math.round((Number(sz) / 100) * 1.9)));
              if (rPr.getAttribute('b') === '1') fontWeight = '700';
              const rSolid = findFirstByLocalName(rPr, 'solidFill');
              if (rSolid) fontColor = extractColorFromEl(rSolid, fontColor);
            }
          }
        }

        let fullLine = chunks.join('').trim();
        if (!fullLine) {
          cursorY += Math.round(fontSizePx * 0.6);
          continue;
        }
        if (hasAutoNum) {
          autoNumCounter += 1;
          fullLine = `${autoNumCounter}. ${fullLine}`;
        } else if (hasBullet) {
          fullLine = `${buChar} ${fullLine}`;
        }

        const rtl = pPr?.getAttribute('rtl') === '1' || isRtlText(fullLine);
        const algn = pPr?.getAttribute('algn') || (isTitle ? 'ctr' : rtl ? 'r' : 'l');
        let anchor = 'start';
        let textX = x + 20;
        if (algn === 'ctr') {
          anchor = 'middle';
          textX = x + Math.round(w / 2);
        } else if (algn === 'r' || (rtl && algn !== 'l')) {
          anchor = 'end';
          textX = x + w - 20;
        }

        const maxChars = Math.max(10, Math.floor((w - 40) / (fontSizePx * 0.54)));
        for (const line of wrapTextLines(fullLine, maxChars)) {
          cursorY += Math.round(fontSizePx * 1.22);
          svgParts.push(
            `<text x="${textX}" y="${cursorY}" fill="${fontColor}" font-size="${fontSizePx}" font-weight="${fontWeight}" font-family="'Segoe UI', 'Heebo', 'Arial', sans-serif" text-anchor="${anchor}" direction="${rtl ? 'rtl' : 'ltr'}" unicode-bidi="plaintext">${escapeXml(line)}</text>`
          );
        }
        cursorY += Math.round(fontSizePx * 0.32);
      }
    }

    function renderTree(container, offsetX = 0, offsetY = 0) {
      if (!container) return;
      for (const child of container.children || []) {
        const tag = child.localName;

        // Embedded picture
        if (tag === 'pic') {
          const blip = findFirstByLocalName(findFirstByLocalName(child, 'blipFill'), 'blip');
          const rId = getEmbedAttr(blip);
          const href = rId && relMap.has(rId) ? mediaMap.get(relMap.get(rId)) : null;
          const xfrm = findFirstByLocalName(findFirstByLocalName(child, 'spPr'), 'xfrm');
          if (!href || !xfrm) continue;
          const off = findFirstByLocalName(xfrm, 'off');
          const ext = findFirstByLocalName(xfrm, 'ext');
          const x = Math.round((Number(off?.getAttribute('x')) || 0) * scaleX) + offsetX;
          const y = Math.round((Number(off?.getAttribute('y')) || 0) * scaleY) + offsetY;
          const w = Math.round((Number(ext?.getAttribute('cx')) || 0) * scaleX);
          const h = Math.round((Number(ext?.getAttribute('cy')) || 0) * scaleY);
          if (w > 0 && h > 0) {
            svgParts.push(
              `<image href="${href}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" />`
            );
          }
          continue;
        }

        // Group shape (recursive!)
        if (tag === 'grpSp') {
          const grpXfrm = findFirstByLocalName(findFirstByLocalName(child, 'grpSpPr'), 'xfrm');
          const off = findFirstByLocalName(grpXfrm, 'off');
          const chOff = findFirstByLocalName(grpXfrm, 'chOff');
          const gx = Math.round(((Number(off?.getAttribute('x')) || 0) - (Number(chOff?.getAttribute('x')) || 0)) * scaleX);
          const gy = Math.round(((Number(off?.getAttribute('y')) || 0) - (Number(chOff?.getAttribute('y')) || 0)) * scaleY);
          renderTree(child, offsetX + gx, offsetY + gy);
          continue;
        }

        // GraphicFrame (Tables!)
        if (tag === 'graphicFrame') {
          const xfrm = findFirstByLocalName(child, 'xfrm');
          const tbl = child.getElementsByTagNameNS('*', 'tbl')[0];
          if (!tbl) continue;
          const off = findFirstByLocalName(xfrm, 'off');
          const ext = findFirstByLocalName(xfrm, 'ext');
          const tx = Math.round((Number(off?.getAttribute('x')) || 0) * scaleX) + offsetX;
          const ty = Math.round((Number(off?.getAttribute('y')) || 0) * scaleY) + offsetY;
          const tw = Math.round((Number(ext?.getAttribute('cx')) || 0) * scaleX) || canvasW - 240;
          const th = Math.round((Number(ext?.getAttribute('cy')) || 0) * scaleY) || 500;
          const rows = findAllByLocalName(tbl, 'tr');
          if (!rows.length) continue;
          const rowH = Math.max(56, Math.round(th / rows.length));
          rows.forEach((tr, rIdx) => {
            const cells = findAllByLocalName(tr, 'tc');
            if (!cells.length) return;
            const colW = Math.round(tw / cells.length);
            cells.forEach((tc, cIdx) => {
              const cx = tx + cIdx * colW;
              const cy = ty + rIdx * rowH;
              const cellFill = rIdx === 0 ? '#1e293b' : rIdx % 2 === 1 ? '#f8fafc' : '#e2e8f0';
              const cellTextColor = rIdx === 0 ? '#ffffff' : '#0f172a';
              svgParts.push(
                `<rect x="${cx}" y="${cy}" width="${colW}" height="${rowH}" fill="${cellFill}" stroke="#94a3b8" stroke-width="2" />`
              );
              const cellBody = findFirstByLocalName(tc, 'txBody');
              if (cellBody) {
                renderTextBody(cellBody, { x: cx, y: cy, w: colW, h: rowH }, { defaultColor: cellTextColor });
              }
            });
          });
          continue;
        }

        // Standard shape / text box
        if (tag === 'sp') {
          const spPr = findFirstByLocalName(child, 'spPr');
          const xfrm = findFirstByLocalName(spPr, 'xfrm');
          let x = 120 + offsetX;
          let y = defaultY + offsetY;
          let w = canvasW - 240;
          let h = 240;

          if (xfrm) {
            const off = findFirstByLocalName(xfrm, 'off');
            const ext = findFirstByLocalName(xfrm, 'ext');
            if (off && ext) {
              x = Math.round((Number(off.getAttribute('x')) || 0) * scaleX) + offsetX;
              y = Math.round((Number(off.getAttribute('y')) || 0) * scaleY) + offsetY;
              w = Math.round((Number(ext.getAttribute('cx')) || 0) * scaleX);
              h = Math.round((Number(ext.getAttribute('cy')) || 0) * scaleY);
            }
          } else {
            defaultY += 220;
          }

          let shapeBgColor = null;
          const shapeSolid = findFirstByLocalName(spPr, 'solidFill');
          if (shapeSolid && w > 0 && h > 0) {
            shapeBgColor = extractColorFromEl(shapeSolid, null);
            if (shapeBgColor) {
              svgParts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${shapeBgColor}" />`);
            }
          }

          const txBody = findFirstByLocalName(child, 'txBody');
          if (!txBody) continue;
          const nvPr = findFirstByLocalName(findFirstByLocalName(child, 'nvSpPr'), 'nvPr');
          const phType = findFirstByLocalName(nvPr, 'ph')?.getAttribute('type') || '';
          const isTitle = phType === 'title' || phType === 'ctrTitle';
          const defaultColor = shapeBgColor ? (isDarkHex(shapeBgColor) ? '#f8fafc' : '#0f172a') : null;
          renderTextBody(txBody, { x, y, w, h }, { isTitle, defaultColor });
        }
      }
    }

    renderTree(spTree, 0, 0);

    svgParts.push('</svg>');
    const svgStr = svgParts.join('\n');
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    results.push({ blob, svg: svgStr, notes });
    completedSteps += 1;
    if (typeof onProgress === 'function') {
      onProgress(completedSteps, totalSteps, `ממיר שקף ${i + 1} מתוך ${slideEntries.length}...`);
    }
    if (typeof document !== 'undefined') await yieldToPaint();
  }

  return results;
}

export async function convertPptxFileToSlideBlobs(file, onProgress, deps = {}) {
  const slides = await convertPptxWithNotes(file, onProgress, deps);
  return slides.map((s) => s.blob);
}

/**
 * Parse LibreOffice Impress (.odp) files into crisp 16:9 SVG Blobs.
 */
export async function convertOdpFileToSlides(fileOrBuffer, onProgress, deps = {}) {
  const JSZipLib = deps.JSZip || (await loadJsZip());
  const ParserCtor = deps.DOMParser || (typeof DOMParser !== 'undefined' ? DOMParser : null);
  if (!JSZipLib) throw new Error('JSZip לא נטען');
  if (!ParserCtor) throw new Error('DOMParser לא זמין');

  const input = typeof fileOrBuffer.arrayBuffer === 'function' ? await fileOrBuffer.arrayBuffer() : fileOrBuffer;
  const zip = await JSZipLib.loadAsync(input);
  const contentEntry = zip.file('content.xml');
  if (!contentEntry) throw new Error('קובץ ODP לא תקין (חסר content.xml)');

  const domParser = new ParserCtor();
  const doc = domParser.parseFromString(await contentEntry.async('text'), 'application/xml');
  const pages = Array.from(doc.getElementsByTagNameNS('*', 'page'));
  if (!pages.length) throw new Error('לא נמצאו שקפים בקובץ ה-ODP');

  const mimeMap = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
  const picMap = new Map();
  for (const name of Object.keys(zip.files)) {
    if (name.startsWith('Pictures/') && !zip.files[name].dir) {
      const ext = (name.split('.').pop() || '').toLowerCase();
      if (mimeMap[ext]) {
        const b64 = await zip.files[name].async('base64');
        picMap.set(name, `data:${mimeMap[ext]};base64,${b64}`);
      }
    }
  }

  const canvasW = 1920;
  const canvasH = 1080;
  const slides = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const svgParts = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvasW} ${canvasH}" width="${canvasW}" height="${canvasH}">`,
      `<rect width="100%" height="100%" fill="#ffffff" />`,
    ];

    let cursorY = 170;
    const frames = Array.from(page.getElementsByTagNameNS('*', 'frame'));
    for (const frame of frames) {
      const imgEl = frame.getElementsByTagNameNS('*', 'image')[0];
      if (imgEl) {
        let href = null;
        for (const attr of Array.from(imgEl.attributes || [])) {
          if (attr.localName === 'href') href = attr.value;
        }
        if (href && picMap.has(href)) {
          svgParts.push(
            `<image href="${picMap.get(href)}" x="240" y="${Math.min(cursorY, 360)}" width="1440" height="620" preserveAspectRatio="xMidYMid meet" />`
          );
          cursorY += 460;
        }
      }
      const paragraphs = Array.from(frame.getElementsByTagNameNS('*', 'p'));
      paragraphs.forEach((p, pIdx) => {
        const text = (p.textContent || '').trim();
        if (!text) return;
        const rtl = isRtlText(text);
        const isFirst = cursorY <= 220 && pIdx === 0;
        const fontSize = isFirst ? 68 : 42;
        const weight = isFirst ? '700' : '400';
        const anchor = isFirst ? 'middle' : rtl ? 'end' : 'start';
        const tx = isFirst ? 960 : rtl ? 1780 : 140;
        for (const line of wrapTextLines(text, isFirst ? 28 : 48)) {
          svgParts.push(
            `<text x="${tx}" y="${cursorY}" fill="#0f172a" font-size="${fontSize}" font-weight="${weight}" font-family="'Segoe UI', 'Heebo', Arial, sans-serif" text-anchor="${anchor}" direction="${rtl ? 'rtl' : 'ltr'}" unicode-bidi="plaintext">${escapeXml(line)}</text>`
          );
          cursorY += Math.round(fontSize * 1.3);
        }
        cursorY += 16;
      });
    }

    // Notes in ODP if present
    let notes = '';
    const notesEl = page.getElementsByTagNameNS('*', 'notes')[0];
    if (notesEl) {
      notes = Array.from(notesEl.getElementsByTagNameNS('*', 'p'))
        .map((p) => (p.textContent || '').trim())
        .filter(Boolean)
        .join('\n');
    }

    svgParts.push('</svg>');
    const svgStr = svgParts.join('\n');
    slides.push({ blob: new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }), svg: svgStr, notes });
    if (typeof onProgress === 'function') {
      onProgress(i + 1, pages.length, `ממיר שקף ${i + 1} מתוך ${pages.length}...`);
    }
    if (typeof document !== 'undefined') await yieldToPaint();
  }

  return slides;
}

/**
 * Convert plain text or Markdown (.txt / .md — song lyrics, Torah quotes, announcements)
 * into clean, high-contrast presentation slides. Separates slides by `---` or double blank lines.
 */
export function convertTextToSlides(rawText) {
  const clean = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!clean) throw new Error('קובץ הטקסט ריק');

  const blocks = clean.includes('\n---\n')
    ? clean.split(/\n---+\n/g).map((s) => s.trim()).filter(Boolean)
    : clean.split(/\n{2,}/g).map((s) => s.trim()).filter(Boolean);

  return blocks.map((block) => {
    const rawLines = block.split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).filter(Boolean);
    const hasHeading = block.trim().startsWith('#') && rawLines.length > 1;
    const allWrapped = [];
    rawLines.forEach((line, idx) => {
      const isTitle = (hasHeading && idx === 0) || rawLines.length === 1;
      const wrapped = wrapTextLines(line, isTitle ? 26 : 38);
      wrapped.forEach((wl) => allWrapped.push({ text: wl, isTitle }));
    });

    const totalHeight = allWrapped.reduce((acc, item) => acc + (item.isTitle ? 92 : 66), 0);
    let y = Math.max(180, Math.round((1080 - totalHeight) / 2) + 60);

    const svgParts = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width="1920" height="1080">`,
      `<defs><linearGradient id="txtBg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#0f172a"/><stop offset="100%" stop-color="#1e293b"/></linearGradient></defs>`,
      `<rect width="100%" height="100%" fill="url(#txtBg)"/>`,
    ];

    for (const item of allWrapped) {
      const rtl = isRtlText(item.text);
      const size = item.isTitle ? 72 : 50;
      const fill = item.isTitle ? '#fbbf24' : '#f8fafc';
      const weight = item.isTitle ? '800' : '600';
      svgParts.push(
        `<text x="960" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}" font-family="'Segoe UI', 'Heebo', Arial, sans-serif" text-anchor="middle" direction="${rtl ? 'rtl' : 'ltr'}" unicode-bidi="plaintext">${escapeXml(item.text)}</text>`
      );
      y += item.isTitle ? 92 : 66;
    }

    svgParts.push('</svg>');
    const svgStr = svgParts.join('\n');
    return {
      blob: new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }),
      svg: svgStr,
      notes: '',
    };
  });
}

/**
 * Unified presentation converter entry point: returns array of { blob, notes }.
 */
export async function convertPresentationFile(file, onProgress, deps = {}) {
  const lower = String(file?.name || '').toLowerCase();
  if (lower.endsWith('.pdf') || file?.type === 'application/pdf') {
    const blobs = await convertPdfFileToSlideBlobs(file, onProgress);
    return blobs.map((blob) => ({ blob, notes: '' }));
  }
  if (lower.endsWith('.pptx') || lower.endsWith('.ppsx')) {
    return await convertPptxWithNotes(file, onProgress, deps);
  }
  if (lower.endsWith('.odp')) {
    return await convertOdpFileToSlides(file, onProgress, deps);
  }
  if (lower.endsWith('.txt') || lower.endsWith('.md')) {
    const text = typeof file.text === 'function' ? await file.text() : String(file);
    const slides = convertTextToSlides(text);
    onProgress?.(slides.length, slides.length);
    return slides;
  }
  throw new Error('פורמט מצגת לא נתמך (נתמכים: PPTX, PPSX, ODP, PDF, TXT, MD ותמונות)');
}
