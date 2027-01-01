'use strict';
// Numbers the OCR got wrong, found with hindsight. One wrong digit turns 551 players into 951, and a lost one turns
// 176 into 76; the readings before and after show it. Saved readings keep what was read, so nothing is lost if this
// is ever too strict.

const WINDOW_MS = 5 * 60000;
const SIDE = 5;
const toMs = (t) => Date.parse(t.endsWith('Z') ? t : `${t}Z`);

// How far a value may lie outside what came before and after it: a share of that, and at least `slack`.
// Memory does drop and fill up again (loading, the game minimized), so there a neighbor that agrees is enough to
// believe a value, and only one that leaves a level and comes back to it is a misread. Player counts are misread the
// same way several times in a row.
// The number of players on a game server is only compared with readings on the same server, when its name was read.
const FIELDS = {
  playersShard: {share: 0.05, slack: 15, same: (a, b) => a.shard === b.shard},
  playersServer: {share: 0.25, slack: 8, same: (a, b) => !a.server || (a.shard === b.shard && a.server === b.server)},
  wsMB: {share: 0.15, slack: 1500, same: (a, b) => a.session === b.session, steady: false},
  commitMB: {share: 0.08, slack: 1500, same: (a, b) => a.session === b.session, steady: false},
  // Telemetry's figure is exact.
  vramMB: {share: 0.15, slack: 1500, same: (a, b) => a.session === b.session, steady: false, skip: (r) => r.telemetry},
};

const middle = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

// Whether list[i][k] is a misread. `at` holds the readings' times.
function isMisread(list, at, i, k) {
  const {share, slack, same, steady = true, skip} = FIELDS[k];
  const r = list[i];
  if (skip && skip(r)) return false;
  const side = (step) => {
    const found = [];
    for (let n = i + step; n >= 0 && n < list.length && found.length < SIDE && Math.abs(at[n] - at[i]) <= WINDOW_MS; n += step) {
      if (list[n][k] != null && same(r, list[n])) found.push(list[n][k]);
    }
    return found;
  };
  const room = (v) => Math.max(slack, share * v);
  const before = side(-1);
  const after = side(1);
  if (!before.length && !after.length) return false;
  // A session's first memory figure is low: the game is still loading.
  if (!steady && !before.length) return false;
  const agrees = (v) => v != null && Math.abs(v - r[k]) <= room(v);
  if (!steady && (agrees(before[0]) || agrees(after[0]))) return false;
  // With one side only (the newest reading, or a session's first) the value is held back while it stands apart from
  // readings that agree with each other. The next reading settles it.
  const known = [before, after].filter((s) => s.length);
  if (known.length === 1 && (known[0].length < 3 || agrees(known[0][0]) || known[0].filter((v) => Math.abs(v - middle(known[0])) > room(v)).length > 1)) return false;
  const levels = known.map(middle);
  const low = Math.min(...levels);
  const high = Math.max(...levels);
  if (!steady && high - low > room(low)) return false;
  return r[k] < low - room(low) || r[k] > high + room(high);
}

// The readings (in order of time) without the numbers that stand apart from those around them.
function withoutMisreads(readings) {
  const at = readings.map((r) => toMs(r.t));
  return readings.map((r, i) => {
    const wrong = Object.keys(FIELDS).filter((k) => r[k] != null && isMisread(readings, at, i, k));
    if (!wrong.length) return r;
    const copy = {...r};
    for (const k of wrong) delete copy[k];
    return copy;
  });
}

// Up to version 0.4.0 the reserved memory could be taken for the memory in RAM: OCR skipped the middle of "Working
// Set (OS): 21.93 GiB Committed (OS): 37.36 GiB" (see parse.js). In 14,000 readings where it didn't, RAM stayed 19%
// or more below the reserved memory.
function fixSwappedMemory(readings) {
  const last = new Map();
  const near = new Map();
  const note = (r, i) => {
    if (r.commitMB != null) last.set(r.session, r.commitMB);
    if (last.has(r.session)) (near.get(i) || near.set(i, []).get(i)).push(last.get(r.session));
  };
  readings.forEach(note);
  last.clear();
  for (let i = readings.length - 1; i >= 0; i -= 1) note(readings[i], i);
  readings.forEach((r, i) => {
    if (r.wsMB == null || !(near.get(i) || []).some((v) => Math.abs(r.wsMB - v) <= 0.015 * v)) return;
    if (r.commitMB == null) r.commitMB = r.wsMB;
    delete r.wsMB;
  });
  return readings;
}

module.exports = {withoutMisreads, fixSwappedMemory};
