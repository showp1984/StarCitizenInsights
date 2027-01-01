'use strict';
// Takes a reading on a schedule while Star Citizen runs, and keeps the readings. Server fps, ping, packet loss, VRAM
// and frame rates come from the game's telemetry when it's set up (telemetry/client.js), else from the r_displayinfo
// overlay. The game server's name, player counts, RAM and your position are only on the overlay.
// The overlay's reader process (Windows PowerShell + Windows OCR) only exists while the game is running.

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const {spawn, execFile} = require('child_process');
const {parseCapture, systemOfPlace} = require('./parse');

// Region read from the game window's top-right corner, in pixels. The overlay block is about 650 x 300.
const REGION = {width: 720, height: 320, scale: 3, threshold: 0};
const IDLE_STOP_MS = 3 * 60000;
const KEY_FIELDS = ['serverFps', 'server', 'playersShard', 'playersServer', 'pingMs'];

const toMs = (t) => Date.parse(t.endsWith('Z') ? t : `${t}Z`);
// Digit pairs the OCR confuses in the overlay's font.
const CONFUSED = ['68', '38', '56', '08', '17', '06'];

// Checks a reading against the ones just before it.
// - OCR sometimes drops, cuts off or swaps a digit of the server name (game-177 read as game-77, game-119 as
//   game-1, game-68 as game-66). A "new" server that close to the previous one, seconds later, is the previous
//   one, unless the two readings with a server name before this one already saw the same new name.
// - Player counts don't jump several-fold within minutes (2 for a server, 10 for the shard), and ping doesn't
//   drop to a third of what it was in the last 2 minutes (it can't beat the distance); such a number is a misread.
function fixWithPrevious(r, readings) {
  const named = [];
  for (let i = readings.length - 1; i >= 0 && named.length < 2 && toMs(r.t) - toMs(readings[i].t) <= 60000; i -= 1) if (readings[i].server) named.push(readings[i]);
  const prev = named[0];
  const seenTwice = named.length === 2 && named.every((x) => x.serverRead === r.server);
  if (prev && r.server && r.server !== prev.server && !seenTwice && !(prev.shard && r.shard && prev.shard !== r.shard)) {
    const a = prev.server.slice(5);
    const b = r.server.slice(5);
    const dropped = (b.length === a.length - 1 && [...a].some((_, i) => a.slice(0, i) + a.slice(i + 1) === b)) || (b.length < a.length && a.startsWith(b));
    // Only digits the OCR mixes up: servers are numbered in sequence, so game-68 handing you to game-69 is real.
    const diff = [...a].map((c, i) => [c, b[i]]).filter(([c, d]) => c !== d);
    const swapped = b.length === a.length && diff.length === 1 && CONFUSED.includes([...diff[0]].sort().join(''));
    if (dropped || swapped) {
      r.serverRead = r.server;
      r.server = prev.server;
    }
  }
  const recent = (k, same, windowMs) => {
    for (let i = readings.length - 1; i >= 0; i -= 1) {
      const x = readings[i];
      if (toMs(r.t) - toMs(x.t) > windowMs) return null;
      if (x[k] != null && same(x)) return x[k];
    }
    return null;
  };
  const jumped = (v, p, slack) => v != null && p != null && Math.abs(v - p) > slack && (v > p * 3 || p > v * 3);
  if (jumped(r.playersServer, recent('playersServer', (x) => x.server === r.server, 120000), 10)) delete r.playersServer;
  if (jumped(r.playersShard, recent('playersShard', (x) => x.shard === r.shard, 600000), 50)) delete r.playersShard;
  // Memory doesn't grow or shrink several-fold within 2 minutes either; a dropped digit does.
  for (const k of ['vramMB', 'wsMB', 'commitMB']) if (jumped(r[k], recent(k, (x) => x.session === r.session, 120000), 500)) delete r[k];
  const pings = readings.filter((x) => x.pingMs != null && x.shard === r.shard && toMs(r.t) - toMs(x.t) <= 120000).map((x) => x.pingMs).sort((a, b) => a - b);
  if (r.pingMs != null && pings.length >= 3 && r.pingMs < pings[pings.length >> 1] / 3) delete r.pingMs;
}

// Where you are: the overlay's "Current player location" when it was readable, else whichever is newer of the
// last location the overlay showed (within 2 minutes) and the last place Game.log saw you open an inventory.
// Neither counts if it is from before you moved to another game server (`movedAt`): you have left that place.
function bestLocation(t, parsed, lastSeen, ctx, movedAt) {
  if (parsed.location) return parsed.location;
  const fromOverlay = lastSeen && toMs(t) - toMs(lastSeen.t) <= 120000 ? lastSeen : null;
  const fromLog = ctx.location ? {t: ctx.locationAt || '', name: ctx.location} : null;
  const best = [fromOverlay, fromLog].filter((x) => x && (!movedAt || x.t >= movedAt)).sort((a, b) => (a.t < b.t ? 1 : -1))[0];
  return best ? best.name : null;
}

// Readings saved up to 0.3.3 took a half-read "jumppoint_nyx_castra" for a star system called Castra, and stayed
// there until the overlay named another. They were in Nyx, or in Stanton after a jump tunnel (see jumpOf in parse.js).
function fixCastra(readings) {
  let session = null;
  let real = 'Nyx';
  for (const r of readings) {
    if (r.session !== session) [session, real] = [r.session, 'Nyx'];
    if (r.system === 'Castra') {
      if (r.systemSeen) real = 'Nyx';
      r.system = real;
    }
    if (/^Castra/.test(r.body || '')) for (const k of ['body', 'local']) delete r[k];
    if (r.jumpTo === 'Castra') {
      r.jumpTo = 'Stanton';
      real = 'Stanton';
    }
  }
  return readings;
}

function gameRunning() {
  return new Promise((resolve) => {
    execFile('tasklist.exe', ['/FI', 'IMAGENAME eq StarCitizen.exe', '/NH', '/FO', 'CSV'], {windowsHide: true, timeout: 10000},
      (err, stdout) => resolve(!err && /StarCitizen\.exe/i.test(stdout)));
  });
}

// What the Live tab says while telemetry delivers and the overlay can't be read. Telemetry comes straight from the
// game, so it goes on when the game isn't in front; only what the overlay alone has is missing.
function telemetryOnly({why, message}) {
  const text = {
    background: 'Reading telemetry while the game is in the background. Player counts, server name and position need it in front',
    minimized: 'Reading telemetry while the game is minimized. Player counts, server name and position need it in front',
    hidden: "Reading the game's telemetry. For player counts, server name and position, type r_displayinfo 3 in the game console (~)",
    off: "Reading the game's telemetry. Player counts, server name and position need the overlay, which is switched off here",
  };
  return text[why] || `Reading the game's telemetry. ${message}`;
}

class OverlayMonitor {
  constructor({dataDir, readerScript, getContext, getSettings, telemetry = null}) {
    this.dir = path.join(dataDir, 'overlay');
    fs.mkdirSync(this.dir, {recursive: true});
    this.readerScript = readerScript;
    this.getContext = getContext;
    this.getSettings = getSettings;
    this.telemetry = telemetry;
    this.status = {state: 'starting', message: 'Starting', at: null};
    this.readings = this.load();
    this.proc = null;
    this.pending = null;
    this.lastGameSeen = 0;
    this.timer = null;
    this.busy = false;
    this.lastOverlayLocation = null;
    this.lastServer = null;
    this.movedAt = null;
  }

  // Keeps the last 60 days in memory; older readings stay on disk.
  load() {
    const cutoff = new Date(Date.now() - 60 * 86400000).toISOString();
    const out = [];
    for (const f of fs.readdirSync(this.dir).filter((n) => /^readings-\d{4}-\d{2}\.jsonl$/.test(n)).sort()) {
      for (const line of fs.readFileSync(path.join(this.dir, f), 'utf8').split('\n')) {
        if (!line) continue;
        try {
          const r = JSON.parse(line);
          if (r.t >= cutoff) out.push(r);
        } catch (e) {
          // a half-written line from a crash; skip it
        }
      }
    }
    return fixCastra(out);
  }

  // The overlay names the star system only near a planet, moon, Lagrange or jump point, or at a station whose
  // zone carries it (`systemSeen`). In between it's whichever is newer: the last system the overlay named this
  // session (after a jump tunnel, the one it leads to), or Game.log's (see LiveSession.context).
  systemOf(r, ctx) {
    if (r.system) {
      r.systemSeen = true;
      return r.system;
    }
    let seen = null;
    for (let i = this.readings.length - 1; i >= 0; i -= 1) {
      const x = this.readings[i];
      if (x.session !== r.session) break;
      if (x.systemSeen) {
        seen = {t: x.t, system: x.jumpTo || x.system};
        break;
      }
    }
    const log = ctx.system ? {t: (ctx.systemAt || '').slice(0, 19), system: ctx.system} : null;
    const best = [seen, log].filter(Boolean).sort((a, b) => (a.t < b.t ? 1 : -1))[0];
    return best ? best.system : null;
  }

  save(r) {
    this.readings.push(r);
    fs.appendFileSync(path.join(this.dir, `readings-${r.t.slice(0, 7)}.jsonl`), `${JSON.stringify(r)}\n`);
  }

  start() {
    const loop = async () => {
      await this.tick().catch((err) => this.setStatus('error', `Overlay reading failed: ${err.message}`));
      const {intervalSec} = this.getSettings();
      this.timer = setTimeout(loop, Math.max(5, intervalSec) * 1000);
    };
    loop();
  }

  setStatus(state, message) {
    this.status = {state, message, at: new Date().toISOString()};
  }

  startReader() {
    const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.readerScript], {windowsHide: true});
    const rl = readline.createInterface({input: proc.stdout});
    rl.on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (e) {
        return;
      }
      if (msg.ready) return;
      const p = this.pending;
      this.pending = null;
      if (p) p.resolve(msg);
    });
    proc.stderr.on('data', (d) => console.error(`overlay reader: ${String(d).trim()}`));
    proc.on('exit', () => {
      if (this.proc === proc) this.proc = null;
      if (this.pending) this.pending.resolve({error: 'reader stopped'});
      this.pending = null;
    });
    this.proc = proc;
  }

  stopReader() {
    if (!this.proc) return;
    try {
      this.proc.stdin.write('quit\n');
    } catch (e) {
      // already gone
    }
    const p = this.proc;
    setTimeout(() => p.kill(), 2000);
    this.proc = null;
  }

  ask(cmd, timeoutMs = 15000) {
    return new Promise((resolve) => {
      this.pending = {resolve};
      setTimeout(() => {
        if (this.pending && this.pending.resolve === resolve) {
          this.pending = null;
          resolve({error: 'timed out'});
        }
      }, timeoutMs);
      this.proc.stdin.write(`${cmd}\n`);
    });
  }

  // Diagnosis mode: keep the recognized text and the captured corner of reads that missed fields (at most 200 a day).
  async keepForDiagnosis(reading, lines, missing) {
    const dir = path.join(this.dir, 'diagnosis');
    fs.mkdirSync(dir, {recursive: true});
    const day = reading.t.slice(0, 10);
    const index = path.join(dir, `${day}.jsonl`);
    let count = 0;
    try {
      count = fs.readFileSync(index, 'utf8').split('\n').filter(Boolean).length;
    } catch (e) {
      // first one today
    }
    if (count >= 200) return;
    const image = `${reading.t.replace(/[:]/g, '-')}.png`;
    await this.ask(`save ${path.join(dir, image)}`);
    fs.appendFileSync(index, `${JSON.stringify({t: reading.t, missing, image, lines})}\n`);
  }

  // One look at the overlay: {parsed, lines, cpuMs} when it could be read, else {state, message, why} saying why not.
  // `have` lists the fields telemetry already delivers, which aren't worth another look at the capture.
  async readOverlay(have) {
    if (!this.proc) this.startReader();
    const res = await this.ask(`read ${REGION.width} ${REGION.height} ${REGION.scale} ${REGION.threshold}`);
    if (res.error) return {state: 'error', message: `Overlay reading failed: ${res.error}`};
    if (!res.game) return {state: 'no-game', message: 'Star Citizen is not running'};
    if (res.minimized) return {state: 'paused', why: 'minimized', message: 'Overlay reading is paused while Star Citizen is minimized'};
    // Behind another window the corner shows that window instead of the game.
    if (!res.foreground) return {state: 'paused', why: 'background', message: 'Overlay reading is paused while Star Citizen is in the background'};
    let extraCpu = 0;
    const again = async (threshold) => {
      const more = await this.ask(`again ${REGION.scale} ${threshold}`);
      extraCpu += more.cpuMs || 0;
      return more.error ? null : more.lines || [];
    };
    const lines = res.lines || [];
    const parsed = await parseCapture(lines, again, have);
    if (!parsed.ok) {
      if (this.getSettings().debug && lines.length) await this.keepForDiagnosis({t: new Date().toISOString().slice(0, 19)}, lines, KEY_FIELDS);
      return {state: 'no-overlay', why: 'hidden', message: 'The overlay is not on screen. In the game console (~) type r_displayinfo 3'};
    }
    return {parsed, lines, cpuMs: res.cpuMs + extraCpu};
  }

  // Puts a reading together from the overlay (`parsed`), telemetry (`live`), or both, and saves it.
  record(t, parsed, live, cpuMs) {
    const ctx = this.getContext() || {};
    const reading = {
      t,
      ...parsed,
      shard: ctx.shard || (parsed && parsed.shard) || null,
      overlayShard: (parsed && parsed.shard) || null,
      session: ctx.session || null,
      env: ctx.env || null,
    };
    if (cpuMs != null) reading.cpuMs = cpuMs;
    delete reading.ok;
    // These checks catch misread digits; telemetry's exact numbers go in after them.
    fixWithPrevious(reading, this.readings);
    const place = live && live.location;
    if (live) {
      const {location, systemPlace, ...exact} = live;
      // The fps range belongs to the fps it came with.
      if (exact.serverFps != null) for (const k of ['serverFpsMin', 'serverFpsMax']) delete reading[k];
      Object.assign(reading, exact, {telemetry: true});
      if (!reading.system) reading.system = systemOfPlace(systemPlace) || undefined;
    }
    const before = this.lastServer;
    if (reading.server) {
      if (before && before.server !== reading.server && toMs(t) - toMs(before.t) <= 5 * 60000) this.movedAt = t;
      this.lastServer = {t, server: reading.server};
    }
    // `place` is what the overlay's location line said this time; `location` may come from telemetry, from earlier
    // or from Game.log.
    const seen = parsed && parsed.location;
    if (seen) reading.place = seen;
    reading.location = place || bestLocation(t, parsed || {}, this.lastOverlayLocation, ctx, this.movedAt);
    if (place || seen) this.lastOverlayLocation = {t, name: place || seen};
    reading.system = this.systemOf(reading, ctx);
    this.save(reading);
    return reading;
  }

  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const {enabled} = this.getSettings();
      const tel = this.telemetry && this.telemetry.usable ? this.telemetry : null;
      if (!enabled) this.stopReader();
      if (!enabled && !tel) return this.setStatus('off', 'Overlay reading is switched off');
      if (!(await gameRunning())) {
        if (this.proc && Date.now() - this.lastGameSeen > IDLE_STOP_MS) this.stopReader();
        if (tel) tel.close();
        return this.setStatus('no-game', 'Star Citizen is not running');
      }
      this.lastGameSeen = Date.now();
      if (tel) await tel.ensure();
      const early = tel && tel.reading();
      const have = early ? KEY_FIELDS.concat('clientFps').filter((k) => early[k] != null) : [];
      const look = enabled ? await this.readOverlay(have) : {state: 'off', why: 'off', message: 'Overlay reading is switched off'};
      if (look.state === 'no-game') return this.setStatus(look.state, look.message);
      // Reading the overlay takes a moment; take telemetry's numbers from the same time if a newer frame came in.
      const live = (tel && tel.reading()) || early;
      if (!look.parsed && !live) {
        // Not 'off': in the menu or on a loading screen telemetry has nothing yet, but the app should stay for it.
        if (!enabled) return this.setStatus('paused', 'Waiting for server figures from telemetry. Overlay reading is switched off');
        return this.setStatus(look.state, look.message);
      }
      const reading = this.record(new Date().toISOString().slice(0, 19), look.parsed, live, look.cpuMs);
      const missing = KEY_FIELDS.filter((k) => reading[k] == null);
      if (look.parsed && missing.length && this.getSettings().debug) await this.keepForDiagnosis(reading, look.lines, missing);
      if (!look.parsed) return this.setStatus('reading', telemetryOnly(look));
      return this.setStatus('reading', live ? "Reading the game's telemetry and the overlay" : 'Reading the overlay');
    } finally {
      this.busy = false;
    }
  }
}

module.exports = {OverlayMonitor, telemetryOnly, REGION, fixWithPrevious, bestLocation, fixCastra};
