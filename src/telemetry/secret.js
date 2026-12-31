'use strict';
// Encrypts the telemetry passphrase with Windows' data protection (DPAPI) before it goes into config.json, so the
// file is only readable by the Windows account that saved it. Node has no access to DPAPI; Windows PowerShell does.

const {execFile} = require('child_process');

// The value goes through standard input, never the command line, where other programs could see it.
function run(expression, input) {
  const script = [
    "[void][Reflection.Assembly]::LoadWithPartialName('System.Security')",
    '$in = [Console]::In.ReadLine()',
    `[Console]::Out.Write(${expression})`,
  ].join('; ');
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {windowsHide: true, timeout: 20000}, (err, stdout) => {
      // The error text can quote the command but not the value, which it never sees.
      if (err || !stdout) reject(new Error('Windows could not encrypt or decrypt the passphrase'));
      else resolve(stdout);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(`${input}\n`);
  });
}

const DPAPI = '[Security.Cryptography.ProtectedData]';
const protect = (text) => run(`[Convert]::ToBase64String(${DPAPI}::Protect([Text.Encoding]::UTF8.GetBytes($in), $null, 'CurrentUser'))`, text);
const unprotect = (sealed) => run(`[Text.Encoding]::UTF8.GetString(${DPAPI}::Unprotect([Convert]::FromBase64String($in), $null, 'CurrentUser'))`, sealed);

module.exports = {protect, unprotect};
