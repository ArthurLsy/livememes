import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { APP_CLOSED, APP_URL, appState, openInEditor } from '../src/app.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const answer = (status, body) => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(body, { status });
  };
  return calls;
};

test('envoie les octets a l app, avec le nom et l en-tete attendus', async () => {
  const calls = answer(200, '{"ok":true}');
  const file = new Blob(['x']);
  await openInEditor(file, 'chat & chien');
  assert.equal(calls[0].url, `${APP_URL}/extension/ouvrir?nom=chat%20%26%20chien`);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers['X-LiveMemes-Extension'], '1');
  assert.equal(calls[0].options.body, file);
});

test('reprend la phrase de l app quand elle refuse', async () => {
  answer(409, '{"ok":false,"error":"Un export est en cours."}');
  await assert.rejects(openInEditor(new Blob(['x']), 'a'), /^Error: Un export est en cours\.$/);
});

test('une reponse qui ne vient pas de LiveMemes n est pas un succes', async () => {
  answer(200, '<html>');
  await assert.rejects(appState(), /n'a pas accepte/);
});

test('dit quoi faire quand l app est fermee', async () => {
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(appState(), (error) => error.message === APP_CLOSED);
  // L'app vient de repondre : le reglage est bien allume, c'est l'envoi qui a casse.
  await assert.rejects(openInEditor(new Blob(['x']), 'a'), /envoi a ete coupe/);
});

const source = (file) => new URL(`../src/${file}`, import.meta.url);
const manifest = JSON.parse(readFileSync(source('manifest.json'), 'utf8'));

test('l identifiant de l extension reste celui que l app accepte', () => {
  const digest = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex');
  const id = [...digest.slice(0, 32)]
    .map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)))
    .join('');
  assert.equal(id, 'dnlllnoocdbdghknodlifjgjpajhjkha');
});

test('le point d entree change de nom a chaque version, sinon le navigateur garde l ancien code', () => {
  const worker = manifest.background.service_worker;
  assert.equal(worker, `worker-${manifest.version}.js`);
  assert.match(readFileSync(source(worker), 'utf8'), /^import '\.\/background\.js';$/m);
  const { version } = JSON.parse(readFileSync(source('../package.json'), 'utf8'));
  assert.equal(version, manifest.version);
});

test('tous les fichiers du manifest existent', () => {
  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...manifest.content_scripts.flatMap((script) => script.js),
    ...Object.values(manifest.icons),
  ];
  for (const file of files) assert.ok(existsSync(source(file)), file);
});
