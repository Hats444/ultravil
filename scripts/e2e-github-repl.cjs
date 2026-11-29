const { spawn } = require('node:child_process');
const path = require('node:path');
const { debugOutput } = require('./e2e-github-debug.cjs');

const repo = 'Hats444/ultravil-github-teste';
const run = 'e2e-[0-9]{14}-[a-f0-9]{12}';
const [command, marker] = process.argv.slice(2);
const allowed = [
  `mutation pr-review ${repo} [1-9][0-9]* COMMENT ${run}`,
  `mutation pr-merge ${repo} [1-9][0-9]* squash`,
  `release-create ${repo} ${run} ${run}`,
  `ruleset-create ${repo} ${run} ${run}-base`,
  `workflow-dispatch ${repo} [1-9][0-9]* ${run}-head`,
  `gist-create ${run} e2e.txt ${run}`,
  `gist-delete [0-9a-f]{1,64} --expect-description ${run}`,
  `actions-secret-set ${repo} E2E_[0-9]{14}_[A-F0-9]{12} --from-env E2E_ACTION_VALUE`,
  `actions-secret-delete ${repo} E2E_[0-9]{14}_[A-F0-9]{12}`,
];
if (!marker || !allowed.some((pattern) => new RegExp(`^/github ${pattern}$`).test(command))) {
  process.stderr.write('Comando interativo fora da lista E2E.\n');
  process.exit(2);
}

const cli = path.resolve(__dirname, '../dist/cli.js');
const boot = `
  Object.defineProperty(process.stdin, 'isTTY', { value: true });
  const readline = require('node:readline');
  const create = readline.createInterface;
  readline.createInterface = (options) => create({ ...options, terminal: false });
  const cli = process.argv[1];
  process.argv = [process.execPath, cli, '--mode', 'ask'];
  require(cli).main().catch((error) => {
    if (process.env.E2E_DEBUG === '1') process.stderr.write(String(error) + '\\n');
    process.exitCode = 1;
  });
`;
const debug = process.env.E2E_DEBUG === '1';
const child = spawn(process.execPath, ['-e', boot, cli], { stdio: ['pipe', 'pipe', debug ? 'pipe' : 'ignore'] });
let phase = 0;
let buffer = '';
let errors = '';
let failureOutput = '';
let ok = false;
let diagnosis = 'sem recibo interativo confirmado';
let receipt = '';
const prompt = '] uv[ask]> ';
const target = command.startsWith('/github gist-create ') ? 'gist'
  : command.startsWith('/github gist-delete ') ? command.split(' ')[2] : repo;
const confirmation = `Digite exatamente ${target} para confirmar: `;
const timer = setTimeout(() => child.kill(), 120_000);
child.stdin.on('error', () => {});
child.stderr?.setEncoding('utf8');
child.stderr?.on('data', (chunk) => { errors = (errors + chunk).slice(-16_000); });
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  if (phase === 0 && buffer.includes(prompt)) {
    phase++;
    buffer = '';
    child.stdin.write(`${command}\n`);
  } else if (phase === 1 && buffer.includes(confirmation)) {
    phase++;
    buffer = '';
    child.stdin.write(`${target}\n`);
  } else if (phase > 0 && phase < 3 && buffer.includes(prompt)) {
    ok = phase === 2 && buffer.includes(marker) && !/^erro: /m.test(buffer);
    if (ok && target === 'gist') {
      receipt = buffer.match(/^Gist secreto criado: [0-9a-f]{1,64}\r?$/m)?.[0] ?? '';
      ok = Boolean(receipt);
    }
    if (debug && !ok) failureOutput = buffer;
    diagnosis = buffer.match(/GitHub HTTP [45][0-9]{2}/)?.[0] || diagnosis;
    phase = 3;
    buffer = '';
    child.stdin.write('/sair\n');
  }
  if (buffer.length > 100_000) child.kill();
});
child.on('error', () => {});
child.on('close', (code) => {
  clearTimeout(timer);
  if (!ok || code !== 0) {
    process.stderr.write(`${diagnosis}\n`);
    if (debug) {
      const safe = debugOutput([failureOutput || buffer, errors].filter(Boolean).join('\n'));
      if (safe) process.stderr.write(`${safe}\n`);
    }
    process.exitCode = 1;
  } else if (receipt) {
    process.stdout.write(`${receipt.trim()}\n`);
  }
});
