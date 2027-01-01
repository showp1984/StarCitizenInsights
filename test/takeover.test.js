'use strict';
// A newer version replacing an older one that's still open (npm test).

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {takeOver, isOlder, listenerIn} = require('../src/takeover');

test('versions compare by number, not by letter', () => {
  assert.ok(isOlder('0.3.3', '0.4.1'));
  assert.ok(isOlder('0.4.9', '0.4.10'));
  assert.ok(!isOlder('0.4.1', '0.4.1'));
  assert.ok(!isOlder('1.0.0', '0.9.9'));
});

test('the listener is found whatever language Windows speaks', () => {
  const table = (word) => `\r\nProto  Local Address  Foreign Address  State  PID\r\n  TCP    127.0.0.1:4317    127.0.0.1:50211    ESTABLISHED    99\r\n  TCP    127.0.0.1:43170    0.0.0.0:0    ${word}    12\r\n  TCP    127.0.0.1:4317         0.0.0.0:0              ${word}       33700\r\n`;
  assert.equal(listenerIn(table('LISTENING'), 4317), 33700);
  assert.equal(listenerIn(table('ABHÖREN'), 4317), 33700);
  assert.equal(listenerIn(table('LISTENING'), 4318), null);
});

test('only an older Star Citizen Insights is ended', async () => {
  const answer = async (body) => {
    const server = http.createServer((req, res) => res.end(JSON.stringify(body)));
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    // (This test runs in node.exe, so even an "older version" here isn't the app and has to be left alone.)
    const ended = await takeOver(server.address().port, '0.4.2');
    const alive = server.listening;
    server.close();
    return {ended, alive};
  };
  for (const body of [{version: '0.4.2'}, {version: '0.5.0'}, {hello: 'another program'}, {version: '0.3.3'}]) {
    assert.deepEqual(await answer(body), {ended: false, alive: true}, JSON.stringify(body));
  }
});
