'use strict';
// Nyx: reading its planet and gateways off the overlay, and the Journey map there (npm test).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const {parseOverlay, planetCode, systemOfPlace} = require('../src/overlay/parse');
const {fixCastra} = require('../src/overlay/monitor');

const ROOT = path.join(__dirname, '..');
const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'starmap.json'), 'utf8'));
// The page's modules, bundled so Node can load them.
const page = (file) => {
  const code = esbuild.buildSync({entryPoints: [path.join(ROOT, 'public', 'js', file)], bundle: true, format: 'cjs', write: false, logLevel: 'silent'}).outputFiles[0].text;
  const m = {exports: {}};
  new Function('module', 'exports', code)(m, m.exports);
  return m.exports;
};
const {buildJourney, bodyName} = page('journey-model.js');

const overlay = (...zones) => parseOverlay(zones.map((text, i) => ({x: 100, y: 19 + 13 * i, text})));
const SYSTEM = 'Pos: 6468844.7293km -3794989.0001km 661.8648km';

test("Nyx I's zone is read although OCR takes its 1 for a letter", () => {
  for (const zone of ['nyx1', 'nyxl', 'nyxI', 'nyx|']) {
    const r = overlay(`Zone: ${zone} Pos: 736.2093km -141.7175km 661.8648km`, `Zone: SolarSystem_863673139739 ${SYSTEM}`, `Zone: Root ${SYSTEM}`);
    assert.equal(r.body, 'Nyx1', zone);
    assert.equal(r.system, 'Nyx', zone);
    assert.deepEqual(r.local, [736.2093, -141.7175, 661.8648], zone);
  }
  assert.equal(planetCode('Planet: nyxl (Load Complete)'), 'Nyx1');
  assert.equal(planetCode('Planet: pyrol (Load Complete)'), 'Pyro1');
  assert.equal(planetCode('Planet: pyr05 (Load Complete)'), 'Pyro5');
});

test('system names are not taken for planets', () => {
  for (const name of ['NyxSolarSystem', 'PyroSolarSystem', 'Hangar_LargeFront_RestStop_Nyx_862143775348', 'Pyro station', 'nyxsomething']) {
    const r = overlay(`Zone: ${name} Pos: 1.2000km 3.4000km 5.6000km`, `Zone: Root ${SYSTEM}`);
    assert.equal(r.body, undefined, name);
  }
});

test('the gateways between Stanton and Nyx', () => {
  const nyx = overlay('Zone: jumppoint_nyx_castra Pos: 5.1200km 12.3600km -36.9700km', 'Zone: Root Pos: -13499931.6500km -23382702.4000km -36.9600km');
  assert.equal(nyx.body, 'JP_Nyx_Castra');
  assert.equal(nyx.system, 'Nyx');
  const stanton = overlay('Zone: OOC_JumpPoint_stanton_magnus Pos: 5.1200km 12.3600km -36.9700km', 'Zone: Root Pos: -62284231.0000km 23467600.0000km 20198395.0000km');
  assert.equal(stanton.body, 'JP_Stanton_Magnus');
  assert.equal(stanton.system, 'Stanton');
  const tunnel = overlay('Zone: JumpTunnel_12 Pos: 0.0010km 0.0010km 0.0010km', 'Zone: jumppoint_nyx_castra Pos: 5.1200km 12.3600km -36.9700km');
  assert.equal(tunnel.jumpTo, 'Stanton');
  assert.equal(bodyName('JP_Nyx_Castra', map), 'Stanton jump point');
  assert.equal(bodyName('JP_Stanton_Magnus', map), 'Nyx jump point');
});

test('half-read gateway names are not a star system', () => {
  assert.equal(systemOfPlace('jumppo _castra'), 'Nyx');
  assert.equal(systemOfPlace('RR_JP_NyxCastra'), 'Nyx');
  assert.equal(systemOfPlace('RR_JP_StantonMagnus'), 'Stanton');
  assert.equal(systemOfPlace('RR_JP_PyroNyx'), 'Pyro');
});

test('readings saved under Castra go back to Nyx, or to Stanton after the jump', () => {
  const list = fixCastra([
    {session: 'a', system: 'Nyx', systemSeen: true},
    {session: 'a', system: 'Castra', systemSeen: true, body: 'Castra4', local: [1, 2, 3]},
    {session: 'a', system: 'Castra'},
    {session: 'a', system: 'Nyx', systemSeen: true, body: 'JP_Nyx_Castra', jumpTo: 'Castra'},
    {session: 'a', system: 'Castra'},
    {session: 'b', system: 'Castra', systemSeen: true},
  ]);
  assert.deepEqual(list.map((r) => r.system), ['Nyx', 'Nyx', 'Nyx', 'Nyx', 'Stanton', 'Nyx']);
  assert.equal(list[3].jumpTo, 'Stanton');
  assert.equal(list[3].body, 'JP_Nyx_Castra');
  assert.ok(!('body' in list[1]) && !('local' in list[1]));
});

test('the map has Nyx I, both gateways and the stations', () => {
  const {bodies, jumps, stations} = map.systems.Nyx;
  assert.deepEqual(bodies.map((b) => [b.code, b.name, b.type]), [['Nyx1', 'Nyx I', 'planet']]);
  assert.deepEqual(jumps.map((x) => x.to).sort(), ['Pyro', 'Stanton']);
  assert.equal(map.pois.Nyx1, undefined);
  // Where the overlay showed these, in km.
  const seen = {'Levski': [-9641669, -11490733], "People's Service Station Alpha": [-45804303, -14351319], "People's Service Station Delta": [6448258, -3813504],
    "People's Service Station Theta": [40472700, -25806230], "People's Service Station Lambda": [43327760, 20656827]};
  for (const [name, [x, y]] of Object.entries(seen)) {
    const s = stations.find((p) => p.name === name);
    assert.ok(s && Math.hypot(s.x - x, s.y - y) < 10, name);
  }
});

// Parked on the turning planet, about 750 km from its axis: without the planet's own frame every reading is km apart.
const parked = (minutes, extra = () => ({})) => {
  const p = map.systems.Nyx.bodies[0];
  return Array.from({length: minutes * 6}, (_, i) => {
    const a = 0.3 + 7.1e-4 * i * 10;
    return {t: new Date(Date.parse('2026-12-21T21:00:00Z') + i * 10000).toISOString().slice(0, 19), system: 'Nyx', session: 's', posCheck: 2,
      pos: [p.x + 749.8 * Math.cos(a), p.y + 749.8 * Math.sin(a), 663], ...extra(i)};
  });
};

test('older readings on Nyx I make a stop there', () => {
  const j = buildJourney(parked(10), map);
  assert.deepEqual(j.stops.map((s) => [s.name, Math.round(s.minutes)]), [['On Nyx I', 10]]);
  const [x, y, z] = j.stops[0].pos;
  const p = map.systems.Nyx.bodies[0];
  assert.ok(Math.abs(Math.hypot(x - p.x, y - p.y, z) - 1000.8) < 1, 'the stop is on the ground');
});

test('flying over Nyx I is not a stop', () => {
  const p = map.systems.Nyx.bodies[0];
  const climb = parked(10).map((r, i) => ({...r, pos: [p.x + 749.8 + i * 1.5, p.y, 663 + i * 1.5]}));
  assert.equal(buildJourney(climb, map).stops.length, 0);
});

test('with the planet read, a stop has its place on the ground', () => {
  const j = buildJourney(parked(10, () => ({body: 'Nyx1', local: [736.2, -141.7, 663]})), map,
    {logPlaces: [{t: '2026-12-21T21:05:00', name: 'location_ht_a_habitation_xl_hub_001 (Covalex Center W9IG05)'}]});
  assert.equal(j.stops.length, 1);
  assert.equal(j.stops[0].location, 'location_ht_a_habitation_xl_hub_001 (Covalex Center W9IG05)');
  assert.equal(j.stops[0].detail, 'Nyx I');
  assert.ok(j.bodies.Nyx1.checked);
});
