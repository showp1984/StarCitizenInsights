'use strict';
// Zooming the Journey map with the wheel (npm test).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const {systems} = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'starmap.json'), 'utf8'));
const m = {exports: {}};
new Function('module', 'exports', esbuild.buildSync({entryPoints: [path.join(ROOT, 'public', 'js', 'camera.js')], bundle: true, format: 'cjs', write: false}).outputFiles[0].text)(m, m.exports);
const {zoom} = m.exports;

// The map as on a small window, and one notch of the wheel.
const [W, H] = [592, 367];
const HALF = (20 * Math.PI) / 180;
const F = H / 2 / Math.tan(HALF);
const NOTCH = 2 ** -0.4;
const rad = (deg) => (deg * Math.PI) / 180;

// Where a place shows: px from the middle, and km away.
function see(cam, o) {
  const [x, y, z] = [o.x - cam.t[0], o.y - cam.t[1], (o.z || 0) - cam.t[2]];
  const across = x * Math.cos(cam.yaw) + y * Math.sin(cam.yaw);
  const along = -x * Math.sin(cam.yaw) + y * Math.cos(cam.yaw);
  const depth = cam.dist + along * Math.cos(cam.pitch) - z * Math.sin(cam.pitch);
  return {mx: (F * across) / depth, my: (-F * (along * Math.sin(cam.pitch) + z * Math.cos(cam.pitch))) / depth, depth};
}
const onMap = (p) => p.depth > 0 && Math.abs(p.mx) < W / 2 && Math.abs(p.my) < H / 2;
const placesOf = (s) => [{...s.star, disc: true}, ...s.bodies.map((b) => ({...b, disc: true})), ...s.lagrange, ...s.jumps, ...(s.stations || [])];
// What the map draws: a moon only once it stands clear of its planet.
const hidden = (cam, o, places) => {
  if (!o.parent) return false;
  const [p, q] = [see(cam, o), see(cam, places.find((x) => x.code === o.parent))];
  return Math.hypot(p.mx - q.mx, p.my - q.my) < 6 && (F * o.r) / p.depth < 2;
};
const drawn = (cam, places) => places.map((o) => ({o, ...see(cam, o)})).filter((p) => onMap(p) && !hidden(cam, p.o, places))
  .map(({o, ...p}) => ({...p, r: o.disc ? Math.max(7, (F * o.r) / p.depth) : 7, ...(o.disc ? {km: o.r, size: o.type === 'moon' ? 3 : 4.5, layer: 1} : o.stop ? {r: 13, size: 9, layer: 2} : {})}));
// "Whole system".
function whole(s, pitch, yaw = 0) {
  const pts = [s.star, ...s.bodies, ...s.jumps, ...(s.stations || [])].map((o) => [o.x, o.y, o.z || 0]);
  const t = [0, 1, 2].map((k) => (Math.min(...pts.map((p) => p[k])) + Math.max(...pts.map((p) => p[k]))) / 2);
  return {t, dist: (Math.max(...pts.map((p) => Math.hypot(...p.map((v, k) => v - t[k])))) * 1.25) / Math.tan(HALF), pitch: rad(pitch), yaw: rad(yaw)};
}

test('the wheel reaches every place it points at, however the map is tilted', () => {
  let tried = 0;
  for (const [name, s] of Object.entries(systems)) {
    const places = placesOf(s);
    for (const [pitch, yaw] of [[60, 0], [60, 140], [90, 0], [35, 75], [-50, 200]]) {
      // Moons are too close to their planet to point at from out here.
      for (const o of places.filter((x) => !x.parent)) {
        const cam = whole(s, pitch, yaw);
        const from = see(cam, o);
        // Not quite on the marker. On a planet the pointer then stays where it is; Lagrange points and stations can be
        // covered by their planet at first, so there it follows the marker now and then.
        let [mx, my] = [from.mx + 2, from.my - 1];
        const what = `${name}: ${o.name} at ${pitch}°/${yaw}°`;
        const goal = o.disc ? 20 * o.r : 1e5;
        for (let i = 0; i < 80 && see(cam, o).depth > goal; i += 1) {
          if (!o.disc && i % 3 === 0) [mx, my] = [see(cam, o).mx + 2, see(cam, o).my - 1];
          Object.assign(cam, zoom(cam, F, mx, my, NOTCH, drawn(cam, places)));
          assert.ok(onMap(see(cam, o)), `${what} left the map after ${i + 1} notches`);
        }
        assert.ok(see(cam, o).depth <= goal, `${what} is still ${Math.round(see(cam, o).depth)} km away`);
        tried += 1;
      }
    }
  }
  assert.ok(tried > 300, `${tried} tried`);
});

test('a stop is drawn over the planet beside it, and the wheel goes to the stop', () => {
  const s = systems.Stanton;
  const yela = s.bodies.find((b) => b.name === 'Yela');
  const stop = {x: yela.x + 300, y: yela.y + 350, z: -20, stop: true};
  const places = [...placesOf(s), stop];
  const cam = whole(s, 60);
  const crusader = see(cam, s.bodies.find((b) => b.name === 'Crusader'));
  const from = see(cam, stop);
  assert.ok(Math.hypot(from.mx - crusader.mx, from.my - crusader.my) < 9, 'the stop covers Crusader from out here');
  // Right where Crusader is, under the stop's marker.
  const {mx, my} = crusader;
  for (let i = 0; i < 80 && see(cam, stop).depth > 100; i += 1) Object.assign(cam, zoom(cam, F, mx, my, NOTCH, drawn(cam, places)));
  assert.ok(onMap(see(cam, stop)) && see(cam, stop).depth <= 100);
});

test('close to a planet the wheel comes down on the ground under the pointer, not through it', () => {
  const planet = {x: 1000, y: -2000, z: 0, r: 400, disc: true};
  const cam = {t: [1000, -2000, 0], dist: 3000, pitch: rad(60), yaw: 0};
  for (let i = 0; i < 60; i += 1) Object.assign(cam, zoom(cam, F, 30, -20, NOTCH, drawn(cam, [planet])));
  const {ahead} = m.exports.axes(cam);
  const eye = cam.t.map((v, i) => v - ahead[i] * cam.dist);
  const up = Math.hypot(eye[0] - 1000, eye[1] + 2000, eye[2]) - 400;
  assert.ok(up > 0 && up < 1, `${up} km above the ground`);
});

test('a planet in the background does not pull you away', () => {
  const cam = {t: [0, 0, 0], dist: 1000, pitch: rad(20), yaw: 0};
  const planet = {x: 0, y: 100000, z: 0, r: 7000, disc: true};
  const p = see(cam, planet);
  const to = zoom(cam, F, p.mx, p.my, NOTCH, drawn(cam, [planet]));
  assert.ok(Math.hypot(...to.t) < 1000, `moved ${Math.hypot(...to.t)} km`);
  assert.ok(Math.abs(to.dist - 1000 * NOTCH) < 1e-6);
});

test('zooming out keeps the spot under the pointer, and undoes zooming in', () => {
  const cam = {t: [5, 6, 7], dist: 1000, pitch: rad(60), yaw: rad(30)};
  const near = {...cam, ...zoom(cam, F, 80, -40, 0.5, [])};
  const back = zoom(near, F, 80, -40, 2, []);
  assert.ok(Math.abs(back.dist - 1000) < 1e-6 && back.t.every((v, i) => Math.abs(v - cam.t[i]) < 1e-6));
});
