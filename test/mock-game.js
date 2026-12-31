'use strict';
// A stand-in for the game's telemetry service, and frames to send from it.

const http2 = require('node:http2');

// ---------- a small Protocol Buffers writer
const varint = (n) => {
  const out = [];
  let v = n;
  while (v > 127) {
    out.push((v % 128) + 128);
    v = Math.floor(v / 128);
  }
  return Buffer.from([...out, v]);
};
const int = (field, v) => Buffer.concat([varint(field * 8), varint(v)]);
const float = (field, v) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v);
  return Buffer.concat([varint(field * 8 + 5), b]);
};
const bytes = (field, body) => Buffer.concat([varint(field * 8 + 2), varint(body.length), body]);
const text = (field, s) => bytes(field, Buffer.from(s));
const msg = (field, ...parts) => bytes(field, Buffer.concat(parts));

const place = (id, name) => msg(1, text(1, id), text(2, name));
const actor = (...places) => msg(6,
  msg(1, float(7, 62)), // vitals: skipped
  msg(2, int(4, 123456), text(9, 'SomePilot'), msg(6, ...places)));
const debug = ({hitches = 0, loss = 0} = {}) => msg(5,
  float(1, 95.21), float(2, 10.5), float(3, 10.41), float(4, 1.2), float(5, 10.2),
  msg(6, int(1, 15155), int(2, 31419)),
  msg(7, float(1, 105.15), ...(loss ? [float(2, loss)] : []), int(3, 443953), int(4, 85927)),
  msg(8, float(1, 29.94), float(2, 30.82), float(3, 37.29), ...(hitches ? [int(4, hitches)] : [])),
  text(10, 'pub_use1b_13459838_140'));
const frame = (sequence, game, ...rest) => Buffer.concat([msg(1, int(1, sequence), int(2, 1798752638668)), ...rest, msg(9, ...game)]);
const inGame = (sequence, opts) => frame(sequence, [int(1, 3), debug(opts)],
  actor(place('NyxSolarSystem', 'Nyx System'), place('NyxStar', 'Nyx'), place('AsteroidClusterBase_Nyx_Social_Keeger_002', "People's Service Station Delta")));
const wire = (body) => {
  const h = Buffer.alloc(5);
  h.writeUInt32BE(body.length, 1);
  return Buffer.concat([h, body]);
};

const PASS = 'test-only-passphrase';
async function game(t, onStream) {
  const calls = [];
  const sessions = new Set();
  const server = http2.createServer();
  server.on('session', (s) => { sessions.add(s); s.on('error', () => {}); });
  server.on('stream', (stream, headers) => {
    calls.push(headers[':path']);
    stream.on('error', () => {});
    if (headers.authorization !== `Bearer ${PASS}`) return stream.respond({':status': 200, 'grpc-status': '16'}, {endStream: true});
    stream.respond({':status': 200, 'content-type': 'application/grpc'});
    return onStream(stream);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    for (const s of sessions) s.destroy();
    server.close();
  });
  return {port: server.address().port, calls};
}

module.exports = {msg, int, float, place, actor, debug, frame, inGame, wire, game, PASS};
