const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openDatabase, migrate } = require('../dist/core/db.js');
const { Store } = require('../dist/core/store.js');
const { ProjectIndexer } = require('../dist/core/indexer.js');

const setup = async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-fts-'));
  const db = await openDatabase(path.join(dir, 'state.db'));
  migrate(db);
  return { dir, db };
};

test('a busca de memória isola workspaces homônimos e preserva fatos globais', async (t) => {
  const { dir, db } = await setup();
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const a = new Store(db, path.join(dir, 'a', 'repo'));
  const b = new Store(db, path.join(dir, 'b', 'repo'));
  const privateId = a.addMemory('convenção privada alfa');
  const globalId = a.addMemory('convenção global beta', { scope: 'global' });
  const legacyId = a.addMemory('convenção legada gama', { project: 'repo' });
  assert.deepEqual(b.searchMemories('convenção').map(({ id }) => id), [globalId]);
  assert.deepEqual(new Set(a.searchMemories('convenção').map(({ id }) => id)), new Set([privateId, globalId]));
  assert.ok(a.memories().some(({ id }) => id === legacyId));
});

test('FTS5 encontra memória por prefixo e acompanha update/delete', async () => {
  const { dir, db } = await setup();
  if (db.get('SELECT value FROM meta WHERE key=?', ['fts5_available'])?.value !== '1') return;
  const store = new Store(db, dir);
  const id = store.addMemory('validar token de acesso do usuário', { confidence: 'high' });
  assert.equal(store.searchMemories('tok aces')[0]?.id, id);
  store.updateMemory(id, 'renovar certificado interno do projeto');
  assert.equal(store.searchMemories('token acesso').length, 0);
  assert.equal(store.searchMemories('certificado interno')[0]?.id, id);
  store.forgetMemory(id);
  assert.equal(store.searchMemories('certificado').length, 0);
  db.close();
});

test('FTS5 do índice busca conteúdo e remove entrada apagada', async () => {
  const { dir, db } = await setup();
  if (db.get('SELECT value FROM meta WHERE key=?', ['fts5_available'])?.value !== '1') return;
  fs.writeFileSync(path.join(dir, 'semSimbolo.md'), '# guia\npalavra exclusiva_pendulante para busca\n');
  const indexer = new ProjectIndexer(db, dir);
  indexer.scan(false);
  assert.equal(indexer.search('exclusiva_pendulante')[0]?.path, 'semSimbolo.md');
  fs.unlinkSync(path.join(dir, 'semSimbolo.md'));
  indexer.scan(false);
  assert.equal(indexer.search('exclusiva_pendulante').length, 0);
  assert.equal(Number(db.get('SELECT COUNT(*) AS n FROM index_fts')?.n), 0);
  db.close();
});

test('consulta FTS é escapada e cai no fallback sem quebrar caracteres especiais', async () => {
  const { dir, db } = await setup();
  const store = new Store(db, dir);
  store.addMemory('memória simples');
  assert.doesNotThrow(() => store.searchMemories('")(* OR token'));
  db.close();
});
