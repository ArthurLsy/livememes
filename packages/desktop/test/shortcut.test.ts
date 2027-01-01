import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearShortcut, isShortcut, readShortcut, shortcutLabel, type KeyPress } from '../src/renderer/shortcut.ts';

const KEYS: Record<string, number> = { ctrl: 17, E: 69, C: 67, X: 88, 0: 48, F4: 115, F8: 119, F12: 123, num1: 97, Home: 36, space: 32 };

/** press('ctrl shift', 'E') */
function press(modifiers: string, key: string): KeyPress {
  const on = new Set(modifiers.split(' '));
  return {
    keyCode: KEYS[key]!,
    ctrlKey: on.has('ctrl'),
    altKey: on.has('alt'),
    shiftKey: on.has('shift'),
    metaKey: on.has('meta'),
    altGraph: on.has('altgr'),
  };
}

function accelerator(modifiers: string, key: string, platform = 'win32'): string | null {
  const reading = readShortcut(press(modifiers, key), platform);
  return reading.state === 'ok' ? reading.accelerator : null;
}

test('lit une combinaison et la met dans un ordre fixe', () => {
  assert.equal(accelerator('shift ctrl', 'E'), 'Control+Shift+E');
  assert.equal(accelerator('', 'F8'), 'F8');
  assert.equal(accelerator('alt', 'E'), 'Alt+E');
  assert.equal(accelerator('ctrl shift', 'num1'), 'Control+Shift+num1');
  assert.equal(accelerator('ctrl alt', 'Home'), 'Control+Alt+Home');
  assert.equal(accelerator('meta shift', 'E', 'darwin'), 'Command+Shift+E');
});

test('attend la suite quand seuls Ctrl, Alt ou Maj sont enfonces', () => {
  assert.deepEqual(readShortcut(press('ctrl shift', 'ctrl'), 'win32'), { state: 'partial', label: 'Ctrl + Maj' });
});

test('refuse ce dont les autres applis ont besoin', () => {
  for (const [modifiers, key, platform] of [
    ['', 'E', 'win32'],
    ['shift', 'E', 'win32'],
    ['ctrl', 'C', 'win32'],
    ['alt', 'F4', 'win32'],
    ['meta shift', 'E', 'win32'],
    ['ctrl alt', '0', 'win32'],
    ['altgr', '0', 'linux'],
    ['ctrl shift', 'space', 'win32'],
    ['alt', 'E', 'darwin'],
    ['alt shift', 'E', 'darwin'],
    ['', 'F12', 'win32'],
    ['ctrl shift', 'F12', 'win32'],
    ['meta', 'C', 'darwin'],
  ] as const) {
    const reading = readShortcut(press(modifiers, key), platform);
    assert.equal(reading.state, 'refused', `${modifiers} ${key} ${platform}`);
  }
  assert.equal(accelerator('ctrl alt', '0', 'linux'), 'Control+Alt+0');
  assert.equal(accelerator('alt shift', 'E'), 'Alt+Shift+E');
  assert.equal(accelerator('meta alt', 'E', 'darwin'), 'Command+Alt+E');
  assert.equal(accelerator('', 'F12', 'linux'), 'F12');
});

test('refuse le raccourci qui ferme deja les memes affiches', () => {
  assert.equal(accelerator('ctrl alt shift', 'X'), null);
  assert.equal(accelerator('meta alt shift', 'X', 'darwin'), null);
  assert.equal(isShortcut(clearShortcut('linux'), 'linux'), false);
});

test('le main accepte ce que les reglages produisent, et rien d\'autre', () => {
  assert.equal(isShortcut('Control+Shift+E', 'win32'), true);
  assert.equal(isShortcut('F8', 'linux'), true);
  assert.equal(isShortcut('Control+Shift+num1', 'win32'), true);
  for (const value of [null, 42, '', 'E', 'Control+C', 'Shift+Control+E', 'Control+Control+E', 'Control+Shift+', 'Foo+Shift+E', 'Control+Shift+F25']) {
    assert.equal(isShortcut(value, 'win32'), false, String(value));
  }
});

test('affiche les touches comme sur le clavier', () => {
  assert.equal(shortcutLabel('Control+Shift+E', 'win32'), 'Ctrl + Maj + E');
  assert.equal(shortcutLabel('Command+Alt+E', 'darwin'), 'Cmd + Option + E');
  assert.equal(shortcutLabel('Control+Shift+num1', 'linux'), 'Ctrl + Maj + Pave num. 1');
  assert.equal(shortcutLabel('Control+Shift+Home', 'linux'), 'Ctrl + Maj + Debut');
});
