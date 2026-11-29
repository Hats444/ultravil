const { redact } = require('../dist/core/redact.js');

const debugOutput = (output) => {
  let text = output.replace(/\x1b\[[0-?]*[ -/]*[@-~]|[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '');
  for (const credential of [process.env.GITHUB_TOKEN, process.env.GH_TOKEN, process.env.E2E_ACTION_VALUE]) {
    if (credential) text = text.replaceAll(credential, '[REDACTED]');
  }
  return redact(text).trim().split('\n').slice(0, 15).map((line) => line.slice(0, 500)).join('\n');
};

module.exports = { debugOutput };

if (require.main === module) {
  const { readFileSync } = require('node:fs');
  const safe = debugOutput(readFileSync(0, 'utf8'));
  process.stdout.write(safe
    ? safe.split('\n').map((line) => `  [debug] ${line}\n`).join('')
    : '  [debug] O comando não produziu saída.\n');
}
