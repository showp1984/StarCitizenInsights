'use strict';
// A newer version takes the place of an older one that's still open. Otherwise it would only bring up another window of
// the old one, which goes on for as long as a window is open: an update that never arrives.

const {execFile} = require('child_process');

const run = (file, args) => new Promise((resolve) => {
  execFile(file, args, {windowsHide: true, timeout: 10000}, (err, stdout) => resolve(err ? '' : String(stdout)));
});

function isOlder(a, b) {
  const parts = (v) => String(v).split('.').map(Number);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
}

// The process listening on 127.0.0.1:port, from netstat's table. Its words depend on Windows' language, its columns
// don't: a listener's far end has port 0, and the process id comes last.
function listenerIn(table, port) {
  for (const line of table.split('\n')) {
    const c = line.trim().split(/\s+/);
    if (c[1] === `127.0.0.1:${port}` && /:0$/.test(c[2] || '')) return Number(c[c.length - 1]) || null;
  }
  return null;
}

// Ends an older Star Citizen Insights on this port. True once the port is free.
async function takeOver(port, version) {
  const status = () => fetch(`http://127.0.0.1:${port}/api/status`, {signal: AbortSignal.timeout(3000)}).then((r) => r.json()).catch(() => null);
  const theirs = await status();
  if (!theirs || !theirs.version || !isOlder(theirs.version, version)) return false;
  const pid = listenerIn(await run('netstat.exe', ['-ano', '-p', 'TCP']), port);
  if (!pid || !/^"StarCitizenInsights[^"]*\.exe"/i.test((await run('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV'])).trim())) return false;
  try {
    process.kill(pid);
  } catch (e) {
    return false;
  }
  for (let i = 0; i < 40; i += 1) {
    if (!listenerIn(await run('netstat.exe', ['-ano', '-p', 'TCP']), port)) return true;
    await new Promise((resolve) => { setTimeout(resolve, 250); });
  }
  return false;
}

module.exports = {takeOver, isOlder, listenerIn};
