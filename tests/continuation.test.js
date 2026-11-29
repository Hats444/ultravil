const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const cliEntry = path.join(root, 'dist', 'cli.js');
const node = process.execPath;

const setup = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-cont-'));
  const ws = path.join(base, 'ws');
  const home = path.join(base, 'home');
  fs.mkdirSync(ws, { recursive: true });
  return { base, ws, home };
};

const run = (ws, home, args, env = {}) => spawnSync(node, [cliEntry, ...args], {
  cwd: ws,
  encoding: 'utf8',
  env: { ...process.env, ...env, ULTRAVIL_HOME: home, ULTRAVIL_MOCK_ROUTES: '1', NO_COLOR: '1' },
});

test('fuzzy encontra arquivo e símbolo pelo índice', () => {
  const { ws, home } = setup();
  fs.mkdirSync(path.join(ws, 'src'));
  fs.writeFileSync(path.join(ws, 'src', 'meuModulo.ts'), 'export function validarTokenAcesso() { return true }\n');
  const re = run(ws, home, ['/reindex']);
  assert.equal(re.status, 0, re.stderr + re.stdout);
  const r = run(ws, home, ['/fuzzy', 'vldtok']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /validarTokenAcesso|meuModulo\.ts/);
});

test('scaffold cria projeto sem sobrescrever pasta não vazia', () => {
  const { ws, home } = setup();
  const r = run(ws, home, ['--yes', '/scaffold', 'create', 'node-cli', 'novoapp']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(fs.existsSync(path.join(ws, 'novoapp', 'package.json')));
  assert.ok(fs.existsSync(path.join(ws, 'novoapp', 'src', 'index.ts')));
  const again = run(ws, home, ['--yes', '/scaffold', 'create', 'node-cli', 'novoapp']);
  assert.notEqual(again.status, 0);
  assert.match(again.stderr + again.stdout, /destino não está vazio/);
});

test('ssh exige host válido e confirmação explícita', () => {
  const { ws, home } = setup();
  const bad = run(ws, home, ['--yes', '/ssh', 'ler', 'host;rm', '/tmp/a']);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr + bad.stdout, /uso: \/ssh|host/);
  const noYes = run(ws, home, ['/ssh', 'ler', 'example.com', '/tmp/a']);
  assert.notEqual(noYes.status, 0);
  assert.match(noYes.stderr + noYes.stdout, /SSH não confirmado/);
});

test('fuzzyScore aceita subsequência e rejeita ausência', () => {
  const { fuzzyScore } = require('../dist/core/fuzzy.js');
  assert.ok(fuzzyScore('vldtok', 'validarTokenAcesso') > 0);
  assert.equal(fuzzyScore('xyz', 'validarTokenAcesso'), -1);
});

test('batterySummary falha controlada fora do Termux', () => {
  const { batterySummary } = require('../dist/core/termux.js');
  const b = batterySummary();
  assert.equal(typeof b.low, 'boolean');
});

test('/rodar executa script npm com saída filtrada e /repl avalia expressão com confirmação', () => {
  const { ws, home } = setup();
  fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ scripts: { checar: 'node -e "console.log(\'pronto checar\')"' } }));
  const r = run(ws, home, ['--yes', '/rodar', 'checar']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /exit 0/);
  const repl = run(ws, home, ['--yes', '/repl', '1+1']);
  assert.equal(repl.status, 0, repl.stderr + repl.stdout);
  assert.match(repl.stdout, /2/);
});

test('/formatar exige script format em vez de improvisar formatter', () => {
  const { ws, home } = setup();
  fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ scripts: {} }));
  const r = run(ws, home, ['--yes', '/formatar']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /script "format"/);
});
