import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LibraryVideo } from '@livememes/shared';
import { thumbArgs, thumbName } from '../src/main/thumb-plan.ts';
import { filterLibrary, normalize, PreviewQueue, titleFromName } from '../src/renderer/library-model.ts';

const video = (id: string, title: string, tags: string[] = []): LibraryVideo => ({
  id,
  title,
  tags,
  url: `https://memes.example/library/${id}`,
  contentType: 'video/mp4',
  bytes: 1000,
});

const videos = [
  video('chat', 'Chat surpris', ['chat', 'reaction']),
  video('foule', 'Foule en délire', ['sport', 'joie']),
  video('bruh', 'Bruh', ['reaction']),
];

describe('banque de memes', () => {
  it('normalise casse et accents', () => {
    assert.equal(normalize('  Réaction DÉLIRE '), 'reaction delire');
  });

  it('renvoie tout le catalogue sans recherche', () => {
    assert.equal(filterLibrary(videos, '   ').length, 3);
  });

  it('cherche dans le titre et les tags, sans accents', () => {
    assert.deepEqual(filterLibrary(videos, 'delire').map((entry) => entry.id), ['foule']);
    assert.deepEqual(filterLibrary(videos, 'réaction').map((entry) => entry.id), ['chat', 'bruh']);
  });

  it('exige tous les mots de la recherche', () => {
    assert.deepEqual(filterLibrary(videos, 'reaction chat').map((entry) => entry.id), ['chat']);
    assert.deepEqual(filterLibrary(videos, 'reaction sport'), []);
  });
});

describe('titre propose pour la banque', () => {
  it('part du nom de fichier, sans extension ni numero de copie', () => {
    assert.equal(titleFromName('chat_surpris-final (1).mp4'), 'chat surpris final');
    assert.equal(titleFromName('Foule.en.delire.mov'), 'Foule en delire');
  });
});

describe('file des apercus de la banque (#46)', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('ne depasse jamais la limite de chargements simultanes', async () => {
    let running = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    const queue = new PreviewQueue(3, async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise<void>((resolve) => releases.push(resolve));
      running--;
    });
    for (let i = 0; i < 10; i++) queue.want(`v${i}`);
    await tick();
    assert.equal(running, 3);
    while (releases.length > 0) {
      releases.shift()!();
      await tick();
      await tick();
    }
    assert.equal(peak, 3);
    assert.equal(queue.pending, 0);
  });

  it('charge d abord la carte devenue visible le plus recemment', async () => {
    const order: string[] = [];
    let release!: () => void;
    const queue = new PreviewQueue(1, async (id) => {
      order.push(id);
      if (id === 'a') await new Promise<void>((resolve) => (release = resolve));
    });
    queue.want('a');
    queue.want('b');
    queue.want('c');
    queue.want('b');
    await tick();
    release();
    for (let i = 0; i < 5; i++) await tick();
    assert.deepEqual(order, ['a', 'b', 'c']);
  });

  it('oublie une carte sortie de l ecran avant son tour', async () => {
    const order: string[] = [];
    let release!: () => void;
    const queue = new PreviewQueue(1, async (id) => {
      order.push(id);
      if (id === 'a') await new Promise<void>((resolve) => (release = resolve));
    });
    queue.want('a');
    queue.want('b');
    queue.want('c');
    queue.drop('b');
    await tick();
    queue.clear();
    queue.want('d');
    release();
    for (let i = 0; i < 5; i++) await tick();
    assert.deepEqual(order, ['a', 'd']);
  });

  it('continue apres un chargement en erreur', async () => {
    const order: string[] = [];
    const queue = new PreviewQueue(1, async (id) => {
      order.push(id);
      if (id === 'a') throw new Error('echec');
    });
    queue.want('a');
    queue.want('b');
    for (let i = 0; i < 6; i++) await tick();
    assert.deepEqual(order, ['a', 'b']);
  });
});

describe('miniatures de la banque (#46)', () => {
  it('nomme la miniature par id et poids', () => {
    assert.equal(thumbName({ id: 'chat-surpris', bytes: 1234 }), 'chat-surpris-1234.jpg');
  });

  it('extrait une seule image reduite, en HTTP uniquement', () => {
    const args = thumbArgs('https://memes.example/library/chat', '/tmp/x.jpg.tmp', 0.5);
    assert.deepEqual(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2), ['-ss', '0.5']);
    assert.ok(args.indexOf('-ss') < args.indexOf('-i'), '-ss avant -i : saut par requetes Range');
    assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'http,https,tcp,tls');
    assert.equal(args[args.indexOf('-frames:v') + 1], '1');
    assert.match(args[args.indexOf('-vf') + 1]!, /^scale=min\(360\\,iw\):-2$/);
    assert.equal(args.at(-1), '/tmp/x.jpg.tmp');
  });

  it('reprend au debut sans -ss', () => {
    assert.ok(!thumbArgs('https://memes.example/library/chat', '/tmp/x', 0).includes('-ss'));
  });
});
