'use strict';
// Crash recorder: keeps the last minute of telemetry while you play, so a crash leaves behind what led up to it.
// Each session has one file in recordings/, rewritten every few seconds in case the whole PC goes down. Whether it
// was a crash is up to Game.log: after a normal quit the file is deleted.

const fs = require('fs');
const path = require('path');

const WINDOW_MS = 60000;
// The game refreshes its figures once a second.
const LOOK_MS = 500;
const SAVE_MS = 10000;
// No new figures for this long: a crash, a freeze, a quit, or the main menu.
const QUIET_MS = 3000;
const RETRY_MS = 5000;

const stamp = (ms) => new Date(ms).toISOString().slice(0, 23);
const toMs = (t) => Date.parse(`${t}Z`);

class CrashRecorder {
  // getContext() names the session being played (LiveSession.context), refreshLog() reads Game.log again, and
  // endedWell(session) says whether the log shows a normal quit.
  constructor({dataDir, telemetry, getContext, refreshLog, endedWell}) {
    this.dir = path.join(dataDir, 'recordings');
    fs.mkdirSync(this.dir, {recursive: true});
    Object.assign(this, {telemetry, getContext, refreshLog, endedWell});
    this.samples = [];
    this.lastKey = null;
    this.lastAt = 0;
    this.savedAt = 0;
    this.unsaved = false;
    this.connection = 0;
    this.connectedAt = null;
    this.logRead = false;
    this.session = null;
    this.previous = null;
    this.triedAt = 0;
    this.timer = null;
    this.saved = this.load();
  }

  fileOf(session) {
    return path.join(this.dir, `${session.replace(/[^\w-]/g, '_')}.json`);
  }

  load() {
    const out = new Map();
    for (const f of fs.readdirSync(this.dir).filter((n) => n.endsWith('.json'))) {
      try {
        const {session, env, end} = JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8'));
        if (session && this.fileOf(session) === path.join(this.dir, f)) out.set(session, {session, env, end});
      } catch (e) {
        console.error(`recording ${f} is unreadable`);
      }
    }
    return out;
  }

  list() {
    return [...this.saved.values()].sort((a, b) => (a.end < b.end ? 1 : -1));
  }

  get(session) {
    if (!this.saved.has(session)) return null;
    try {
      return JSON.parse(fs.readFileSync(this.fileOf(session), 'utf8'));
    } catch (e) {
      return null;
    }
  }

  drop(session) {
    if (!this.saved.delete(session)) return;
    fs.rmSync(this.fileOf(session), {force: true});
  }

  // Sessions that turned out to have ended normally, once all logs have been read.
  prune() {
    for (const session of [...this.saved.keys()]) if (this.endedWell(session)) this.drop(session);
  }

  start() {
    this.timer = setInterval(() => {
      try {
        this.look();
      } catch (err) {
        console.error('crash recorder', err.message);
      }
    }, LOOK_MS);
  }

  stop() {
    clearInterval(this.timer);
  }

  look(now = Date.now()) {
    // The connection is opened on the overlay's schedule, up to two minutes apart; after a drop don't wait for that.
    if (this.telemetry.status.state === 'lost' && now - this.triedAt >= RETRY_MS) {
      this.triedAt = now;
      this.telemetry.ensure(0);
    }
    const sample = this.telemetry.sample();
    if (sample) this.add(sample, now);
    if (!this.samples.length) return;
    const quiet = now - this.lastAt >= QUIET_MS;
    if (this.unsaved && (quiet || now - this.savedAt >= SAVE_MS)) this.save(now);
    if (quiet && this.session && this.endedWell(this.session)) {
      this.drop(this.session);
      this.samples = [];
      this.unsaved = false;
    }
  }

  add(sample, now) {
    if (this.telemetry.connection !== this.connection) this.connected(now);
    // A frozen game can keep sending its last figures. They'd push out the seconds that led up to the freeze.
    const key = JSON.stringify(sample);
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.lastAt = now;
    this.unsaved = true;
    this.samples.push({t: stamp(now), ...sample});
    while (toMs(this.samples[0].t) < now - WINDOW_MS) this.samples.shift();
  }

  // A new connection can belong to a new game session while the log reader still holds the last one, so nothing is
  // saved until Game.log has been read again.
  connected(now) {
    const {connection} = this.telemetry;
    this.connection = connection;
    this.connectedAt = now;
    this.previous = this.session || this.previous;
    this.session = null;
    this.logRead = false;
    this.refreshLog().catch(() => {}).then(() => {
      if (this.connection === connection) this.logRead = true;
    });
  }

  save(now) {
    if (!this.logRead) return;
    // There is no context once the log shows the crash; the session is known by then.
    const ctx = this.getContext();
    if (ctx && ctx.session !== this.session) {
      // A session goes by its start time until the log has its id.
      if (this.session) this.drop(this.session);
      else if (ctx.session !== this.previous) this.samples = this.samples.filter((s) => toMs(s.t) >= this.connectedAt);
      this.session = ctx.session;
      this.env = ctx.env;
    }
    if (!this.session || !this.samples.length) return;
    this.savedAt = now;
    this.unsaved = false;
    const info = {session: this.session, env: this.env, end: this.samples[this.samples.length - 1].t};
    const file = this.fileOf(this.session);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({...info, samples: this.samples}));
    fs.renameSync(`${file}.tmp`, file);
    this.saved.set(this.session, info);
  }
}

module.exports = {CrashRecorder};
