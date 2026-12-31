'use strict';
// Reads the parts of a Star Citizen telemetry frame the app uses (a Protocol Buffers message, schema
// sc.game.telemetry.v1). Everything else in a frame is skipped without being decoded: your handle, aUEC balance,
// vitals, contracts, ship and weapons.

// Field number -> [name, type]. A type is a scalar name, or another table for a nested message; `list` marks a
// field that can repeat.
const LOCATION_NAME = {1: ['id', 'string'], 2: ['name', 'string']};
const FRAME = {
  1: ['header', {1: ['sequence', 'int']}],
  6: ['actor', {2: ['state', {6: ['location', {1: ['hierarchy', LOCATION_NAME, 'list']}]}]}],
  9: ['game', {
    1: ['state', 'int'],
    5: ['debug', {
      1: ['fps', 'float'],
      2: ['frameMs', 'float'],
      3: ['mainMs', 'float'],
      5: ['gpuMs', 'float'],
      6: ['vram', {1: ['usedMB', 'int'], 2: ['budgetMB', 'int']}],
      7: ['net', {1: ['pingMs', 'float'], 2: ['lossPct', 'float'], 3: ['bpsIn', 'int'], 4: ['bpsOut', 'int']}],
      8: ['server', {1: ['fps', 'float'], 2: ['minFrameMs', 'float'], 3: ['maxFrameMs', 'float'], 4: ['hitches', 'int']}],
      10: ['shardId', 'string'],
    }],
  }],
};
const LOADING = 2;
const IN_GAME = 3;

function decode(buf, table) {
  const out = {};
  let p = 0;
  const need = (n) => {
    if (p + n > buf.length) throw new Error('telemetry frame is cut short');
  };
  const varint = () => {
    let v = 0;
    let scale = 1;
    for (let i = 0; i < 10; i += 1) {
      need(1);
      const byte = buf[p];
      p += 1;
      v += (byte & 127) * scale;
      if (byte < 128) return v;
      scale *= 128;
    }
    throw new Error('telemetry frame has a bad number');
  };
  while (p < buf.length) {
    const tag = varint();
    const wire = tag % 8;
    const [name, type, list] = table[Math.floor(tag / 8)] || [];
    let v;
    if (wire === 0) {
      v = varint();
      if (type !== 'int') continue;
    } else if (wire === 5) {
      need(4);
      v = buf.readFloatLE(p);
      p += 4;
      if (type !== 'float') continue;
    } else if (wire === 1) {
      need(8);
      p += 8;
      continue;
    } else if (wire === 2) {
      const n = varint();
      need(n);
      const part = buf.subarray(p, p + n);
      p += n;
      if (type === 'string') v = part.toString('utf8');
      else if (type && typeof type === 'object') v = decode(part, type);
      else continue;
    } else {
      throw new Error('telemetry frame has an unknown field type');
    }
    if (list) (out[name] ||= []).push(v);
    else out[name] = v;
  }
  return out;
}

const decodeFrame = (buf) => decode(buf, FRAME);

const round = (v, places = 1) => Math.round(v * 10 ** places) / 10 ** places;
const positive = (v) => Number.isFinite(v) && v > 0;
// The game's GPU timer sometimes reports days for one frame, mostly around GPU crashes.
const MAX_FRAME_MS = 60000;

// The innermost place with a game name like Game.log's (RR_P2_L4, Stanton1_Lorville,
// AsteroidClusterBase_Nyx_Social_Keeger_002). The outer levels are the system, its star, planets and moons.
function siteOf(hierarchy) {
  const last = hierarchy[hierarchy.length - 1];
  return last && last.id && (/_/.test(last.id) || last.id === 'GrimHEX') ? last : null;
}

// The figures below use the field names of a reading (see overlay/parse.js). A frame leaves out numbers that are 0, so
// packet loss and hitches missing from a block that is there mean none.
function clientFigures(debug) {
  const {vram} = debug;
  const out = {};
  if (positive(debug.fps)) out.clientFps = round(debug.fps);
  for (const k of ['frameMs', 'mainMs', 'gpuMs']) if (positive(debug[k]) && debug[k] < MAX_FRAME_MS) out[k] = round(debug[k]);
  if (vram && positive(vram.usedMB) && positive(vram.budgetMB)) {
    out.vramMB = vram.usedMB;
    out.vramTotalMB = vram.budgetMB;
  }
  return out;
}

function serverFigures(debug) {
  const {net, server} = debug;
  const out = {};
  if (net && positive(net.pingMs)) {
    out.pingMs = round(net.pingMs);
    out.lossPct = round(net.lossPct || 0);
    out.bwInKbps = Math.round((net.bpsIn || 0) / 1000);
    out.bwOutKbps = Math.round((net.bpsOut || 0) / 1000);
  }
  if (server && positive(server.fps)) {
    out.serverFps = round(server.fps);
    // The longest frame is the lowest fps.
    if (positive(server.maxFrameMs)) out.serverFpsMin = round(1000 / server.maxFrameMs);
    if (positive(server.minFrameMs)) out.serverFpsMax = round(1000 / server.minFrameMs);
    out.hitches = server.hitches || 0;
  }
  return out;
}

function placesOf(frame) {
  const location = frame.actor && frame.actor.state && frame.actor.state.location;
  return (location && location.hierarchy) || [];
}

// A frame as a reading, or null when it holds no server figures: in the main menu, on a loading screen, or with
// Game Telemetry Debug Info switched off.
function toReading(frame) {
  const {state, debug} = frame.game || {};
  if (state !== IN_GAME || !debug) return null;
  const out = {...clientFigures(debug), ...serverFigures(debug)};
  if (debug.shardId) out.shard = debug.shardId;
  if (out.serverFps == null && out.pingMs == null) return null;
  const hierarchy = placesOf(frame);
  const site = siteOf(hierarchy);
  if (site) {
    out.location = site.id;
    if (site.name) out.locationName = site.name;
  }
  if (hierarchy.length && hierarchy[0].id) out.systemPlace = hierarchy[0].id;
  return out;
}

// A frame for the crash recorder, also from the menu and loading screens: the game can crash there too.
function toSample(frame) {
  const {state, debug} = frame.game || {};
  if (!debug) return null;
  const out = {...clientFigures(debug), ...(state === IN_GAME ? serverFigures(debug) : {})};
  if (!Object.keys(out).length) return null;
  if (state !== IN_GAME) out.screen = state === LOADING ? 'loading' : 'menu';
  const site = siteOf(placesOf(frame));
  if (site) out.place = site.name || site.id;
  return out;
}

module.exports = {decodeFrame, toReading, toSample};
