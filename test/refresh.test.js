'use strict';
// Keeping the Live tab up to date (npm test).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const esbuild = require('esbuild');

const m = {exports: {}};
new Function('module', 'exports', esbuild.buildSync({entryPoints: [path.join(__dirname, '..', 'public', 'js', 'refresh.js')], bundle: true, format: 'cjs', write: false}).outputFiles[0].text)(m, m.exports);

test('the page rests while its window is hidden and catches up the moment it shows again', (t) => {
  t.mock.timers.enable({apis: ['setInterval']});
  const doc = Object.assign(new EventTarget(), {hidden: false});
  const show = (on) => {
    doc.hidden = !on;
    doc.dispatchEvent(new Event('visibilitychange'));
  };
  let n = 0;
  m.exports.keepFresh(() => { n += 1; }, 15000, doc);
  t.mock.timers.tick(30000);
  assert.equal(n, 2, 'every 15 s while it shows');
  show(false);
  t.mock.timers.tick(10 * 60000);
  assert.equal(n, 2, 'not while hidden');
  t.mock.timers.tick(14000);
  show(true);
  assert.equal(n, 3, 'at once on coming back');
  t.mock.timers.tick(14000);
  assert.equal(n, 3, 'and not again right after');
  t.mock.timers.tick(1000);
  assert.equal(n, 4);
});
