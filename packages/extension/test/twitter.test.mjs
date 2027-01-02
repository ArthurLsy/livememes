import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  findVideoFiles,
  gifAddress,
  isTwitter,
  largestFirst,
  photoAddresses,
} from '../src/twitter.js';

const file = (id, size) =>
  `https://video.twimg.com/amplify_video/${id}/vid/avc1/${size}/abc-D_1.mp4?tag=14`;
const thumb = (id) => `https://pbs.twimg.com/amplify_video_thumb/${id}/img/xyz?format=webp&name=medium`;

test('reconnait Twitter et ses tweets integres, pas un nom qui lui ressemble', () => {
  for (const url of ['https://x.com/a/status/1', 'https://mobile.twitter.com/a', 'https://platform.twitter.com/embed/Tweet.html']) {
    assert.ok(isTwitter(url), url);
  }
  for (const url of ['https://netflix.com/', 'https://x.com.test/', 'https://a.test/?x.com', undefined]) {
    assert.ok(!isTwitter(url), url);
  }
});

test('demande la photo en taille d origine, puis celle affichee', () => {
  const shown = 'https://pbs.twimg.com/media/GAw98?format=jpg&name=small';
  assert.deepEqual(photoAddresses(shown), ['https://pbs.twimg.com/media/GAw98?format=jpg&name=orig', shown]);
  assert.equal(
    photoAddresses('https://pbs.twimg.com/media/GAw98.jpg:small')[0],
    'https://pbs.twimg.com/media/GAw98.jpg?name=orig',
  );
  assert.equal(
    photoAddresses('https://pbs.twimg.com/profile_images/1/a_b_normal.jpg')[0],
    'https://pbs.twimg.com/profile_images/1/a_b_400x400.jpg',
  );
  assert.deepEqual(photoAddresses('https://a.test/media/x.jpg'), ['https://a.test/media/x.jpg']);
});

test('trouve le fichier d un GIF, meme a l arret', () => {
  const gif = 'https://video.twimg.com/tweet_video/Gyvn-5_K.mp4';
  assert.equal(gifAddress(gif), gif);
  assert.equal(gifAddress('https://pbs.twimg.com/tweet_video_thumb/Gyvn-5_K?format=webp'), gif);
  assert.equal(gifAddress('blob:https://x.com/1'), null);
  assert.equal(gifAddress(thumb(1)), null);
});

test('essaie la plus grande video d abord', () => {
  const [small, large, medium] = ['480x270', '1920x1080', '1280x720'].map((size) => file(1, size));
  assert.deepEqual(largestFirst([small, large, medium]), [large, medium, small]);
});

/** Page reduite a un element, dont les donnees React remontent de `levels[0]` au tweet. */
function page(element, levels) {
  globalThis.Node = class {};
  const fiber = levels.reduceRight((parent, level) => ({ ...level, return: parent }), null);
  const shown = { ...element, parentElement: { __reactFiber$abc: fiber, parentElement: null } };
  globalThis.document = { querySelectorAll: () => [shown] };
}

afterEach(() => {
  delete globalThis.document;
  delete globalThis.Node;
});

test('garde les fichiers de la video cliquee, pas ceux des tweets voisins', () => {
  page({ currentSrc: 'blob:https://x.com/1', poster: thumb(1) }, [
    { memoizedProps: { src: 'https://video.twimg.com/amplify_video/1/pl/a.m3u8' } },
    { memoizedProps: { tweets: [{ v: file(2, '640x360') }, { v: [file(1, '640x360')] }] } },
    { memoizedProps: { progressiveSrc: file(1, '1280x720') } },
  ]);
  assert.deepEqual(findVideoFiles('blob:https://x.com/1').sort(), [file(1, '1280x720'), file(1, '640x360')]);
});

test('trouve les autres tailles, rangees loin dans les donnees', () => {
  const nest = (value, depth) => (depth ? { in: nest(value, depth - 1) } : value);
  const sizes = [file(1, '1280x720'), file(1, '640x360')];
  for (const poster of [thumb(1), 'https://pbs.twimg.com/media/Ha.jpg']) {
    page({ currentSrc: 'blob:https://x.com/1', poster }, [
      { memoizedProps: { progressiveSrc: file(1, '1920x1080'), ...nest({ variants: sizes, autre: file(2, '640x360') }, 10) } },
    ]);
    assert.deepEqual(findVideoFiles('blob:https://x.com/1'), [file(1, '1920x1080'), ...sizes]);
  }
  // Meme donnee croisee trop loin en bas, puis de plus pres en remontant.
  const shared = nest(sizes, 3);
  page({ currentSrc: 'blob:https://x.com/1', poster: 'https://pbs.twimg.com/media/Ha.jpg' }, [
    { memoizedProps: nest(shared, 7) },
    { memoizedProps: { progressiveSrc: file(1, '1920x1080'), shared } },
  ]);
  assert.deepEqual(findVideoFiles('blob:https://x.com/1').length, 3);
});

test('part du fichier le plus proche quand l image d attente est au choix de l auteur', () => {
  page({ currentSrc: 'blob:https://x.com/1', poster: 'https://pbs.twimg.com/media/Ha.jpg' }, [
    { memoizedProps: { progressiveSrc: file(7, '640x360') } },
    { memoizedProps: { tweets: [file(2, '640x360'), file(7, '320x180')] } },
  ]);
  assert.deepEqual(findVideoFiles('blob:https://x.com/1'), [file(7, '640x360'), file(7, '320x180')]);
});

test('ne prend pas la video d un autre tweet a la place d un direct', () => {
  page({ currentSrc: 'blob:https://x.com/1', poster: 'https://pbs.twimg.com/media/Ha.jpg' }, [
    { memoizedProps: { src: 'https://direct.test/a.m3u8' } },
    { type: 'article', memoizedProps: {} },
    { memoizedProps: { tweets: [file(2, '640x360')] } },
  ]);
  assert.deepEqual(findVideoFiles('blob:https://x.com/1'), []);
});

test('ignore les morceaux de streaming, et une donnee qui boucle sur elle-meme', () => {
  const loop = { part: 'https://video.twimg.com/amplify_video/1/vid/avc1/0/0/640x360/a.mp4' };
  loop.self = loop;
  page({ currentSrc: 'blob:https://x.com/1', poster: thumb(1) }, [{ memoizedProps: loop }]);
  assert.deepEqual(findVideoFiles('blob:https://x.com/1'), []);
  assert.deepEqual(findVideoFiles('blob:https://x.com/absente'), []);
});
