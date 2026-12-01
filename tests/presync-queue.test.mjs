import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPresyncQueue } from '../docs/js/presync-queue.js';

test('buildPresyncQueue prioritizes local BGM first, then backgrounds, then rundown items in exact list order', () => {
  const lib = {
    activeAudioId: 'a2',
    activeBackgroundId: 'bg2',
    order: ['video:v1', 'deck:d1', 'image:img1'],
    audios: [
      { id: 'a1', kind: 'file', title: 'BGM 1', assetId: 'aud_1' },
      { id: 'a_yt', kind: 'youtube', title: 'YT BGM', url: 'https://youtu.be/dQw4w9WgXcQ' },
      { id: 'a2', kind: 'file', title: 'Active BGM', assetId: 'aud_2' },
    ],
    backgrounds: [
      { id: 'bg1', title: 'BG 1', assetId: 'bg_1' },
      { id: 'bg2', title: 'Active BG', assetId: 'bg_2' },
    ],
    videos: [{ id: 'v1', title: 'Opening Video', assetId: 'vid_1', createdAt: 10 }],
    decks: [
      {
        id: 'd1',
        title: 'Deck 1',
        createdAt: 20,
        slides: [{ assetId: 'deck_s0' }, { assetId: 'deck_s1' }],
      },
    ],
    images: [{ id: 'img1', title: 'Photo 1', assetId: 'img_1', createdAt: 30 }],
  };

  const queue = buildPresyncQueue(lib, [{ id: 'l1', title: 'YT', url: 'https://youtu.be/abc' }], new Set());
  assert.deepEqual(
    queue.map((t) => t.assetId),
    ['aud_2', 'aud_1', 'bg_2', 'bg_1', 'vid_1', 'deck_s0', 'deck_s1', 'img_1']
  );
});

test('buildPresyncQueue skips assets already cached on Stage', () => {
  const lib = {
    activeAudioId: 'a1',
    activeBackgroundId: 'bg1',
    order: ['image:img1', 'video:v1'],
    audios: [{ id: 'a1', kind: 'file', title: 'BGM', assetId: 'aud_1' }],
    backgrounds: [{ id: 'bg1', title: 'BG', assetId: 'bg_1' }],
    images: [{ id: 'img1', title: 'Photo', assetId: 'img_1' }],
    videos: [{ id: 'v1', title: 'Clip', assetId: 'vid_1' }],
    decks: [],
  };

  const cached = new Set(['aud_1', 'img_1']);
  const queue = buildPresyncQueue(lib, [], cached);
  assert.deepEqual(
    queue.map((t) => t.assetId),
    ['bg_1', 'vid_1']
  );
});
