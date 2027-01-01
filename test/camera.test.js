'use strict';
// The Journey map's camera: zooming with the wheel, and cutting lines at the edge (npm test).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const d3 = require('d3');

const ROOT = path.join(__dirname, '..');
const {systems} = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'starmap.json'), 'utf8'));
const m = {exports: {}};
new Function('module', 'exports', esbuild.buildSync({entryPoints: [path.join(ROOT, 'public', 'js', 'camera.js')], bundle: true, format: 'cjs', write: false}).outputFiles[0].text)(m, m.exports);
const {zoom, cutToView, globeInView} = m.exports;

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

test('a line is cut at the edge of the map, and what shows stays the same', () => {
  const inside = ([x, y], m) => x >= -m && x <= W + m && y >= -m && y <= H + m;
  // Lines of every length and direction, through and past the map; the same ones every time.
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let [cut, missed] = [0, 0];
  for (let i = 0; i < 4000; i += 1) {
    const point = () => { const far = 10 ** (1 + random() * 8); return [W / 2 + (random() - 0.5) * far, H / 2 + (random() - 0.5) * far]; };
    const [a, b] = [point(), point()];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const r = cutToView(a, b, W, H);
    // Does it show at all? Where it comes nearest to the middle, and where it crosses the edges.
    const t = [0, 1, ...[0, W].map((x) => (x - a[0]) / (b[0] - a[0])), ...[0, H].map((y) => (y - a[1]) / (b[1] - a[1]))].filter((v) => v >= 0 && v <= 1);
    const shows = t.some((v) => inside([a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v], 1e-3));
    if (!r) {
      missed += 1;
      assert.ok(!shows, `${a} to ${b} shows`);
      continue;
    }
    const length = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
    assert.ok(inside(r.a, 21) && inside(r.b, 21), 'ends near the map');
    assert.ok(length <= Math.hypot(W + 40, H + 40) + 1);
    if (length < long - 1) cut += 1;
    // Still on the line, with the dashes where they were.
    const on = (p) => Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / long;
    assert.ok(on(r.a) < 1e-3 && on(r.b) < 1e-3);
    assert.ok(Math.abs(Math.hypot(r.a[0] - a[0], r.a[1] - a[1]) - r.before) < 1e-3);
  }
  assert.ok(cut > 500 && missed > 500, `${cut} cut, ${missed} missed`);
  assert.deepEqual(cutToView([10, 10], [50, 40], W, H), {a: [10, 10], b: [50, 40], before: 0});
  assert.equal(cutToView([-500, 50], [-500, 90], W, H), null);
  assert.deepEqual(cutToView([30, -1e9], [30, 1e9], W, H).a, [30, -20]);
});

test('a globe\'s grid covers all of it that shows, and not much more when zoomed in', () => {
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const views = [];
  for (const k of [1, 2, 5, 20, 100, 400]) {
    for (let i = 0; i < 60; i += 1) {
      // Every third one near a pole, and some moved off the middle, up to the globe's edge.
      const lat = i % 3 ? (random() - 0.5) * 180 : 88 + random() * 2;
      const R = Math.min(W, H) * 0.4 * k;
      const away = i % 2 ? random() * R : 0;
      const turn = random() * 2 * Math.PI;
      views.push({k, R, rotate: [(random() - 0.5) * 360, -lat], mid: [W / 2 + away * Math.cos(turn), H / 2 + away * Math.sin(turn)]});
    }
  }
  for (const v of views) {
    const proj = d3.geoOrthographic().scale(v.R).translate(v.mid).rotate(v.rotate).clipAngle(90);
    const step = [30, 15, 10, 5, 2, 1, 0.5, 0.2, 0.1].find((d) => (v.R * d * Math.PI) / 180 < 140) || 0.1;
    const [[west, south], [east, north]] = globeInView(proj.invert, v.R, v.mid, W, H, step);
    for (let n = 0; n < 200; n += 1) {
      const p = [random() * W, random() * H];
      if (Math.hypot(p[0] - v.mid[0], p[1] - v.mid[1]) > v.R * (1 - 1e-6)) continue;
      const [lon, lat] = proj.invert(p);
      const inside = [-360, 0, 360].some((turn) => lon + turn >= west - 1e-6 && lon + turn <= east + 1e-6);
      assert.ok(inside && lat >= south - 2e-6 && lat <= north + 2e-6, `zoom ${v.k}, ${JSON.stringify(v.rotate)}: ${lon}, ${lat} outside ${[west, east, south, north]}`);
    }
    // How many lines that makes: the whole globe would have 5,400 at the finest step.
    const lines = (east - west) / step + (north - south) / step;
    const pole = Math.abs(v.rotate[1]) > 75;
    if (v.k === 400 && !pole && v.mid[0] === W / 2) assert.ok(lines < 120, `${lines} lines`);
  }
});
