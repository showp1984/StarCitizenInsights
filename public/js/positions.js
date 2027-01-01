// Which of the positions read off the overlay are right. OCR gets one in ten or so wrong: a minus sign lost or added,
// a digit wrong or missing, or the first of the three numbers gone, so that the others move up a place. Parked, it
// can make the same mistake many times in a row. So the whole session is looked at: of all ways to pick one position
// (or none) per reading, the one that counts most readings and needs the fewest leaps wins.
// Vectors are [x, y, z] in km; z is null where it couldn't be read.

const size = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
const dist = (a, b) => size(a[0] - b[0], a[1] - b[1], a[2] == null || b[2] == null ? 0 : a[2] - b[2]);

// As far as you get without quantum travel (ships top out around 1.5 km/s), plus some slack for the last digits.
const flown = (dt) => 30 + 2.5 * dt;
// How much a coordinate may change for two positions to be the same place, one of them misread.
const still = (dt) => 10 + 2 * dt;
// The fastest quantum trip in two months of readings was an Idris at 1.07 million km/s.
const QUANTUM = 1.1e6;
const LONG_MS = 10 * 60000;
const LOOK_BACK = 30;
const NEAR_MS = 3 * 60000;
// What a step costs, in readings: a quantum trip, a leap nothing but a respawn explains, and one that looks like a
// misread of the place before it.
const TRIP = 0.6;
const LEAP = 5;
const MISREAD = 25;

// How a number of this size (b) comes out when OCR gets one digit wrong, or loses one or all the leading ones: the
// version closest to `a` within `slack`, or null. Only digits that stand for far more than `slack` count.
function garbled(b, a, slack) {
  const off = Math.abs(b - a);
  const unit = 10 ** Math.floor(Math.log10(off + slack));
  const digit = Math.round(off / unit) * unit;
  if (unit >= 10 * slack && Math.abs(off - digit) <= Math.max(slack, unit / 1000)) return a < b ? b - digit : b + digit;
  for (let m = 1000; m <= b; m *= 10) {
    if (m < 10 * slack) continue;
    const low = b % m;
    if (Math.abs(low - a) <= slack) return low;
    const without = Math.floor(b / (10 * m)) * m + low;
    if (Math.abs(without - a) <= slack) return without;
  }
  return null;
}

// v as it reads when wrong signs and digits are put right so that it fits n, or null when that doesn't make them the
// same place.
function asIn(v, n, slack) {
  const out = [v[0], v[1], v[2]];
  let room = slack;
  let fixed = false;
  for (let k = 0; k < 3; k += 1) {
    if (v[k] == null || n[k] == null || Math.abs(n[k] - v[k]) <= slack) continue;
    const [a, b] = [Math.abs(v[k]), Math.abs(n[k])];
    const read = Math.abs(a - b) <= slack ? b : garbled(b, a, slack);
    if (read == null || Math.abs(n[k] - v[k]) < 10 * slack) {
      out[k] = null;
      continue;
    }
    out[k] = Math.sign(n[k]) * (a + b - read);
    // You may have moved on a little where the mistake is millions of km.
    room = Math.max(room, Math.abs(b - read) / 1000);
    fixed = true;
  }
  if (!fixed) return null;
  for (let k = 0; k < 3; k += 1) {
    if (v[k] == null || n[k] == null) continue;
    if (out[k] == null) out[k] = v[k];
    if (Math.abs(out[k] - n[k]) > room) return null;
  }
  return out;
}

// Whether two positions read one after the other are the same place, one of them misread. Besides signs and digits
// that's a first number gone missing, and one coordinate far off while another one hasn't moved.
function looksMisread(a, b, slack) {
  if (asIn(a, b, slack) || asIn(b, a, slack)) return true;
  const same = (x, y) => x != null && y != null && Math.abs(Math.abs(x) - Math.abs(y)) <= slack;
  const sameEnd = (x, y) => slack < 100 && Math.abs(((Math.abs(x) - Math.abs(y) + 500) % 1000 + 1000) % 1000 - 500) <= slack;
  const movedUp = (u, v) => u[2] == null && Math.abs(v[1]) > 1000 && 
    (same(u[0], v[1]) ? v[2] == null || same(u[1], v[2]) : same(u[1], v[2]) && (sameEnd(u[0], v[1]) || garbled(Math.abs(v[1]), Math.abs(u[0]), slack) != null));
  if (movedUp(a, b) || movedUp(b, a)) return true;
  const stuck = (k, o) => Math.abs(a[k]) > 1000 && Math.abs(a[k] - b[k]) <= slack && Math.abs(a[o] - b[o]) > Math.max(5000, 250 * slack);
  return stuck(0, 1) || stuck(1, 0);
}

// (`z`: the last height known at a.)
function step(a, b, dt, z) {
  const d = dist(a, b);
  const slack = still(Math.min(dt, LONG_MS / 1000));
  if (d <= flown(dt)) return a[2] == null && z != null && b[2] != null && asIn([a[0], a[1], z], b, slack) ? MISREAD : 0;
  if (looksMisread(a, b, slack)) return MISREAD;
  return d <= QUANTUM * (dt + 2) || dt * 1000 > LONG_MS ? TRIP : LEAP;
}

// During quantum travel you move in a straight line: a reading between two good ones lies on the line between them.
function onLine(c, a, b) {
  const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] == null || q[2] == null ? 0 : p[2] - q[2]];
  const ab = sub(b, a);
  const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
  if (!l2) return false;
  const ac = sub(c, a);
  const u = (ac[0] * ab[0] + ac[1] * ab[1] + ac[2] * ab[2]) / l2;
  if (u < -0.05 || u > 1.05) return false;
  return size(ac[0] - u * ab[0], ac[1] - u * ab[1], ac[2] - u * ab[2]) <= 50 + 0.03 * Math.sqrt(l2);
}

// points: {at (ms), cands: [vector...], sure (both copies on the overlay read the same)}, in order of time. Each gets
// `v`, the position that counts, or null. `fits(point, vector)` says whether something else you know agrees with it.
export function trust(points, fits = () => false) {
  const n = points.length;
  const options = points.map((p, i) => {
    const list = [];
    const add = (v, weight) => {
      if (!list.some((o) => o.v.every((x, k) => x === v[k]))) list.push({v, w: weight + (fits(p, v) ? 1 : 0), i, best: 0, from: null, z: v[2]});
    };
    for (const v of p.cands) {
      const weight = v[2] == null ? 0.4 : p.sure ? 1.5 : 1;
      add(v, weight);
      // What it would be if it's the readings around it that are right.
      for (const dir of [-1, 1]) {
        for (let j = i + dir; j >= 0 && j < n && Math.abs(j - i) <= 6 && Math.abs(points[j].at - p.at) <= NEAR_MS; j += dir) {
          for (const o of points[j].cands) {
            const u = asIn(v, o, still(Math.abs(points[j].at - p.at) / 1000));
            if (u) add(u, 0.85 * weight);
          }
        }
      }
    }
    return list;
  });
  // The best way to get to each option; beyond the last readings, only to the best one there.
  let old = null;
  let top = null;
  for (let i = 0; i < n; i += 1) {
    if (i > LOOK_BACK) for (const o of options[i - LOOK_BACK - 1]) if (!old || o.best > old.best) old = o;
    for (const o of options[i]) {
      if (old && old.best > LEAP) [o.best, o.from] = [old.best - LEAP, old];
      for (let j = i - 1; j >= 0 && j >= i - LOOK_BACK; j -= 1) {
        for (const q of options[j]) {
          if (q.best <= o.best) continue;
          const score = q.best - step(q.v, o.v, (points[i].at - points[j].at) / 1000, q.z);
          if (score > o.best) [o.best, o.from] = [score, q];
        }
      }
      o.best += o.w;
      // (A height that couldn't be read is the one before it, so that a wrong one after it still shows.)
      if (o.z == null && o.from) o.z = o.from.z;
      if (!top || o.best > top.best) top = o;
    }
  }
  for (const p of points) p.v = null;
  const chain = [];
  for (let o = top; o; o = o.from) chain.unshift(o);
  // A position no other one is near only counts on the line of a quantum trip, or read the same twice with the time
  // to go there and on. The farthest off goes first: it may be what makes its neighbors look wrong.
  const close = (x, y) => Math.abs(points[x.i].at - points[y.i].at) <= NEAR_MS && dist(x.v, y.v) <= flown(Math.abs(points[x.i].at - points[y.i].at) / 1000);
  const detour = (k) => {
    const [x, o, y] = [chain[k - 1], chain[k], chain[k + 1]];
    if ((x && close(x, o)) || (y && close(o, y))) return 0;
    const sure = points[o.i].sure || fits(points[o.i], o.v);
    if (!x || !y) return sure ? 0 : Infinity;
    const ms = points[y.i].at - points[x.i].at;
    if (ms <= 2 * NEAR_MS && onLine(o.v, x.v, y.v)) return 0;
    const way = dist(x.v, o.v) + dist(o.v, y.v);
    return sure && way <= QUANTUM * (ms / 1000 - 20) ? 0 : way - dist(x.v, y.v) + 1e-9;
  };
  const off = chain.map((_, k) => detour(k));
  for (;;) {
    let worst = 0;
    off.forEach((d, k) => { if (d > off[worst]) worst = k; });
    if (!(off[worst] > 0)) break;
    chain.splice(worst, 1);
    off.splice(worst, 1);
    for (const k of [worst - 1, worst]) if (k >= 0 && k < chain.length) off[k] = detour(k);
  }
  for (const o of chain) points[o.i].v = o.v;
  // Before or after a leap (a respawn, say) the way to it can seem shorter without the last few readings.
  const counts = new Map(chain.map((o) => [o.i, o]));
  for (const dir of [1, -1]) {
    let last = null;
    for (let i = dir > 0 ? 0 : n - 1; i >= 0 && i < n; i += dir) {
      if (!counts.has(i) && last) {
        const o = options[i].find((x) => close(x, last));
        if (o) {
          counts.set(i, o);
          points[i].v = o.v;
        }
      }
      last = counts.get(i) || last;
    }
  }
}
