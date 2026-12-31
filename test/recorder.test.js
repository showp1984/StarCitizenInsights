'use strict';
// The crash recorder and what the page makes of a recording (npm test).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {CrashRecorder} = require('../src/telemetry/recorder');
const {TelemetryClient} = require('../src/telemetry/client');
const {decodeFrame, toSample} = require('../src/telemetry/frame');
const {msg, int, float, debug, frame, inGame, wire, game, PASS} = require('./mock-game');

const T0 = Date.parse('2026-12-31T21:00:00Z');
const settle = () => new Promise((resolve) => setImmediate(resolve));

// A recorder with hand-fed telemetry, clock and log.
function setup(t, {dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sci-rec-'))} = {}) {
  t.after(() => fs.rmSync(dataDir, {recursive: true, force: true}));
  const telemetry = {status: {state: 'connected'}, connection: 1, tries: 0, next: null, ensure() { this.tries += 1; }, sample() { const s = this.next; this.next = null; return s; }};
  const log = {context: {session: 's1', env: 'LIVE'}, clean: new Set(), afterRead: null, async refresh() { if (this.afterRead) this.context = this.afterRead; }};
  const rec = new CrashRecorder({dataDir, telemetry, getContext: () => log.context, refreshLog: () => log.refresh(), endedWell: (key) => log.clean.has(key)});
  // Plays seconds `from` to `to`; `make(second)` gives the figures, or null for none.
  const play = async (from, to, make = (i) => ({frameMs: 11, vramMB: 15000 + i, vramTotalMB: 31000})) => {
    for (let i = from; i < to; i += 1) {
      telemetry.next = make(i);
      rec.look(T0 + i * 1000);
      await settle();
      rec.look(T0 + i * 1000 + 500);
    }
  };
  return {dataDir, telemetry, log, rec, play, files: () => fs.readdirSync(path.join(dataDir, 'recordings')).sort()};
}
const none = () => null;

test('a crash leaves the last minute', async (t) => {
  const {rec, play, files, log} = setup(t);
  await play(0, 200);
  log.context = null; // the log shows the crash
  await play(200, 210, none);
  const {samples, session, env, end} = rec.get('s1');
  assert.deepEqual([session, env, end], ['s1', 'LIVE', '2026-12-31T21:03:19.000']);
  assert.equal(samples.length, 61);
  assert.equal(samples[0].vramMB, 15139);
  assert.equal(samples[60].vramMB, 15199);
  assert.deepEqual(files(), ['s1.json']);
});

test('a normal quit leaves nothing', async (t) => {
  const {rec, play, files, log} = setup(t);
  await play(0, 30);
  assert.deepEqual(files(), ['s1.json']); // there in case the PC goes down
  log.context = null;
  log.clean.add('s1');
  await play(30, 40, none);
  assert.deepEqual(files(), []);
  assert.deepEqual(rec.list(), []);
});

test('a freeze that keeps sending the same figures does not push out what led to it', async (t) => {
  const {rec, play} = setup(t);
  await play(0, 100, (i) => (i < 60 ? {frameMs: 11, vramMB: 15000 + i} : {frameMs: 900, vramMB: 15060}));
  const {samples, end} = rec.get('s1');
  assert.equal(end, '2026-12-31T21:01:00.000');
  assert.equal(samples.length, 61);
  assert.equal(samples[0].vramMB, 15000);
});

test('starting again right after a crash keeps the recording of the crash', async (t) => {
  const {rec, play, telemetry, log} = setup(t);
  await play(0, 60);
  await play(60, 70, none);
  const crash = rec.get('s1');
  // The log reader still has the crashed session until it reads Game.log again.
  telemetry.connection = 2;
  log.afterRead = {session: 's2', env: 'LIVE'};
  await play(70, 100);
  assert.deepEqual(rec.get('s1'), crash);
  const next = rec.get('s2');
  assert.equal(next.samples[0].t, '2026-12-31T21:01:10.000');
  assert.deepEqual(rec.list().map((r) => r.session), ['s2', 's1']);
});

test('nothing is saved while the log cannot be read', async (t) => {
  const {rec, play, telemetry, log, files} = setup(t);
  await play(0, 20);
  const before = JSON.stringify(rec.get('s1'));
  telemetry.connection = 2;
  log.refresh = () => new Promise(() => {});
  await play(20, 60);
  assert.equal(JSON.stringify(rec.get('s1')), before);
  assert.deepEqual(files(), ['s1.json']);
});

test('a dropped connection is retried and the recording goes on', async (t) => {
  const {rec, play, telemetry} = setup(t);
  await play(0, 30);
  telemetry.status = {state: 'lost'};
  await play(30, 41, none);
  assert.equal(telemetry.tries, 3); // every 5 seconds
  telemetry.status = {state: 'connected'};
  telemetry.connection = 2;
  await play(41, 60);
  const {samples} = rec.get('s1');
  assert.equal(samples[0].t, '2026-12-31T21:00:00.000');
  assert.ok(samples.length > 40);
});

test('a session that gets its id later moves to that name', async (t) => {
  const {play, log, files} = setup(t);
  log.context = {session: '2026-12-31T20:59:00', env: 'LIVE'};
  await play(0, 15);
  assert.deepEqual(files(), ['2026-12-31T20_59_00.json']);
  log.context = {session: 'abc-1', env: 'LIVE'};
  await play(15, 40);
  assert.deepEqual(files(), ['abc-1.json']);
});

test('recordings are found again after a restart, unreadable ones are skipped, and clean sessions go', async (t) => {
  const first = setup(t);
  await first.play(0, 30);
  fs.writeFileSync(path.join(first.dataDir, 'recordings', 'broken.json'), '{"session": "bro');
  t.mock.method(console, 'error', () => {});
  const second = setup(t, {dataDir: first.dataDir});
  assert.deepEqual(second.rec.list(), [{session: 's1', env: 'LIVE', end: '2026-12-31T21:00:20.000'}]);
  assert.equal(second.rec.get('../../config'), null);
  assert.equal(second.rec.get(null), null);
  second.rec.prune();
  assert.equal(second.rec.list().length, 1);
  second.log.clean.add('s1');
  second.rec.prune();
  assert.deepEqual(second.files(), ['broken.json']);
});

test('frames from the menu and loading screens count, without server figures', () => {
  const s = toSample(decodeFrame(frame(1, [int(1, 2), debug()])));
  assert.equal(s.screen, 'loading');
  assert.equal(s.vramMB, 15155);
  assert.equal(s.serverFps, undefined);
  assert.equal(s.pingMs, undefined);
  assert.equal(toSample(decodeFrame(frame(1, [int(1, 1), debug()]))).screen, 'menu');
  assert.equal(toSample(decodeFrame(frame(1, [int(1, 3)]))), null);
  // The GPU timer's nonsense around GPU crashes.
  const odd = toSample(decodeFrame(frame(1, [int(1, 3), msg(5, float(2, 11), float(5, 63493773.2))])));
  assert.deepEqual(odd, {frameMs: 11});
});

test('records from the real client while the monitor reads too', async (t) => {
  let n = 0;
  const {port} = await game(t, (stream) => {
    const timer = setInterval(() => { n += 1; stream.write(wire(inGame(n, {loss: n}))); }, 20);
    stream.on('close', () => clearInterval(timer));
    setTimeout(() => stream.session.destroy(), 700);
  });
  const telemetry = new TelemetryClient({port});
  t.after(() => telemetry.close());
  telemetry.configure({enabled: true, passphrase: PASS});
  const {log, dataDir} = setup(t);
  const rec = new CrashRecorder({dataDir, telemetry, getContext: () => log.context, refreshLog: () => log.refresh(), endedWell: () => false});
  await telemetry.ensure();
  let readings = 0;
  const started = Date.now();
  while (Date.now() - started < 500) {
    rec.look();
    if (telemetry.reading()) readings += 1; // both get the same frame
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.ok(readings >= 5, `${readings} readings`);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(telemetry.status.state, 'lost');
  rec.look(Date.now() + 4000);
  const {samples} = rec.get('s1');
  assert.ok(samples.length >= 5, `${samples.length} samples`);
  assert.equal(samples[0].place, "People's Service Station Delta");
});

// ---------- what the page makes of it
// The page's files are ES modules in a CommonJS package, so Node needs to be handed the text.
const pageModel = () => import(`data:text/javascript;base64,${fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'crash-model.js')).toString('base64')}`);
const steady = (i) => ({t: new Date(T0 + i * 1000).toISOString().slice(0, 23), frameMs: 11, mainMs: 10, gpuMs: 10.5, vramMB: 15400, vramTotalMB: 31419, serverFps: 29, hitches: 0, pingMs: 106, lossPct: 0});
const minute = (change = () => ({})) => Array.from({length: 61}, (x, i) => ({...steady(i), ...change(i)}));

test('a steady minute has nothing to report', async () => {
  const {bySecond, signs} = await pageModel();
  const rows = bySecond(minute());
  assert.deepEqual([rows.length, rows[0].s, rows[60].s], [61, -60, 0]);
  assert.deepEqual(signs(rows), []);
  assert.equal(signs(bySecond(minute().slice(0, 10))), null);
});

test('changes are listed in the order they began', async () => {
  const {bySecond, signs} = await pageModel();
  const rows = bySecond(minute((i) => ({
    ...(i >= 30 ? {vramMB: 30400} : {}),
    ...(i >= 50 ? {frameMs: 48, mainMs: 12, gpuMs: 47} : {}),
    ...(i === 40 ? {serverFps: 6, hitches: 2} : {}),
    ...(i >= 55 ? {pingMs: 400, lossPct: 7} : {}),
  })));
  assert.deepEqual(signs(rows), [
    {s: -30, text: 'VRAM nearly full: 29.7 of 30.7 GB'},
    {s: -30, text: 'VRAM grew from 15.0 to 29.7 GB'},
    {s: -20, text: 'Server fps fell from 29 to 6'},
    {s: -20, text: 'The server hitched'},
    {s: -10, text: 'Your frames slowed from 11 to 48 ms (CPU 12 ms, GPU 47 ms)'},
    {s: -5, text: 'Ping rose from 106 to 400 ms'},
    {s: -5, text: 'Packet loss up to 7%'},
  ]);
});

test('a missing stretch stays a gap, a late sample does not', async () => {
  const {bySecond, endsBefore} = await pageModel();
  const rows = bySecond(minute().filter((x, i) => (i < 20 || i > 30) && i !== 50));
  assert.deepEqual(rows.filter((r) => !r.sample).map((r) => r.s), [-39, -38, -37, -36, -35, -34, -33, -32, -31]);
  assert.equal(endsBefore({end: '2026-12-31T21:01:00.250'}, {end: '2026-12-31T21:01:12'}), 12);
});
