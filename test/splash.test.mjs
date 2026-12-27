// The boot splash: eight sources connect and a year's timeline fills, on screens of several sizes.
//   node --test test/*.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { play } from './helpers/plymouth.mjs';

const state = (splash) => Number(/state-(\d)/.exec(splash.sprites.find((s) => /^state-/.test(s.image?.name)).image.name)[1]);
const lit = (splash) => splash.named('bar-on.png').length;

test('it fills any screen and keeps its shape', () => {
  for (const [width, height] of [[800, 600], [1920, 1080], [1080, 1920], [3840, 2160]]) {
    const splash = play(width, height), size = `${width}x${height}`;
    const field = splash.one('field.png');
    assert.ok(field.x <= 0 && field.y <= 0 && field.x + field.image.width >= width - 1 && field.y + field.image.height >= height - 1, size);
    const logo = splash.one('watermark.png');
    assert.ok(Math.abs(logo.image.width - logo.image.height) <= 1 && Math.abs(logo.x + logo.image.width / 2 - width / 2) <= 1, size);
    assert.equal(splash.named('bar-off.png').length, 80);
    for (const s of splash.sprites.filter((x) => x.image && x !== field)) {
      assert.ok(s.x >= 0 && s.y >= 0 && s.x + s.image.width <= width && s.y + s.image.height <= height, `${s.image.name} on ${size}`);
    }
    assert.equal(state(splash), 0);
  }
});

test('by time alone it is finished in five seconds, one step at a time', () => {
  const splash = play(1920, 1080);
  let [s, l] = [0, 0];
  for (let i = 0; i < 25; i++) {
    splash.seconds(0.2);
    assert.ok(state(splash) - s <= 1 && state(splash) >= s && lit(splash) >= l, `at ${i / 5} s`);
    [s, l] = [state(splash), lit(splash)];
  }
  assert.deepEqual([s, l], [8, 80]);
  splash.seconds(3);
  assert.deepEqual([state(splash), lit(splash)], [8, 80], 'and stays so');
});

test('a boot that is further along than the clock moves it on, and it never goes back', () => {
  const splash = play(1920, 1080);
  splash.on.BootProgress(1, 0.5);
  splash.seconds(0.2);
  assert.deepEqual([state(splash), lit(splash)], [4, 40]);
  splash.on.BootProgress(1, 0.1);
  splash.seconds(0.2);
  assert.deepEqual([state(splash), lit(splash)], [4, 40]);
});

test('a change of screen keeps what was shown', () => {
  const splash = play(800, 600);
  splash.on.BootProgress(1, 0.5);
  splash.seconds(0.2);
  Object.assign(splash.screen, { width: 1920, height: 1080 });
  splash.on.Refresh();
  assert.deepEqual([state(splash), lit(splash), splash.named('bar-off.png').length], [4, 40, 40]);
  assert.equal(splash.one('watermark.png').image.width, 130);
});

test('at the end everything is connected', () => {
  const splash = play(1920, 1080);
  splash.on.Quit();
  assert.deepEqual([state(splash), lit(splash)], [8, 80]);
});

test('messages and password prompts show, and go', () => {
  const splash = play(1920, 1080);
  splash.on.Message('Checking disk');
  assert.equal(splash.text(), 'Checking disk');
  splash.on.DisplayPassword('Password:', 2);
  assert.equal(splash.text(), 'Password:  **');
  splash.on.DisplayNormal();
  assert.equal(splash.text(), '');
});

test('the spec carries every picture the splash uses', () => {
  const spec = readFileSync(new URL('../linuxlive.yaml', import.meta.url), 'utf8');
  for (const name of ['field', 'axis', 'bar-off', 'bar-on', ...Array.from({ length: 9 }, (_, i) => `state-${i}`)]) assert.ok(spec.includes(`- assets/splash/${name}.png`), name);
});
