const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const cliEntry = path.join(root, 'dist', 'cli.js');
const { openDatabase, migrate } = require('../dist/core/db');
const { ProjectIndexer } = require('../dist/core/indexer');
const { ProjectWatcher } = require('../dist/core/watcher');

const temp = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-index-test-'));
  const ws = path.join(base, 'ws');
  fs.mkdirSync(ws, { recursive: true });
  return { base, ws, home: path.join(base, 'home') };
};

const dbFor = async (base) => {
  const db = await openDatabase(path.join(base, 'test.db'));
  migrate(db);
  return db;
};

const cli = (ws, home, args, env = {}) => spawnSync(process.execPath, [cliEntry, ...args], {
  cwd: ws,
  encoding: 'utf8',
  env: { ...process.env, ...env, ULTRAVIL_HOME: home, NO_COLOR: '1', MSYS2_ARG_CONV_EXCL: '*' },
});

test('índice incremental registra arquivos, símbolos e ignora segredos/dist', async () => {
  const { base, ws } = temp();
  fs.writeFileSync(path.join(ws, 'a.ts'), 'export function alfa(x: number): number {\n  return x + 1;\n}\n');
  fs.writeFileSync(path.join(ws, '.env'), 'TOKEN=segredo\n');
  fs.mkdirSync(path.join(ws, 'dist'));
  fs.writeFileSync(path.join(ws, 'dist', 'ignored.js'), 'function ignorado() {}\n');
  const db = await dbFor(base);
  const indexer = new ProjectIndexer(db, ws);
  const first = indexer.scan(false);
  assert.equal(first.indexed, 1);
  assert.equal(indexer.stats().files, 1);
  assert.ok(indexer.symbolRows('alfa').length >= 1);
  assert.equal(indexer.entry('.env'), undefined);
  assert.equal(indexer.entry('dist/ignored.js'), undefined);
  const second = indexer.scan(false);
  assert.equal(second.unchanged, 1);
  fs.writeFileSync(path.join(ws, 'a.ts'), 'export function alfa(x: number): number {\n  return x + 2;\n}\n');
  const third = indexer.scan(true);
  assert.equal(third.indexed, 1);
  assert.equal(indexer.recentEvents(5, true).length, 1);
  fs.unlinkSync(path.join(ws, 'a.ts'));
  const fourth = indexer.scan(true);
  assert.equal(fourth.removed, 1);
  assert.ok(indexer.recentEvents(5, true).some((row) => row.event === 'deleted'));
  db.close();
});

test('watcher usa polling como fallback e registra mudança externa', async () => {
  const { base, ws } = temp();
  fs.writeFileSync(path.join(ws, 'w.txt'), 'antes\n');
  const db = await dbFor(base);
  const indexer = new ProjectIndexer(db, ws);
  indexer.scan(false);
  indexer.consumePathEvents('w.txt');
  const watcher = new ProjectWatcher(indexer, { intervalMs: 40, debounceMs: 10 });
  watcher.start();
  watcher.forcePolling();
  fs.writeFileSync(path.join(ws, 'w.txt'), 'depois\n');
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline && !indexer.hasPendingEvent('w.txt')) {
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  const mode = watcher.mode;
  watcher.stop();
  assert.equal(mode, 'polling');
  assert.equal(indexer.hasPendingEvent('w.txt'), true);
  assert.equal(fs.readFileSync(path.join(ws, 'w.txt'), 'utf8'), 'depois\n');
  db.close();
});

test('CLI bloqueia sobrescrever arquivo modificado externamente até revisar evento', () => {
  const { ws, home } = temp();
  fs.writeFileSync(path.join(ws, 'x.txt'), 'base\n');
  const first = cli(ws, home, ['indice', '1']);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  fs.writeFileSync(path.join(ws, 'x.txt'), 'externo\n');
  const blocked = cli(ws, home, ['--yes', 'write', 'x.txt', 'interno']);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr + blocked.stdout, /conflito/);
  assert.equal(fs.readFileSync(path.join(ws, 'x.txt'), 'utf8'), 'externo\n');
  const clear = cli(ws, home, ['eventos', 'limpar']);
  assert.equal(clear.status, 0, clear.stderr + clear.stdout);
  const after = cli(ws, home, ['--yes', 'write', 'x.txt', 'interno']);
  assert.equal(after.status, 0, after.stderr + after.stdout);
  assert.match(fs.readFileSync(path.join(ws, 'x.txt'), 'utf8'), /interno/);
});

test('streaming mock chama callback incrementalmente', async () => {
  const { base } = temp();
  const db = await dbFor(base);
  const { Store } = require('../dist/core/store');
  const { Router } = require('../dist/routes/router');
  const { createCatalog } = require('../dist/routes/adapters');
  const store = new Store(db);
  const router = new Router(createCatalog(), db, store, { get: (name) => name === 'ULTRAVIL_MOCK_ROUTES' ? '1' : undefined });
  const chunks = [];
  const response = await router.chat(
    { taskClass: 'conversar', messages: [{ role: 'user', content: 'streaming de teste' }] },
    (chunk) => chunks.push(chunk),
  );
  assert.equal(response.kind, 'text');
  assert.match(response.text || '', /streaming de teste/);
  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(''), response.text);
  db.close();
});
