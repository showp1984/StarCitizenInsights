'use strict';
// Puts Nyx into public/data/starmap.json, which scripts/make-starmap.js leaves with its star only (its source predates
// the system's current layout): `node scripts/add-nyx.js <positions.json>`, the answer of the Star Citizen Wiki API to
// https://api.star-citizen.wiki/api/locations/positions?filter[system]=nyx (positions in metres).
// Nyx I, Levski, the four People's Service Stations and both gateways match what the overlay showed there.

const fs = require('fs');
const path = require('path');

const [positionsFile] = process.argv.slice(2);
if (!positionsFile) {
  console.error('usage: node scripts/add-nyx.js <positions.json>');
  process.exit(1);
}
const places = JSON.parse(fs.readFileSync(positionsFile, 'utf8')).data;
const file = path.join(__dirname, '..', 'public', 'data', 'starmap.json');
const map = JSON.parse(fs.readFileSync(file, 'utf8'));

// The API gives no sizes with the positions. The game's radius for Nyx I is 1,000 km.
const RADIUS = {'Nyx I': 1000};
const at = (p) => ({x: Math.round(p.x) / 1000, y: Math.round(p.y) / 1000, z: Math.round(p.z) / 1000});
const named = (name) => {
  const p = places.find((x) => x.name === name);
  if (!p) throw new Error(`${name} is not in ${positionsFile}`);
  return p;
};

const nyx = map.systems.Nyx;
nyx.bodies = [{code: 'Nyx1', name: 'Nyx I', type: 'planet', parent: null, ...at(named('Nyx I')), r: RADIUS['Nyx I'], om: null}];
// The game's files call the jump to Stanton "nyx_castra", and the overlay shows that name.
nyx.jumps = [
  {to: 'Pyro', code: 'JP_Nyx_Pyro', name: 'Pyro jump point', station: 'Pyro Gateway', ...at(named('Nyx - Pyro Jump Point'))},
  {to: 'Stanton', code: 'JP_Nyx_Castra', name: 'Stanton jump point', station: 'Stanton Gateway', ...at(named('Nyx - Stanton Jump Point'))},
];
// The stations the game's star map shows. The rest of the list is hidden there: asteroid clusters and mission sites.
nyx.stations = places.filter((p) => p.type === 'Manmade' && !p.hidden && !/Gateway/.test(p.name)).map((p) => ({name: p.name, ...at(p)}))
  .sort((a, b) => (a.name < b.name ? -1 : 1));
// The other end: "stanton_magnus" is the way to Nyx.
const magnus = map.systems.Stanton.jumps.find((j) => ['Magnus', 'Nyx'].includes(j.to));
Object.assign(magnus, {to: 'Nyx', code: 'JP_Stanton_Magnus', name: 'Nyx jump point', station: 'Nyx Gateway'});
// Places on Delamar, which is no longer there.
delete map.pois.Nyx1;
map.about = 'Positions in km from the starnav crate (MIT, Kenan Sulayman) and, for Nyx, the Star Citizen Wiki API (api.star-citizen.wiki), as used by Star Citizen Insights. See THIRD-PARTY-NOTICES.md.';

fs.writeFileSync(file, `${JSON.stringify(map)}\n`);
console.log(`Nyx: ${nyx.bodies.length} planet, ${nyx.jumps.length} jump points, ${nyx.stations.length} stations (${nyx.stations.map((s) => s.name).join(', ')})`);
