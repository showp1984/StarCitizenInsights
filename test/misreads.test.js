'use strict';
// Overlay numbers the OCR got wrong (npm test). The sequences are from real readings.

const test = require('node:test');
const assert = require('node:assert/strict');
const {withoutMisreads, fixSwappedMemory} = require('../src/overlay/misreads');
const {parseOverlay, fillFrom} = require('../src/overlay/parse');

const T0 = Date.parse('2027-01-01T02:40:00Z');
// One reading every 10 seconds; `extra` may be a function of the position.
const series = (key, values, extra = {}) => values.map((v, i) => ({
  t: new Date(T0 + i * 10000).toISOString().slice(0, 19), session: 's', shard: 'pub_1', server: 'game-133',
  ...(v == null ? {} : {[key]: v}), ...(typeof extra === 'function' ? extra(i) : extra),
}));
const cleaned = (key, values, extra) => withoutMisreads(series(key, values, extra)).map((r) => r[key] ?? null);

test('a player count with a wrong or lost digit is dropped, also several times in a row', () => {
  assert.deepEqual(cleaned('playersShard', [547, 546, 548, 931, null, null, 547, 545]), [547, 546, 548, null, null, null, 547, 545]);
  assert.deepEqual(cleaned('playersShard', [178, 177, 178, 176, 77, 76, 176, 177, 178]), [178, 177, 178, 176, null, null, 176, 177, 178]);
  assert.deepEqual(cleaned('playersShard', [600, 599, 601, 549, 600, 598]), [600, 599, 601, null, 600, 598]);
  assert.deepEqual(cleaned('playersServer', [30, 30, 31, 3, 30, 31]), [30, 30, 31, null, 30, 31]);
  // Without the server's name it's compared with what you had before and after.
  assert.deepEqual(cleaned('playersServer', [54, 54, 53, 1, 1, 81, 81, 82], (i) => ({server: [3, 4].includes(i) ? null : i < 3 ? 'game-133' : 'game-91'})), [54, 54, 53, null, null, 81, 81, 82]);
  // The same while you move to another shard.
  const moving = series('playersServer', [49, 50, 49, 1, 1, 1, 81, 84, 85], (i) => ({server: i < 3 ? 'game-246' : i < 6 ? null : 'game-133', shard: i < 5 ? 'pub_1' : 'pub_2'}));
  assert.deepEqual(withoutMisreads(moving).map((r) => r.playersServer ?? null), [49, 50, 49, null, null, null, 81, 84, 85]);
});

test('real changes stay', () => {
  const shrinking = [540, 541, 540, 438, 437, 436, 437, 435];
  assert.deepEqual(cleaned('playersShard', shrinking), shrinking);
  // Handed to another game server and back.
  const handover = [103, 104, 103, 34, 38, 106, 103, 104];
  assert.deepEqual(cleaned('playersServer', handover, (i) => ({server: i === 3 || i === 4 ? 'game-222' : 'game-133'})), handover);
  // Memory falls and fills up again on a loading screen.
  const loading = [27023, 27044, 27044, 11264, 13353, 15759, 15892, 16005];
  assert.deepEqual(cleaned('wsMB', loading), loading);
  // So does a session's start, from little.
  const start = [8929, 16978, 22446, 22538, 22600, 23613];
  assert.deepEqual(cleaned('wsMB', start), start);
  const reserved = [18627, 27730, 38625, 39516, 39301, 39619];
  assert.deepEqual(cleaned('commitMB', reserved), reserved);
  const minimized = [21000, 21010, 21020, 5100, 5300, 5450, 21030, 21040, 21050];
  assert.deepEqual(cleaned('wsMB', minimized), minimized);
});

test('a memory figure with a wrong digit is dropped; telemetry\'s is exact', () => {
  assert.deepEqual(cleaned('wsMB', [17193, 17285, 18115, 7219, 17100, 17050]), [17193, 17285, 18115, null, 17100, 17050]);
  assert.deepEqual(cleaned('commitMB', [57201, 57129, 57129, 67318, 57119, 57139]), [57201, 57129, 57129, null, 57119, 57139]);
  const vram = [15562, 15562, 15616, 25650, 15704, 15496];
  assert.deepEqual(cleaned('vramMB', vram), [15562, 15562, 15616, null, 15704, 15496]);
  assert.deepEqual(cleaned('vramMB', vram, {telemetry: true}), vram);
});

test('the newest value waits for the next one when it stands apart', () => {
  assert.deepEqual(cleaned('playersShard', [535, 536, 534, 1051]), [535, 536, 534, null]);
  assert.deepEqual(cleaned('playersShard', [535, 536, 534, 430, 431]), [535, 536, 534, 430, 431], 'confirmed by the next');
  assert.deepEqual(cleaned('playersShard', [535, 536, 534, 540]), [535, 536, 534, 540]);
  assert.deepEqual(cleaned('playersShard', [535]), [535]);
});

test('the readings themselves are left as they were read', () => {
  const list = series('playersShard', [547, 546, 548, 931, 547, 545]);
  const before = JSON.stringify(list);
  const out = withoutMisreads(list);
  assert.equal(JSON.stringify(list), before);
  assert.equal(out[0], list[0], 'readings with nothing wrong aren\'t copied');
});

test('the reserved memory isn\'t taken for RAM when OCR skips the middle of the line', () => {
  const row = (text, hole) => parseOverlay([{x: 316, y: 200, text, ...(hole ? {hole} : {})}]);
  const whole = row('Working Set (OS): 21.93 GiB Committed (OS): 37.36 GiB');
  assert.deepEqual([whole.wsMB, whole.commitMB], [22456, 38257]);
  const skipped = row('Working set (OS): 37.36 GiB', '(OS):');
  assert.deepEqual([skipped.wsMB, skipped.commitMB], [undefined, 38257]);
  assert.equal(row('Working set (OS): 37.36 GiB', '37.36').commitMB, 38257);
  const filled = fillFrom(skipped, whole);
  assert.deepEqual([filled.wsMB, filled.commitMB], [22456, 38257], 'the next look has the RAM');
  // Cut off after the RAM, or with a hole further on: it is the RAM.
  assert.equal(row('Working Set (OS): 21.93 GiB').wsMB, 22456);
  assert.equal(row("Working Set (OS): 16.76 GiB Committe '0.02 GiB", "'0.02").wsMB, 17162);
  assert.equal(row('Working Set (OS): 16.76 GiB (OS): 32', '(OS):').wsMB, 17162);
  assert.equal(row('Working Set (OS): 17.66 GiB Committe', 'Committe').wsMB, 18084);
  assert.equal(row('Working Set (OS): 17.66 GiB (OS): 32.88 GiB', '(OS):').wsMB, 18084);
});

test('saved readings where the two were swapped are put right', () => {
  const list = [[19886, 71700], [71772, null], [71731, 71731], [19466, null], [19507, 71800]].map(([wsMB, commitMB], i) => ({
    ...series('x', [null])[0], t: new Date(T0 + i * 10000).toISOString().slice(0, 19), ...(wsMB ? {wsMB} : {}), ...(commitMB ? {commitMB} : {}),
  }));
  const out = fixSwappedMemory(list);
  assert.deepEqual(out.map((r) => r.wsMB ?? null), [19886, null, null, 19466, 19507]);
  assert.deepEqual(out.map((r) => r.commitMB ?? null), [71700, 71772, 71731, null, 71800]);
});
