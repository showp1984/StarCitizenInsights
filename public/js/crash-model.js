// What a crash recording shows: the last minute second by second, and what stood out in it. No drawing here.

const SPAN = 60;
const toMs = (t) => Date.parse(`${t}Z`);

// How long before the log's last line the recording ends, in seconds. Telemetry can stop well before a crash, for
// example when it was switched off.
export const endsBefore = (recording, session) => Math.round((toMs(session.end) - toMs(recording.end)) / 1000);

// One row per second, from -60 to 0 (the last figures). The game refreshes its figures once a second, so a second
// takes the nearest sample; more than 1.5 s away counts as a gap and leaves the row without `sample`.
export function bySecond(samples) {
  if (!samples.length) return [];
  const end = toMs(samples[samples.length - 1].t);
  const at = samples.map((x) => (toMs(x.t) - end) / 1000);
  const first = Math.max(-SPAN, Math.round(at[0]));
  const rows = [];
  for (let s = first; s <= 0; s += 1) {
    let best = 0;
    for (let i = 1; i < at.length; i += 1) if (Math.abs(at[i] - s) < Math.abs(at[best] - s)) best = i;
    rows.push(Math.abs(at[best] - s) <= 1.5 ? {s, sample: samples[best]} : {s});
  }
  return rows;
}

const median = (vs) => {
  const v = vs.filter((x) => x != null).sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : null;
};
const gb = (mb) => (mb / 1024).toFixed(1);

// What changed during the recording, in the order it began: [{s, text}]. "Normal" is the middle value of the first
// third. Null when there's too little to compare. These are observations; none of them proves a cause.
export function signs(rows) {
  const got = rows.filter((r) => r.sample);
  if (got.length < 15) return null;
  const early = got.slice(0, Math.floor(got.length / 3)).map((r) => r.sample);
  const usual = (k) => median(early.map((x) => x[k]));
  const out = [];
  const add = (test, text) => {
    const hits = got.filter((r) => test(r.sample));
    if (hits.length) out.push({s: hits[0].s, text: text(hits.map((r) => r.sample))});
  };
  const most = (xs, k) => Math.max(...xs.map((x) => x[k] || 0));
  const least = (xs, k) => Math.min(...xs.map((x) => x[k]).filter((v) => v != null));

  add((x) => x.vramMB / x.vramTotalMB >= 0.95, (xs) => `VRAM nearly full: ${gb(most(xs, 'vramMB'))} of ${gb(xs[0].vramTotalMB)} GB`);
  const vram = usual('vramMB');
  if (vram) add((x) => x.vramMB >= vram + 1024, (xs) => `VRAM grew from ${gb(vram)} to ${gb(most(xs, 'vramMB'))} GB`);
  const frame = usual('frameMs');
  if (frame) {
    add((x) => x.frameMs >= frame * 2 && x.frameMs >= frame + 10, (xs) => {
      const worst = xs.reduce((a, x) => (x.frameMs > a.frameMs ? x : a));
      const parts = worst.mainMs != null && worst.gpuMs != null ? ` (CPU ${Math.round(worst.mainMs)} ms, GPU ${Math.round(worst.gpuMs)} ms)` : '';
      return `Your frames slowed from ${Math.round(frame)} to ${Math.round(worst.frameMs)} ms${parts}`;
    });
  }
  const server = usual('serverFps');
  if (server) add((x) => x.serverFps != null && x.serverFps <= server / 2, (xs) => `Server fps fell from ${Math.round(server)} to ${Math.round(least(xs, 'serverFps'))}`);
  add((x) => x.hitches > 0, () => 'The server hitched');
  const ping = usual('pingMs');
  if (ping) add((x) => x.pingMs >= ping * 2 && x.pingMs >= ping + 80, (xs) => `Ping rose from ${Math.round(ping)} to ${Math.round(most(xs, 'pingMs'))} ms`);
  add((x) => x.lossPct >= 2, (xs) => `Packet loss up to ${Math.round(most(xs, 'lossPct'))}%`);
  add((x) => x.screen === 'loading', () => 'A loading screen came up');
  return out.sort((a, b) => a.s - b.s);
}
