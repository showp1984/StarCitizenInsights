'use strict';
// Which positions on the Journey map count, with the mistakes OCR makes in them (npm test). The sequences are from
// real readings.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const esbuild = require('esbuild');

const page = (file) => {
  const code = esbuild.buildSync({entryPoints: [path.join(__dirname, '..', 'public', 'js', file)], bundle: true, format: 'cjs', write: false, logLevel: 'silent'}).outputFiles[0].text;
  const m = {exports: {}};
  new Function('module', 'exports', code)(m, m.exports);
  return m.exports;
};
const {trust} = page('positions.js');

// One reading every `every` seconds; a reading is a position, or several that could be it.
const counted = (list, {every = 10, sure = () => false, fits} = {}) => {
  const points = list.map((v, i) => ({at: i * every * 1000, sure: sure(i), cands: Array.isArray(v[0]) ? v : [v]}));
  trust(points, fits);
  return points.map((p) => p.v && p.v.map((x) => (x == null ? null : Math.round(x))));
};
const LEVSKI = [28813285, -13712545, 5];

test('a sign lost or added is put right', () => {
  const [x, y, z] = [-45804303, -14351319, 30];
  assert.deepEqual(counted([[x, y, z], [x, y, z], [-x, y, z], [x, y, z], [x, -y, z], [x, y, z]]), Array(6).fill([x, y, z]));
  const gate = [-62284274, 23467618, 20198397];
  assert.deepEqual(counted([gate, gate, [gate[0], gate[1], -gate[2]], gate, gate]), Array(5).fill(gate));
  // Also right after a reading whose height is missing.
  const orbit = [12850457, -900000, 566];
  const seen = counted([orbit, orbit, [orbit[0], orbit[1], null], [orbit[0], orbit[1], -566], [orbit[0], orbit[1], -566], orbit, orbit, orbit]);
  assert.ok(seen.every((v) => v && (v[2] == null || v[2] === 566)), JSON.stringify(seen));
});

test('the same mistake several times in a row does not confirm itself', () => {
  const wrong = [LEVSKI[0] - 2000000, LEVSKI[1], 5];
  const seen = counted([LEVSKI, LEVSKI, LEVSKI, wrong, wrong, wrong, LEVSKI, LEVSKI, LEVSKI]);
  assert.ok(seen.every((v) => !v || v[0] === LEVSKI[0]), JSON.stringify(seen));
});

test('numbers that moved up because the first one was missed are left out', () => {
  const nyx = [6469654, -3795071, -748];
  // The second number without its minus and first digits, as OCR leaves it when it sees a space in there.
  for (const gone of [[3795071, -748, null], [-3795071, -748, null], [795071, -748, null], [95071, -748, null]]) {
    const seen = counted([nyx, nyx, gone, gone, gone, nyx, nyx, nyx]);
    assert.ok(seen.every((v) => !v || v[0] === nyx[0]), `${gone} ${JSON.stringify(seen)}`);
  }
});

test('nobody flies from Nyx I to a gateway and back in seconds', () => {
  const nyx = [6469654, -3795071, -748];
  const gateway = [-13499936, -23382715, -38];
  assert.deepEqual(counted([nyx, nyx, gateway, nyx, nyx]), [nyx, nyx, null, nyx, nyx]);
  assert.deepEqual(counted([nyx, nyx, gateway, gateway, nyx, nyx], {sure: () => true}), [nyx, nyx, null, null, nyx, nyx]);
});

test('a real quantum trip stays, with every reading on the way', () => {
  const from = [-45804303, -14351319, 30];
  const to = [28813285, -13712545, 5];
  const way = Array.from({length: 27}, (_, i) => from.map((v, k) => Math.round(v + ((to[k] - v) * (i + 1)) / 28)));
  const trip = [from, from, from, ...way, to, to, to];
  assert.deepEqual(counted(trip), trip);
  // A wrong digit on the way goes, and nothing else with it.
  const off = trip.map((v, i) => (i === 12 ? [v[0], v[1] + 6000000, v[2]] : v));
  const seen = counted(off);
  assert.deepEqual(seen.filter((_, i) => i !== 12), trip.filter((_, i) => i !== 12));
  assert.ok(!seen[12] || seen[12][1] !== off[12][1]);
});

test('flying around, landing and waking up somewhere else after dying all stay', () => {
  const flight = Array.from({length: 20}, (_, i) => [6468844 + 9 * i, -3794989 + 11 * i, 661 - 3 * i]);
  assert.deepEqual(counted(flight), flight);
  const respawn = [...flight, LEVSKI, LEVSKI, LEVSKI, LEVSKI, LEVSKI, LEVSKI, LEVSKI];
  assert.deepEqual(counted(respawn), respawn);
});

test('a place that the planet\'s own frame confirms wins over the more frequent mistake', () => {
  const right = [6469654, -3795071, -748];
  const wrong = [6469654, 3795071, -748];
  const seen = counted([wrong, right, wrong, wrong, right, wrong], {fits: (p, v) => v[1] < 0});
  assert.deepEqual(seen, Array(6).fill(right));
});
