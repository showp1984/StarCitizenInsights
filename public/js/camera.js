// The Journey map's camera: {t, dist, yaw, pitch}, looking at t from dist km away. Yaw turns about the system's up axis;
// at a pitch of 90° it looks straight down.

const CLOSEST = 0.2;
const FARTHEST = 5e9;
// Planets up to this many px are dots to aim at, like the other markers; larger ones have ground you come down on.
const DOT = 12;

// The camera's directions in the world.
export function axes({yaw, pitch}) {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  return {right: [cy, sy, 0], up: [-sy * sp, cy * sp, cp], ahead: [-sy * cp, cy * cp, -sp]};
}

// How far away a disc's ground is where the pointer is, or its middle's distance beside the disc.
function groundDepth(o, mx, my, f) {
  if (!o.km) return o.depth;
  const ray = [mx / f, my / f, 1];
  const mid = [(o.mx * o.depth) / f, (o.my * o.depth) / f, o.depth];
  const a = ray[0] ** 2 + ray[1] ** 2 + 1;
  const b = ray[0] * mid[0] + ray[1] * mid[1] + mid[2];
  const c = mid[0] ** 2 + mid[1] ** 2 + mid[2] ** 2 - o.km ** 2;
  const root = b * b - a * c;
  return root >= 0 && c > 0 ? (b - Math.sqrt(root)) / a : o.depth;
}

// What the wheel zooms in on: the dot under the pointer (the one drawn on top), else the ground there, else the
// pointer's direction as far out as the nearest thing on screen. Things far behind what you look at don't count: a
// planet in the background would pull you away from the station in front of it.
function aim(cam, f, mx, my, things) {
  const seen = things.map((o) => ({...o, depth: groundDepth(o, mx, my, f), px: Math.hypot(o.mx - mx, o.my - my)}))
    .filter((o) => o.depth > 0 && o.depth < 5 * cam.dist);
  const under = seen.filter((o) => o.px <= o.r);
  const isGround = (o) => o.km && o.r > DOT;
  const ground = under.filter(isGround).sort((a, b) => a.depth - b.depth)[0];
  const layer = (o) => (o.px <= o.size ? o.layer : 0);
  const dot = under.filter((o) => !isGround(o) && !(ground && o.depth > ground.depth * 1.01)).sort((a, b) => layer(b) - layer(a) || a.px - b.px)[0];
  if (dot) return dot;
  if (ground) return {mx, my, depth: ground.depth};
  const next = seen.filter((o) => o.depth > 0.2 * cam.dist).sort((a, b) => (a.px - a.r) - (b.px - b.r))[0];
  return {mx, my, depth: next ? next.depth : cam.dist};
}

// The wheel: `scale` below 1 zooms in, above 1 out, and the spot under the pointer stays put. `mx` and `my` are px from
// the middle of the map (down is positive), `f` the focal length in px, `things` what's drawn: {mx, my, r (px), depth
// (km), km (radius, for planets, moons and the star), size and layer (for dots that cover others: how big in px, and
// the higher layer is on top)}. Returns the new {t, dist}.
export function zoom(cam, f, mx, my, scale, things) {
  const {right, up, ahead} = axes(cam);
  const at = scale < 1 ? aim(cam, f, mx, my, things) : {mx, my, depth: cam.dist};
  const dist = Math.max(Math.min(CLOSEST, at.depth), Math.min(FARTHEST, at.depth * scale));
  // The camera moves along the line to the spot, and from then on looks at things as far away as the spot is.
  const go = at.depth - dist;
  return {
    t: cam.t.map((v, i) => v - ahead[i] * cam.dist + ((right[i] * at.mx - up[i] * at.my) / f + ahead[i]) * go + ahead[i] * dist),
    dist,
  };
}

// The part of the line from a to b (px) that's in a w x h view, with `margin` px around it: {a, b, before}, where
// `before` is how many px were cut off ahead of it, or null when it misses the view. Zoomed in, a quantum trip runs
// for millions of km past the edge, and the browser works out every dash on the way.
export function cutToView(a, b, w, h, margin = 20) {
  const d = [b[0] - a[0], b[1] - a[1]];
  let [from, to] = [0, 1];
  for (const [k, size] of [[0, w], [1, h]]) {
    if (!d[k]) {
      if (a[k] < -margin || a[k] > size + margin) return null;
      continue;
    }
    const t = [(-margin - a[k]) / d[k], (size + margin - a[k]) / d[k]];
    from = Math.max(from, Math.min(...t));
    to = Math.min(to, Math.max(...t));
  }
  if (from > to) return null;
  const at = (t) => [a[0] + d[0] * t, a[1] + d[1] * t];
  return {a: from ? at(from) : a, b: to < 1 ? at(to) : b, before: from * Math.hypot(...d)};
}

// The part of a globe that's in view, as [[west, south], [east, north]] in degrees and a little larger than it is, for
// drawing its grid. `R` is the globe's radius in px, `mid` its middle on the w x h map, and `invert` gives the
// [longitude, latitude] shown at a spot on the map.
const WHOLE = [[-180, -90 + 1e-6], [180, 90 - 1e-6]];
export function globeInView(invert, R, mid, w, h, step) {
  const rad = Math.PI / 180;
  // The place at a spot, or the nearest one on the globe's rim.
  const place = (x, y) => {
    const [dx, dy] = [x - mid[0], y - mid[1]];
    const keep = Math.min(1, (R * (1 - 1e-9)) / (Math.hypot(dx, dy) || 1));
    return invert([mid[0] + dx * keep, mid[1] + dy * keep]);
  };
  const at = place(w / 2, h / 2);
  let reach = 0;
  for (let i = 0; i <= 8; i += 1) {
    for (let k = 0; k <= 8; k += 1) {
      const p = place((w * i) / 8, (h * k) / 8);
      const half = Math.sin(((p[1] - at[1]) * rad) / 2) ** 2 + Math.cos(p[1] * rad) * Math.cos(at[1] * rad) * Math.sin(((p[0] - at[0]) * rad) / 2) ** 2;
      reach = Math.max(reach, (2 * Math.asin(Math.min(1, Math.sqrt(half)))) / rad);
    }
  }
  reach = reach * 1.1 + step;
  if (!(reach < 80)) return WHOLE;
  const down = (v) => Math.floor(v / step) * step;
  const up = (v) => Math.ceil(v / step) * step;
  const [south, north] = [Math.max(WHOLE[0][1], down(at[1] - reach)), Math.min(WHOLE[1][1], up(at[1] + reach))];
  // Around a pole every meridian is in view.
  if (Math.abs(at[1]) + reach > 89) return [[-180, south], [180, north]];
  const side = Math.asin(Math.sin(reach * rad) / Math.cos(at[1] * rad)) / rad;
  return [[down(at[0] - side), south], [up(at[0] + side), north]];
}
