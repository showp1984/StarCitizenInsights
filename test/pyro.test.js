'use strict';
// Pyro on the Journey map (npm test).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const map = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'starmap.json'), 'utf8'));
const pyro = map.systems.Pyro;
const body = (code) => pyro.bodies.find((b) => b.code === code);
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// What the overlay showed: position in the system and in the zone's own frame, which is turned like the rest of Pyro.
const TURN = (-85.2299338 * Math.PI) / 180;
const SEEN = [
  ['Pyro3_L1', [-14605363.5975, 6564832.3355, 1357.2596], [10905.1934, 4250.8577, 1357.2596]],
  ['Pyro2_L4', [10550860.287, -959304.3808, 2571.3239], [-11024.0703, -25540.748, 2571.3239]],
  ['JP_Pyro_Stanton', [34178629.9208, 40591986.348, 14.5672], [10.6178, -14.4938, 14.5672]],
];

test('Lagrange and jump points are where the overlay had them', () => {
  for (const [code, pos, [x, y, z]] of SEEN) {
    const p = [...pyro.lagrange, ...pyro.jumps].find((l) => l.code === code);
    const at = {x: p.x + x * Math.cos(TURN) - y * Math.sin(TURN), y: p.y + x * Math.sin(TURN) + y * Math.cos(TURN), z: p.z + z};
    assert.ok(apart(at, {x: pos[0], y: pos[1], z: pos[2]}) < 0.1, code);
  }
});

test('every Lagrange point keeps to its planet', () => {
  assert.equal(pyro.lagrange.length, 25);
  const offLine = [];
  for (const l of pyro.lagrange) {
    const p = body(l.code.slice(0, 5));
    const n = l.code.slice(-1);
    const far = Math.hypot(l.x, l.y) / Math.hypot(p.x, p.y);
    const turn = Math.abs(((Math.atan2(l.y, l.x) - Math.atan2(p.y, p.x)) * 180) / Math.PI);
    const angle = Math.min(turn, 360 - turn);
    // L1 and L2 lie on the planet's line to the star, inside and outside its orbit; the game puts L3 to L5 on the
    // orbit at angles of its own (Checkmate's L4 at 50°).
    assert.ok(n === '1' ? far < 0.98 : n === '2' ? far > 1.02 : Math.abs(far - 1) < 0.04, `${l.code} at ${far.toFixed(3)}`);
    if (n > 2) assert.ok(angle > 45, `${l.code} at ${angle.toFixed(1)}°`);
    else if (angle > 0.1) offLine.push([l.code, Math.round(angle * 10) / 10]);
  }
  // Four L1 points are moved off that line by a degree; the overlay reading at Pyro III L1 shows it.
  assert.deepEqual(offLine.sort(), [['Pyro1_L1', 1], ['Pyro2_L1', 1], ['Pyro3_L1', 1], ['Pyro6_L1', 1]]);
});

test('Pyro IV and the six moons circle Pyro V', () => {
  const around = pyro.bodies.filter((b) => b.parent);
  assert.deepEqual(around.map((b) => b.name).sort(), ['Adir', 'Fairo', 'Fuego', 'Ignis', 'Pyro IV', 'Vatra', 'Vuur']);
  for (const b of around) {
    assert.equal(b.parent, 'Pyro5');
    assert.ok(apart(b, body('Pyro5')) < 400000, b.name);
    assert.ok(b.r > 0, b.name);
  }
});

test('stations sit at their Lagrange points, or orbit their planet', () => {
  const at = Object.fromEntries(pyro.lagrange.filter((l) => l.station).map((l) => [l.code, l.station]));
  assert.deepEqual(at, {Pyro2_L4: 'Checkmate', Pyro3_L1: 'Starlight Service Station', Pyro3_L3: 'Patch City', Pyro5_L2: 'Gaslight', Pyro5_L4: "Rod's Fuel 'N Supplies",
    Pyro5_L5: "Rat's Nest", Pyro6_L3: 'Endgame', Pyro6_L4: 'Dudley & Daughters', Pyro6_L5: 'Megumi Refueling'});
  assert.deepEqual(pyro.stations.map((s) => s.name).sort(), Object.values(at).sort());
  // The overlay reading at Checkmate was taken on the station.
  const checkmate = pyro.stations.find((s) => s.name === 'Checkmate');
  assert.ok(apart(checkmate, {x: 10550860.287, y: -959304.3808, z: 2571.3239}) < 5, `${apart(checkmate, {x: 10550860.287, y: -959304.3808, z: 2571.3239})} km`);
  for (const [code, name] of [['Pyro3', 'Orbituary'], ['Pyro6', 'Ruin Station']]) assert.ok(map.pois[code].some((p) => p[0] === name && p[1] === 'OrbitalStation'), name);
});

test('the gateways', () => {
  assert.deepEqual(pyro.jumps.map((j) => [j.code, j.to, j.station]), [['JP_Pyro_Stanton', 'Stanton', 'Stanton Gateway'], ['JP_Pyro_Nyx', 'Nyx', 'Nyx Gateway']]);
  const back = map.systems.Stanton.jumps.find((j) => j.to === 'Pyro');
  assert.deepEqual([back.code, back.station], ['JP_Stanton_Pyro', 'Pyro Gateway']);
});
