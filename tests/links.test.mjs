import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LINKS,
  normalizeUrl,
  hostOf,
  classifyUrl,
  youtubeEmbedUrl,
  isFrameBlockedHost,
  applyLinksOp,
} from '../docs/js/links.js';

test('normalizeUrl validates and normalizes URLs safely', () => {
  assert.equal(normalizeUrl('youtube.com/watch?v=abc123'), 'https://youtube.com/watch?v=abc123');
  assert.equal(normalizeUrl('  https://example.org/a  '), 'https://example.org/a');
  assert.equal(normalizeUrl('http://localhost:3000/test'), 'http://localhost:3000/test');
  assert.equal(normalizeUrl(''), null);
  assert.equal(normalizeUrl('   '), null);
  assert.equal(normalizeUrl('javascript:alert(1)'), null);
  assert.equal(normalizeUrl('ftp://files.example.com/a'), null);
  assert.equal(normalizeUrl('not a valid url !!!'), null);
});

test('hostOf extracts hostname without www', () => {
  assert.equal(hostOf('https://www.youtube.com/watch?v=123'), 'youtube.com');
  assert.equal(hostOf('https://ru.chabad.org/library/1'), 'ru.chabad.org');
  assert.equal(hostOf('invalid'), '');
});

test('classifyUrl handles YouTube variants, start timestamps, Google Slides, direct video, and pages', () => {
  assert.deepEqual(classifyUrl('https://www.youtube.com/watch?v=akFkBs0EtjY&t=1m30s'), {
    kind: 'youtube',
    videoId: 'akFkBs0EtjY',
    start: 90,
  });
  assert.deepEqual(classifyUrl('https://youtu.be/U79w9oawHNU?t=529'), {
    kind: 'youtube',
    videoId: 'U79w9oawHNU',
    start: 529,
  });
  assert.deepEqual(classifyUrl('https://m.youtube.com/shorts/abcdef12345'), {
    kind: 'youtube',
    videoId: 'abcdef12345',
    start: 0,
  });
  assert.deepEqual(classifyUrl('https://www.youtube.com/live/liveId9876?start=45'), {
    kind: 'youtube',
    videoId: 'liveId9876',
    start: 45,
  });
  assert.deepEqual(classifyUrl('https://www.youtube.com/playlist?list=PL12345'), {
    kind: 'youtube',
    listId: 'PL12345',
    start: 0,
  });
  assert.deepEqual(classifyUrl('https://cdn.example.com/clip.MP4'), { kind: 'video' });
  assert.deepEqual(classifyUrl('https://cdn.example.com/clip.webm'), { kind: 'video' });
  assert.deepEqual(classifyUrl('https://ru.chabad.org/library/article'), { kind: 'page' });

  const slides = classifyUrl('https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrSt/edit#slide=id.p');
  assert.equal(slides.kind, 'slides');
  assert.ok(slides.embedUrl.includes('/presentation/d/1AbCdEfGhIjKlMnOpQrSt/embed'));
});

test('youtubeEmbedUrl builds clean embed URL with optional mute and start', () => {
  const url = youtubeEmbedUrl({ videoId: 'abc123', start: 65 }, { muted: true });
  assert.ok(url.startsWith('https://www.youtube.com/embed/abc123?'));
  assert.ok(url.includes('mute=1'));
  assert.ok(url.includes('start=65'));
  assert.ok(url.includes('enablejsapi=1'));

  const listUrl = youtubeEmbedUrl({ listId: 'PL99', start: 0 }, { muted: false });
  assert.ok(listUrl.includes('/embed/videoseries?'));
  assert.ok(listUrl.includes('list=PL99'));
  assert.ok(!listUrl.includes('mute=1'));
});

test('isFrameBlockedHost detects blocked domains and subdomains', () => {
  assert.equal(isFrameBlockedHost('https://ru.chabad.org/library/1'), true);
  assert.equal(isFrameBlockedHost('https://chabad.org'), true);
  assert.equal(isFrameBlockedHost('https://chabadpedia.co.il/wiki/test'), true);
  assert.equal(isFrameBlockedHost('https://www.youtube.com/watch?v=abc'), false);
});

test('applyLinksOp supports add, update, remove, move, reorder, reset, and rejects bad ops', () => {
  const store = { v: 2, links: DEFAULT_LINKS.slice(0, 3).map((x) => ({ ...x })), removed: [] };

  // Add valid link
  assert.equal(applyLinksOp(store, { op: 'add', item: { url: 'example.com/1', title: 'בדיקה' } }), true);
  assert.equal(store.links.length, 4);
  const addedId = store.links[3].id;
  assert.equal(store.links[3].url, 'https://example.com/1');

  // Add invalid link rejected
  assert.equal(applyLinksOp(store, { op: 'add', item: { url: 'javascript:evil()' } }), false);
  assert.equal(store.links.length, 4);

  // Update
  assert.equal(applyLinksOp(store, { op: 'update', id: addedId, fields: { title: 'כותרת חדשה', mode: 'window' } }), true);
  assert.equal(store.links[3].title, 'כותרת חדשה');
  assert.equal(store.links[3].mode, 'window');

  // Move up and out-of-bounds
  assert.equal(applyLinksOp(store, { op: 'move', id: store.links[0].id, delta: -1 }), false);
  assert.equal(applyLinksOp(store, { op: 'move', id: addedId, delta: -1 }), true);
  assert.equal(store.links[2].id, addedId);

  // Reorder
  const ids = store.links.map((l) => l.id).reverse();
  assert.equal(applyLinksOp(store, { op: 'reorder', ids }), true);
  assert.deepEqual(store.links.map((l) => l.id), ids);

  // Remove default link tracks removed ID
  const defaultId = DEFAULT_LINKS[0].id;
  assert.equal(applyLinksOp(store, { op: 'remove', id: defaultId }), true);
  assert.ok(store.removed.includes(defaultId));

  // Reset restores all defaults
  assert.equal(applyLinksOp(store, { op: 'reset' }), true);
  assert.equal(store.links.length, DEFAULT_LINKS.length);
  assert.deepEqual(store.removed, []);

  // Unknown op
  assert.equal(applyLinksOp(store, { op: 'bogus' }), false);
});
