'use strict';
// Puts Pyro's and Nyx's current layout into public/data/starmap.json, after scripts/make-starmap.js (whose source has
// an old Nyx, Pyro IV in the wrong place, four of Pyro's Lagrange points off and few of its stations):
//   node scripts/add-wiki-map.js <nyx.json> <pyro.json>
// Both are answers of the Star Citizen Wiki API, positions in metres:
//   https://api.star-citizen.wiki/api/locations/positions?filter[system]=nyx (and =pyro)

const fs = require('fs');
const path = require('path');

const [nyxFile, pyroFile] = process.argv.slice(2);
if (!nyxFile || !pyroFile) {
  console.error('usage: node scripts/add-wiki-map.js <nyx.json> <pyro.json>');
  process.exit(1);
}
const file = path.join(__dirname, '..', 'public', 'data', 'starmap.json');
const map = JSON.parse(fs.readFileSync(file, 'utf8'));

// In the game all of Pyro is turned about its star compared with the game files the API reads. Overlay readings at
// Pyro III L1, Checkmate and the Stanton Gateway all fit this angle, to within 40 m. Nyx isn't turned.
const PYRO_TURN = -85.2299338;

// Looks places up by name, with their positions in km.
function reader(from, turn = 0) {
  const list = JSON.parse(fs.readFileSync(from, 'utf8')).data;
  const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const km = (v) => Math.round(v) / 1000;
  const at = (p) => ({x: km(p.x * cos - p.y * sin), y: km(p.x * sin + p.y * cos), z: km(p.z)});
  const named = (name) => {
    const p = list.find((x) => x.name === name);
    if (!p) throw new Error(`${name} is not in ${from}`);
    return at(p);
  };
  // The stations the game's star map shows away from planets. The rest is hidden there: asteroid clusters, mission sites.
  const stations = list.filter((p) => /^Manmade/.test(p.type) && !p.hidden && !/Gateway/.test(p.name)).map((p) => ({name: p.name, ...at(p)}))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  return {named, stations};
}
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// ---------- Nyx
{
  const {named, stations} = reader(nyxFile);
  const nyx = map.systems.Nyx;
  // The API gives no sizes with the positions. The game's radius for Nyx I is 1,000 km.
  nyx.bodies = [{code: 'Nyx1', name: 'Nyx I', type: 'planet', parent: null, ...named('Nyx I'), r: 1000, om: null}];
  // The game's files call the jump to Stanton "nyx_castra", and the overlay shows that name.
  nyx.jumps = [
    {to: 'Pyro', code: 'JP_Nyx_Pyro', name: 'Pyro jump point', station: 'Pyro Gateway', ...named('Nyx - Pyro Jump Point')},
    {to: 'Stanton', code: 'JP_Nyx_Castra', name: 'Stanton jump point', station: 'Stanton Gateway', ...named('Nyx - Stanton Jump Point')},
  ];
  nyx.stations = stations;
  // Places on Delamar, which is no longer there.
  delete map.pois.Nyx1;
}

// ---------- Pyro
{
  const {named, stations} = reader(pyroFile, PYRO_TURN);
  const pyro = map.systems.Pyro;
  if (!pyro.bodies.some((b) => b.code === 'Pyro5e')) pyro.bodies.push({code: 'Pyro5e', name: 'Fuego', type: 'moon', parent: 'Pyro5', r: 465.67, om: null});
  for (const b of pyro.bodies) Object.assign(b, named(b.name));
  // A planet that circles another one.
  pyro.bodies.find((b) => b.code === 'Pyro4').parent = 'Pyro5';
  // Ruin Station and Orbituary turn with the planet they orbit: they're places at Terminus and Bloom instead.
  const inOrbit = {'Ruin Station': 'Pyro6', Orbituary: 'Pyro3'};
  for (const [name, code] of Object.entries(inOrbit)) {
    const poi = map.pois[code].find((p) => p[1] === 'OrbitalStation');
    poi[0] = name;
  }
  pyro.stations = stations.filter((s) => !inOrbit[s.name]);
  // The other stations sit 11,000 to 37,000 km from a Lagrange point.
  for (const l of pyro.lagrange) {
    const [, planet, n] = /^Pyro(\d)_L(\d)$/.exec(l.code);
    Object.assign(l, named(`PYR${planet} L${n}`), {approx: false, station: null});
    const s = pyro.stations.find((x) => apart(x, l) < 50000);
    if (s) l.station = s.name;
  }
  pyro.jumps = [
    {to: 'Stanton', code: 'JP_Pyro_Stanton', name: 'Stanton jump point', station: 'Stanton Gateway', ...named('Pyro-Stanton Jump Point')},
    {to: 'Nyx', code: 'JP_Pyro_Nyx', name: 'Nyx jump point', station: 'Nyx Gateway', ...named('Pyro - Nyx Jump Point')},
  ];
}

// ---------- the Stanton ends ("stanton_magnus" is the way to Nyx)
const {jumps} = map.systems.Stanton;
Object.assign(jumps.find((j) => ['Magnus', 'Nyx'].includes(j.to)), {to: 'Nyx', code: 'JP_Stanton_Magnus', name: 'Nyx jump point', station: 'Nyx Gateway'});
Object.assign(jumps.find((j) => j.to === 'Pyro'), {code: 'JP_Stanton_Pyro', station: 'Pyro Gateway'});

map.about = 'Positions in km from the starnav crate (MIT, Kenan Sulayman) and, for Pyro and Nyx, the Star Citizen Wiki API (api.star-citizen.wiki), as used by Star Citizen Insights. See THIRD-PARTY-NOTICES.md.';
fs.writeFileSync(file, `${JSON.stringify(map)}\n`);
for (const sys of ['Pyro', 'Nyx']) {
  const s = map.systems[sys];
  console.log(`${sys}: ${s.bodies.length} planets and moons, ${s.lagrange.length} Lagrange points, ${s.jumps.length} jump points, ${s.stations.length} stations (${s.stations.map((x) => x.name).join(', ')})`);
}
