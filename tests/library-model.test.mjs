import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeUnifiedKey,
  parseUnifiedKey,
  detectUploadCategory,
  buildUnifiedList,
  filterUnifiedList,
  reorderUnifiedKeys,
  prependToOrder,
  removeFromOrder,
} from '../docs/js/library-model.js';

test('makeUnifiedKey and parseUnifiedKey round-trip cleanly including colons in IDs', () => {
  const key = makeUnifiedKey('link', 'yt_abc:123');
  assert.equal(key, 'link:yt_abc:123');
  assert.deepEqual(parseUnifiedKey(key), { type: 'link', id: 'yt_abc:123' });
  assert.equal(parseUnifiedKey('invalid'), null);
});

test('detectUploadCategory classifies presentations, images, videos, audio, and multi-image decks', () => {
  assert.equal(detectUploadCategory([{ name: 'shiur.pptx', type: '' }]), 'decks');
  assert.equal(detectUploadCategory([{ name: 'show.PPSX', type: '' }]), 'decks');
  assert.equal(detectUploadCategory([{ name: 'impress.odp', type: '' }]), 'decks');
  assert.equal(detectUploadCategory([{ name: 'booklet.pdf', type: 'application/pdf' }]), 'decks');
  assert.equal(detectUploadCategory([{ name: 'lyrics.txt', type: 'text/plain' }]), 'decks');
  assert.equal(detectUploadCategory([{ name: 'notes.md', type: '' }]), 'decks');
  assert.equal(detectUploadCategory([{ name: 'photo.jpg', type: 'image/jpeg' }]), 'images');
  assert.equal(
    detectUploadCategory([
      { name: 'slide1.png', type: 'image/png' },
      { name: 'slide2.png', type: 'image/png' },
    ]),
    'decks'
  );
  assert.equal(detectUploadCategory([{ name: 'farbrengen.mp4', type: 'video/mp4' }]), 'videos');
  assert.equal(detectUploadCategory([{ name: 'niggun.mp3', type: 'audio/mpeg' }]), 'audios');
  assert.equal(detectUploadCategory([{ name: 'archive.zip', type: 'application/zip' }]), null);
  assert.equal(detectUploadCategory([]), null);
});

test('buildUnifiedList merges rundown items in saved order and excludes backgrounds & background audio', () => {
  const lib = {
    order: ['link:l1', 'image:img1', 'stale:missing'],
    decks: [{ id: 'd1', title: 'מצגת פתיחה', slides: [{ assetId: 'a' }], createdAt: 500 }],
    images: [{ id: 'img1', title: 'תמונה 1', assetId: 'i1', createdAt: 100 }],
    videos: [{ id: 'v1', title: 'וידאו חדש', assetId: 'v1b', createdAt: 900 }],
    audios: [{ id: 'a1', title: 'ניגון רקע', assetId: 'a1b', createdAt: 300 }],
    backgrounds: [{ id: 'bg1', title: 'רקע ראשי', assetId: 'bg1b', createdAt: 800 }],
  };
  const links = [
    { id: 'l1', title: 'קישור 1', url: 'https://youtu.be/aaa' },
    { id: 'l2', title: 'קישור 2', url: 'https://youtu.be/bbb' },
  ];

  const unified = buildUnifiedList(lib, links);
  // Unseen local rundown items newest-first -> saved order (without stale) -> unseen links
  // Backgrounds and background audio live in the sticky top dock ONLY, never in the main list.
  assert.deepEqual(
    unified.map((e) => e.uKey),
    ['video:v1', 'deck:d1', 'link:l1', 'image:img1', 'link:l2']
  );
});

test('filterUnifiedList searches Hebrew, Russian, URLs, groups, and type labels', () => {
  const entries = buildUnifiedList(
    {
      decks: [{ id: 'd1', title: 'התוועדות י״ט כסלו', slides: [] }],
      videos: [{ id: 'v1', title: 'clip_intro', assetId: 'v1b' }],
      images: [],
      audios: [],
      backgrounds: [],
      order: [],
    },
    [{ id: 'l1', title: 'Новый год хасидизма', group: '19 Кислева', url: 'https://ru.chabad.org/a' }]
  );

  assert.equal(filterUnifiedList(entries, '').length, 3);
  assert.equal(filterUnifiedList(entries, 'כסלו').length, 1);
  assert.equal(filterUnifiedList(entries, 'хасидизма').length, 1);
  assert.equal(filterUnifiedList(entries, 'chabad.org').length, 1);
  assert.equal(filterUnifiedList(entries, 'מצגת').length, 1);
  assert.equal(filterUnifiedList(entries, 'וידאו').length, 1);
  assert.equal(filterUnifiedList(entries, 'לא קיים').length, 0);
});

test('reorderUnifiedKeys, prependToOrder, and removeFromOrder maintain clean unique order', () => {
  const entries = [{ uKey: 'a:1' }, { uKey: 'b:2' }, { uKey: 'c:3' }];
  assert.deepEqual(reorderUnifiedKeys(entries, 2, 0), ['c:3', 'a:1', 'b:2']);
  assert.deepEqual(reorderUnifiedKeys(entries, 0, 2), ['b:2', 'c:3', 'a:1']);
  assert.deepEqual(reorderUnifiedKeys(entries, -1, 1), ['a:1', 'b:2', 'c:3']);
  assert.deepEqual(reorderUnifiedKeys(entries, 1, 99), ['a:1', 'b:2', 'c:3']);

  assert.deepEqual(prependToOrder(['a:1', 'b:2'], 'b:2'), ['b:2', 'a:1']);
  assert.deepEqual(prependToOrder(['a:1'], ['x:9', 'y:8']), ['x:9', 'y:8', 'a:1']);
  assert.deepEqual(removeFromOrder(['a:1', 'b:2', 'c:3'], 'b:2'), ['a:1', 'c:3']);
});
