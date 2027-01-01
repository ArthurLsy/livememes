import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { MediaError, download, nameFromUrl, prepare, sniff } from '../src/media.js';

const bytes = (...parts) =>
  new Uint8Array(Buffer.concat([...parts.map((part) => Buffer.from(part)), Buffer.alloc(32)]));

test('reconnait les formats de l editeur a leurs octets', () => {
  assert.equal(sniff(bytes([0x89], 'PNG')), 'image/png');
  assert.equal(sniff(bytes([0xff, 0xd8, 0xff])), 'image/jpeg');
  assert.equal(sniff(bytes('GIF89a')), 'image/gif');
  assert.equal(sniff(bytes('RIFF....WEBP')), 'image/webp');
  assert.equal(sniff(bytes('....ftypisom')), 'video/mp4');
  assert.equal(sniff(bytes('....ftypqt  ')), 'video/quicktime');
  assert.equal(sniff(bytes([0x1a, 0x45, 0xdf, 0xa3])), 'video/webm');
});

test('ne prend pas une image avif, une page ou un fichier vide pour un media', () => {
  assert.equal(sniff(bytes('....ftypavif')), null);
  assert.equal(sniff(bytes('<!doctype html>')), null);
  assert.equal(sniff(bytes('RIFF....WAVE')), null);
  assert.equal(sniff(new Uint8Array()), null);
});

test('tire un nom lisible de l adresse', () => {
  assert.equal(nameFromUrl('https://a.test/img/chat%20noir.jpg?w=2'), 'chat noir');
  assert.equal(nameFromUrl('https://a.test/img/v1.2.final.png'), 'v1.2.final');
  assert.equal(nameFromUrl('https://a.test/'), 'Media du web');
  assert.equal(nameFromUrl('https://a.test/%E0%A4%A.png'), 'Media du web');
  assert.equal(nameFromUrl('data:image/png;base64,AAAA'), 'Media du web');
  assert.equal(nameFromUrl(`https://a.test/${'x'.repeat(300)}.png`).length, 80);
});

test('garde le type reel, pas celui annonce', async () => {
  const file = await prepare(new Blob([bytes('RIFF....WEBP')], { type: 'image/jpeg' }));
  assert.equal(file.type, 'image/webp');
});

let server;
let base;

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/ok') res.end('contenu');
    else if (req.url === '/refus') res.writeHead(403).end();
    else if (req.url === '/annonce') res.writeHead(200, { 'content-length': 5000 }).write('x');
    else if (req.url === '/sans-fin') {
      const timer = setInterval(() => res.write('x'.repeat(400)), 5);
      res.on('close', () => clearInterval(timer));
    } else if (req.url === '/muet') res.write('x');
  }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

test('telecharge un fichier', async () => {
  assert.equal(await (await download(`${base}/ok`)).text(), 'contenu');
});

test('coupe un fichier trop lourd, annonce ou non', async () => {
  for (const route of ['/annonce', '/sans-fin']) {
    await assert.rejects(download(base + route, { max: 1000 }), (error) => {
      assert.ok(error instanceof MediaError && error.final, route);
      return /trop lourd/.test(error.message);
    });
  }
});

test('un refus du site laisse essayer depuis la page, un silence non', async () => {
  for (const [route, final] of [
    ['/refus', false],
    ['/muet', true],
  ]) {
    await assert.rejects(download(base + route, { stallMs: 100 }), (error) => {
      assert.ok(error instanceof MediaError);
      assert.equal(error.final, final, route);
      return true;
    });
  }
});
