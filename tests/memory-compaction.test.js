const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const cliEntry = path.join(root, 'dist', 'cli.js');
const node = process.execPath;
const { openDatabase, migrate } = require('../dist/core/db.js');
const { Store } = require('../dist/core/store.js');

const run = (ws, home, args) => spawnSync(node, [cliEntry, ...args], {
  cwd: ws,
  encoding: 'utf8',
  env: { ...process.env, ULTRAVIL_HOME: home, ULTRAVIL_MOCK_ROUTES: '1', NO_COLOR: '1' },
});

const setup = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-compact-'));
  const ws = path.join(base, 'ws');
  const home = path.join(base, 'home');
  fs.mkdirSync(ws, { recursive: true });
  return { base, ws, home };
};

test('compactação arquiva duplicata exata e restaura memória sem perder conteúdo', async () => {
  const { base, ws } = setup();
  const db = await openDatabase(path.join(base, 'state.db'));
  migrate(db);
  const store = new Store(db, ws);
  const high = store.addMemory('fato importante do projeto', { confidence: 'high' });
  const low = store.addMemory('fato   importante do projeto', { confidence: 'low' });
  const preview = store.compactMemories(undefined, 0, false);
  assert.equal(preview.duplicates.length, 1);
  const result = store.compactMemories(undefined, 0, true);
  assert.equal(result.archived, 1);
  assert.equal(store.memories().length, 1);
  assert.equal(store.memories()[0].id, high);
  const archived = store.archivedMemories();
  assert.equal(archived.length, 1);
  assert.equal(archived[0].memory_id, low);
  assert.equal(store.restoreArchivedMemory(String(archived[0].archive_id)), low);
  assert.equal(store.memories().length, 2);
  db.close();
});

test('/compactar memoria é dry-run por padrão e aplicar exige confirmação', () => {
  const { ws, home } = setup();
  assert.equal(run(ws, home, ['--yes', '/memoria', 'add', 'mesmo fato']).status, 0);
  assert.equal(run(ws, home, ['--yes', '/memoria', 'add', 'mesmo fato']).status, 0);
  const dry = run(ws, home, ['/compactar', 'memoria']);
  assert.equal(dry.status, 0, dry.stderr + dry.stdout);
  assert.match(dry.stdout, /duplicadas exatas: 1/);
  assert.match(dry.stdout, /dry-run/);
  const denied = run(ws, home, ['/compactar', 'memoria', '0', 'aplicar']);
  assert.notEqual(denied.status, 0);
  const applied = run(ws, home, ['--yes', '/compactar', 'memoria', '0', 'aplicar']);
  assert.equal(applied.status, 0, applied.stderr + applied.stdout);
  assert.match(applied.stdout, /1 arquivadas/);
  const archived = run(ws, home, ['/memoria', 'arquivadas']);
  assert.equal(archived.status, 0);
  assert.match(archived.stdout, /memarc_/);
});
