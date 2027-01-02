import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { columnScreen, layoutScreens, toggleScreen, type ScreenInfo } from '../src/renderer/screen-map.ts';

function screen(id: number, x: number, y: number, width: number, height: number, active = true): ScreenInfo {
  return { id, primary: id === 1, active, bounds: { x, y, width, height } };
}

describe('layoutScreens', () => {
  it('reprend la maquette : deux ecrans cote a cote', () => {
    const [left, right] = layoutScreens([screen(1, 0, 0, 2560, 1440), screen(2, 2560, 180, 1920, 1080)], 556, 179);
    assert.ok(left && right);
    assert.ok(Math.abs(left.width - 312) < 1 && Math.abs(left.height - 173) < 1);
    assert.ok(Math.abs(right.left - 321) < 1 && Math.abs(right.width - 232) < 1);
    assert.ok(right.top > left.top);
  });

  it('garde tout dans le cadre, meme a gauche ou au-dessus du principal', () => {
    const boxes = layoutScreens(
      [screen(1, 0, 0, 2560, 1440), screen(2, -1080, -300, 1080, 1920), screen(3, 0, -1440, 2560, 1440)],
      556,
      179,
    );
    for (const box of boxes) {
      assert.ok(box.left >= 0 && box.top >= 0, JSON.stringify(box));
      assert.ok(box.left + box.width <= 556 && box.top + box.height <= 179, JSON.stringify(box));
    }
  });

  it('centre un ecran seul et ne plante pas sans ecran', () => {
    const [box] = layoutScreens([screen(1, 0, 0, 1920, 1080)], 556, 179);
    assert.ok(box && Math.abs(box.left * 2 + box.width - 556) < 0.01);
    assert.deepEqual(layoutScreens([], 556, 179), []);
  });
});

describe('toggleScreen', () => {
  const screens = [screen(1, 0, 0, 100, 100), screen(2, 100, 0, 100, 100, false)];

  it('ajoute un ecran eteint, retire un ecran allume', () => {
    assert.deepEqual(toggleScreen('primary', screens, 2), [1, 2]);
    assert.deepEqual(toggleScreen('all', [screens[0]!, { ...screens[1]!, active: true }], 1), [2]);
  });

  it('garde toujours un ecran', () => {
    assert.equal(toggleScreen([1], screens, 1), null);
  });

  it('se souvient des ecrans choisis mais debranches', () => {
    assert.deepEqual(toggleScreen([1, 9], screens, 2), [1, 2, 9]);
  });
});

describe('columnScreen', () => {
  const screens = [screen(1, 0, 0, 100, 100), screen(2, 100, 0, 100, 100), screen(3, 200, 0, 100, 100, false)];

  it('suit le choix tant que l ecran affiche des memes', () => {
    assert.equal(columnScreen(screens, 2), 2);
    assert.equal(columnScreen(screens, 3), 1);
    assert.equal(columnScreen(screens, null), 1);
  });

  it('prend un ecran actif si le principal est eteint', () => {
    assert.equal(columnScreen([{ ...screens[0]!, active: false }, screens[1]!], null), 2);
    assert.equal(columnScreen([], 2), null);
  });
});
