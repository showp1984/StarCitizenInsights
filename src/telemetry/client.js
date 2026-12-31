'use strict';
// Listens to the telemetry service of the Star Citizen client on this PC (Alpha 5.0 and later).
// Read-only: opening the telemetry stream is the only call the app makes. The service can also trigger game
// actions; the app has no code for that and doesn't need "Game Telemetry Actions" switched on.

const http2 = require('node:http2');
const {decodeFrame, toReading, toSample} = require('./frame');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 2942;
const STREAM = '/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream';
const MAX_FRAME = 1 << 20;
const STALE_MS = 3000;
const WHERE = 'Options > Comms, FOIP, VR & Head Tracking';

const MESSAGES = {
  off: 'Telemetry is switched off here',
  'no-passphrase': 'Not set up yet',
  waiting: 'Waiting for Star Citizen',
  connecting: 'Connecting to the game',
  connected: 'Connected to the game',
  refused: `The game's telemetry is off. In the game, set Game Telemetry to Yes under ${WHERE}`,
  rejected: `The game didn't accept the passphrase. Copy it again from ${WHERE}`,
  'no-stats': `Connected, but the game sends no server figures. Set Game Telemetry Debug Info to Yes under ${WHERE}`,
  lost: 'The connection to the game ended; trying again',
};

// What the service accepts: up to 128 printable ASCII characters, no space at either end.
const validPassphrase = (s) => typeof s === 'string' && /^[\x21-\x7e](?:[\x20-\x7e]{0,126}[\x21-\x7e])?$/.test(s);

class TelemetryClient {
  constructor({port = DEFAULT_PORT} = {}) {
    this.port = port;
    this.passphrase = null;
    this.enabled = true;
    this.session = null;
    this.connection = 0;
    this.waiters = [];
    this.forget('no-passphrase');
  }

  forget(state) {
    this.state = state;
    this.frame = null;
    this.frameAt = 0;
    this.seen = {};
  }

  get status() {
    return {state: this.state, message: MESSAGES[this.state]};
  }

  get usable() {
    return this.enabled && !!this.passphrase;
  }

  configure({enabled, passphrase}) {
    this.enabled = enabled;
    this.passphrase = passphrase || null;
    this.close();
  }

  close() {
    const {session} = this;
    this.session = null;
    if (session) session.destroy();
    this.forget(!this.enabled ? 'off' : !this.passphrase ? 'no-passphrase' : 'waiting');
    this.wake();
  }

  wake() {
    for (const resolve of this.waiters.splice(0)) resolve();
  }

  // Connects if it isn't connected, and gives a new connection a moment to deliver its first frame. A passphrase
  // the game turned down isn't tried again until it changes.
  async ensure(waitMs = 1500) {
    if (!this.usable || this.state === 'rejected') return;
    if (!this.session) this.open();
    if (this.frame) return;
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, waitMs);
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  open() {
    const session = http2.connect(`http://${HOST}:${this.port}`);
    this.session = session;
    this.connection += 1;
    this.forget('connecting');
    // Only the current connection may change the state; an older one can still report while it shuts down.
    const end = (state) => {
      if (this.session !== session) return;
      this.session = null;
      this.forget(state);
      session.destroy();
      this.wake();
    };
    // A failed connection reaches the stream first, with the reason as its cause.
    const fail = (err) => end([err, err.cause].some((e) => e && e.code === 'ECONNREFUSED') ? 'refused' : 'lost');
    session.on('error', fail);
    session.on('close', () => end('lost'));

    const stream = session.request({
      ':method': 'POST',
      ':path': STREAM,
      'content-type': 'application/grpc',
      te: 'trailers',
      authorization: `Bearer ${this.passphrase}`,
    });
    let status = null;
    const note = (headers) => {
      if (headers['grpc-status'] != null) status = String(headers['grpc-status']);
    };
    stream.on('response', note);
    stream.on('trailers', note);
    stream.on('error', fail);
    // 16 is "unauthenticated": a wrong passphrase, or a new one was made in the game.
    stream.on('close', () => end(status === '16' ? 'rejected' : 'lost'));
    let rest = Buffer.alloc(0);
    stream.on('data', (chunk) => {
      rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      // Each message has a 5-byte header: a compression flag (never set, as we don't offer any) and its length.
      while (rest.length >= 5) {
        const length = rest.readUInt32BE(1);
        if (rest[0] !== 0 || length > MAX_FRAME) return end('lost');
        if (rest.length < 5 + length) return undefined;
        if (this.session === session) this.receive(rest.subarray(5, 5 + length));
        rest = rest.subarray(5 + length);
      }
      return undefined;
    });
    // The request itself is an empty message.
    stream.end(Buffer.alloc(5));
  }

  // About 20 frames arrive a second and the app needs one every few seconds, so a frame is only decoded when read.
  receive(buf) {
    const first = !this.frame;
    this.frame = Buffer.from(buf);
    this.frameAt = Date.now();
    if (first) {
      this.state = 'connected';
      this.wake();
    }
  }

  // The newest frame, or null when there is none to trust: not connected, nothing in the last 3 seconds, or the
  // same frame `who` got last time (the stream is frozen).
  newest(who) {
    if (!this.session || !this.frame || Date.now() - this.frameAt > STALE_MS) return null;
    let frame;
    try {
      frame = decodeFrame(this.frame);
    } catch (err) {
      console.error('telemetry frame unreadable', err.message);
      return null;
    }
    const sequence = frame.header ? frame.header.sequence : null;
    if (sequence != null && sequence === this.seen[who]) return null;
    this.seen[who] = sequence;
    return frame;
  }

  // The newest frame as reading fields, or null when it has no server figures.
  reading() {
    const frame = this.newest('reading');
    if (!frame) return null;
    this.state = frame.game && frame.game.state === 3 && !frame.game.debug ? 'no-stats' : 'connected';
    return toReading(frame);
  }

  // The same for the crash recorder.
  sample() {
    const frame = this.newest('sample');
    return frame && toSample(frame);
  }
}

module.exports = {TelemetryClient, validPassphrase, STREAM};
