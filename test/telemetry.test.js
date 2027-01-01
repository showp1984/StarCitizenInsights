'use strict';
// Runs the telemetry client against a stand-in for the game's service (npm test).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {TelemetryClient, validPassphrase, STREAM} = require('../src/telemetry/client');
const {decodeFrame, toReading} = require('../src/telemetry/frame');
const {protect, unprotect} = require('../src/telemetry/secret');
const {OverlayMonitor, telemetryOnly} = require('../src/overlay/monitor');
const {parseCapture} = require('../src/overlay/parse');
const {int, place, actor, debug, frame, inGame, wire, game, PASS} = require('./mock-game');

function client(t, port, passphrase = PASS) {
  const c = new TelemetryClient({port});
  t.after(() => c.close());
  c.configure({enabled: true, passphrase});
  return c;
}
const EXPECTED = {
  clientFps: 95.2, frameMs: 10.5, mainMs: 10.4, gpuMs: 10.2, vramMB: 15155, vramTotalMB: 31419, pingMs: 105.2, lossPct: 0,
  bwInKbps: 444, bwOutKbps: 86, serverFps: 29.9, serverFpsMin: 26.8, serverFpsMax: 32.4, hitches: 0, shard: 'pub_use1b_13459838_140',
  location: 'AsteroidClusterBase_Nyx_Social_Keeger_002', locationName: "People's Service Station Delta", systemPlace: 'NyxSolarSystem',
};

test('a frame becomes a reading; missing numbers in a block are zero', () => {
  assert.deepEqual(toReading(decodeFrame(inGame(1))), EXPECTED);
  const bad = toReading(decodeFrame(inGame(1, {hitches: 3, loss: 1.25})));
  assert.equal(bad.hitches, 3);
  assert.equal(bad.lossPct, 1.3);
});

test('handle, balance and vitals are never decoded', () => {
  const seen = JSON.stringify(decodeFrame(inGame(1)));
  assert.ok(!seen.includes('SomePilot') && !seen.includes('123456') && !seen.includes('62'));
});

test('no reading from the menu, a loading screen, or with debug info off', () => {
  assert.equal(toReading(decodeFrame(frame(1, [int(1, 1), debug()]))), null);
  assert.equal(toReading(decodeFrame(frame(1, [int(1, 2), debug()]))), null);
  assert.equal(toReading(decodeFrame(frame(1, [int(1, 3)]))), null);
});

test('a planet or star on its own is not a place, but names the system', () => {
  const r = toReading(decodeFrame(frame(1, [int(1, 3), debug()], actor(place('NyxSolarSystem', 'Nyx System'), place('NyxStar', 'Nyx')))));
  assert.equal(r.location, undefined);
  assert.equal(r.systemPlace, 'NyxSolarSystem');
});

test('cut-off frames are refused at every length', () => {
  const whole = inGame(1);
  for (let n = 1; n < whole.length; n += 1) {
    try {
      toReading(decodeFrame(whole.subarray(0, n)));
    } catch (err) {
      assert.match(err.message, /^telemetry frame/);
    }
  }
});

test('reads the stream, also when frames arrive in pieces, and calls nothing else', async (t) => {
  const {port, calls} = await game(t, (stream) => {
    const all = Buffer.concat([wire(inGame(1)), wire(inGame(2))]);
    for (let i = 0; i < all.length; i += 7) stream.write(all.subarray(i, i + 7));
  });
  const c = client(t, port);
  await c.ensure();
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(c.reading(), EXPECTED);
  assert.equal(c.status.state, 'connected');
  // The same frame again means the stream is frozen.
  assert.equal(c.reading(), null);
  assert.deepEqual([...new Set(calls)], [STREAM]);
});

test('a wrong passphrase is tried once', async (t) => {
  const {port, calls} = await game(t, () => {});
  const c = client(t, port, 'wrong');
  await c.ensure();
  assert.equal(c.status.state, 'rejected');
  await c.ensure();
  assert.equal(calls.length, 1);
  c.configure({enabled: true, passphrase: PASS});
  await c.ensure(200);
  assert.equal(calls.length, 2);
});

test('says when the service is off, and when the game goes away', async (t) => {
  const {port} = await game(t, (stream) => {
    stream.write(wire(inGame(1)));
    setTimeout(() => stream.session.destroy(), 100);
  });
  const c = client(t, port);
  await c.ensure();
  assert.equal(c.status.state, 'connected');
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(c.status.state, 'lost');
  assert.equal(c.reading(), null);
  const off = client(t, 1);
  await off.ensure();
  assert.equal(off.status.state, 'refused');
});

test('a nonsense frame length ends the connection', async (t) => {
  const {port} = await game(t, (stream) => stream.write(Buffer.from([0, 255, 255, 255, 255, 1])));
  const c = client(t, port);
  await c.ensure();
  assert.equal(c.status.state, 'lost');
});

test('passphrase rules and encryption', async () => {
  for (const ok of ['a', 'word-word-word', 'with space inside', 'x'.repeat(128)]) assert.ok(validPassphrase(ok), ok);
  for (const no of ['', ' lead', 'trail ', 'x'.repeat(129), 'line\nbreak', 'ümlaut', null]) assert.ok(!validPassphrase(no), String(no));
  const sealed = await protect(PASS);
  assert.ok(!sealed.includes(PASS) && !Buffer.from(sealed, 'base64').toString('latin1').includes(PASS));
  assert.equal(await unprotect(sealed), PASS);
});

// ---------- putting readings together
function monitor(t, ctx = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sci-test-'));
  t.after(() => fs.rmSync(dataDir, {recursive: true, force: true}));
  return new OverlayMonitor({dataDir, readerScript: '', getContext: () => ({session: 's1', env: 'LIVE', shard: 'pub_use1b_13459838_140', ...ctx}), getSettings: () => ({enabled: true, intervalSec: 15})});
}
const fromOverlay = {ok: true, passes: 1, server: 'game-177', playersServer: 4, playersShard: 118, serverFps: 11.1, serverFpsMin: 10.4, serverFpsMax: 12, pingMs: 26, wsMB: 20000, clientFps: 90, location: 'RR_P2_L4', system: 'Pyro'};

test('telemetry wins over the overlay, which keeps what only it has', (t) => {
  const r = monitor(t).record('2026-12-31T21:00:00', fromOverlay, EXPECTED, 120);
  assert.equal(r.serverFps, 29.9);
  assert.equal(r.serverFpsMin, 26.8);
  assert.equal(r.pingMs, 105.2);
  assert.equal(r.server, 'game-177');
  assert.equal(r.playersShard, 118);
  assert.equal(r.wsMB, 20000);
  assert.equal(r.telemetry, true);
  assert.equal(r.systemPlace, undefined);
});

test('telemetry alone makes a reading; the overlay alone works as before', (t) => {
  const m = monitor(t);
  const live = m.record('2026-12-31T21:00:00', null, EXPECTED);
  assert.equal(live.system, 'Nyx');
  assert.equal(live.location, EXPECTED.location);
  assert.equal(live.server, undefined);
  const plain = m.record('2026-12-31T21:10:00', fromOverlay, null, 120);
  assert.equal(plain.serverFps, 11.1);
  assert.equal(plain.location, 'RR_P2_L4');
  assert.equal(plain.place, 'RR_P2_L4');
  assert.equal(plain.telemetry, undefined);
});

test('the status says telemetry goes on when only the overlay pauses', async (t) => {
  const m = monitor(t);
  m.proc = {};
  const look = async (res) => {
    m.ask = async () => res;
    return m.readOverlay([]);
  };
  const game = {game: true, foreground: true, lines: []};
  const behind = await look({...game, foreground: false});
  const minimized = await look({...game, foreground: false, minimized: true});
  const hidden = await look(game);
  m.proc = null;
  assert.match(behind.message, /^Overlay reading is paused while Star Citizen is in the background$/);
  assert.match(telemetryOnly(behind), /^Reading telemetry while the game is in the background\. .*need it in front$/);
  assert.match(telemetryOnly(minimized), /^Reading telemetry while the game is minimized\./);
  assert.match(telemetryOnly(hidden), /^Reading the game's telemetry\. .*r_displayinfo 3/);
  for (const x of [behind, minimized, hidden]) assert.doesNotMatch(telemetryOnly(x), /paused/i);
  assert.equal(telemetryOnly({state: 'error', message: 'Overlay reading failed: timed out'}), "Reading the game's telemetry. Overlay reading failed: timed out");
});

test('fields telemetry has call for no second look at the overlay', async () => {
  const lines = [{x: 0, y: 0, text: 'Session: abc'}, {x: 0, y: 26, text: 'Server: pub-euw1b-sc-alpha-4102-12974691-game-177, restarts 0, pop. [shard 118, srv 4]'}];
  let looks = 0;
  const again = async () => { looks += 1; return null; };
  await parseCapture(lines, again);
  assert.ok(looks > 0);
  looks = 0;
  await parseCapture(lines, again, ['serverFps', 'pingMs', 'clientFps']);
  assert.equal(looks, 0);
});
