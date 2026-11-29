const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const cliEntry = path.join(root, 'dist', 'cli.js');
const { openDatabase, migrate } = require('../dist/core/db');
const { Store } = require('../dist/core/store');

const temp = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-agent-test-'));
  const ws = path.join(base, 'ws');
  fs.mkdirSync(ws);
  return { base, ws, home: path.join(base, 'home') };
};

const cli = (ws, home, args, env = {}) => spawnSync(process.execPath, [cliEntry, ...args], {
  cwd: ws,
  encoding: 'utf8',
  env: { ...process.env, ...env, ULTRAVIL_HOME: home, ULTRAVIL_MOCK_ROUTES: '1', NO_COLOR: '1' },
});

const seedInterrupted = async (ws, home, title = 'edite alvo.txt trocando vermelha por azul') => {
  const db = await openDatabase(path.join(home, 'ultravil.db'));
  migrate(db);
  const store = new Store(db, ws);
  const id = store.createTask(title, 'ask', 'failed');
  const step = store.planStep(id, 'edit_file', { path: 'alvo.txt', oldText: 'vermelha', newText: 'azul' });
  store.startStep(step);
  store.finishStep(step, 'arquivo editado: alvo.txt (1 substituição)');
  store.updateTask(id, 'failed', 'processo interrompido');
  db.close();
  return id;
};

test('linguagem natural aciona agente ReAct e ferramenta de leitura', () => {
  const { ws, home } = temp();
  fs.writeFileSync(path.join(ws, 'alvo.txt'), 'conteudo inicial\n');
  const r = cli(ws, home, ['analise o arquivo alvo.txt']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /passo 1: read_file/);
  assert.match(r.stdout, /conteudo inicial/);
  assert.match(r.stdout, /rota: mock-ok/);
  assert.match(r.stdout, /tarefa concluída/);
});

test('agente edita arquivo com confirmação --yes e checkpoint', () => {
  const { ws, home } = temp();
  fs.writeFileSync(path.join(ws, 'alvo.txt'), 'cor vermelha\n');
  const r = cli(ws, home, ['--yes', 'edite alvo.txt trocando vermelha por azul']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(fs.readFileSync(path.join(ws, 'alvo.txt'), 'utf8'), 'cor azul\n');
  assert.match(r.stdout, /passo 1: edit_file/);
  const backups = fs.readdirSync(path.join(home, 'backups'));
  assert.ok(backups.length > 0, 'deveria existir checkpoint prévio');
});

test('/onde mostra tarefa interrompida sem listar o próprio comando', async () => {
  const { ws, home } = temp();
  const id = await seedInterrupted(ws, home);
  const r = cli(ws, home, ['onde']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, new RegExp(id));
  assert.match(r.stdout, /processo interrompido/);
  assert.match(r.stdout, new RegExp(`/retomar ${id}`));
});

test('/retomar conclui tarefa interrompida sem repetir passo já concluído', async () => {
  const { ws, home } = temp();
  fs.writeFileSync(path.join(ws, 'alvo.txt'), 'cor azul\n');
  const id = await seedInterrupted(ws, home);
  const r = cli(ws, home, ['--yes', 'retomar', id]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /tarefa concluída/);
  assert.equal(fs.readFileSync(path.join(ws, 'alvo.txt'), 'utf8'), 'cor azul\n');
  const db = await openDatabase(path.join(home, 'ultravil.db'));
  const row = db.get('SELECT status FROM tasks WHERE id=?', [id]);
  assert.equal(row.status, 'completed');
  const steps = db.all('SELECT * FROM steps WHERE task_id=?', [id]);
  assert.equal(steps.filter((s) => s.status === 'completed').length, 1);
  db.close();
});

test('SIGKILL antes do rename da edição preserva o original e permite /retomar', { skip: process.platform === 'win32', timeout: 12000 }, async (t) => {
  const { base, ws, home } = temp();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const target = path.join(ws, 'alvo.txt');
  const hook = path.join(base, 'interrupt.cjs');
  const title = 'edite alvo.txt trocando vermelha por azul';
  fs.writeFileSync(target, 'cor vermelha\n');
  fs.writeFileSync(hook, `
    const fs = require('node:fs');
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === ${JSON.stringify(target)}) process.kill(process.pid, 'SIGKILL');
      return rename(from, to);
    };
  `);
  const interrupted = cli(ws, home, ['--yes', title], { NODE_OPTIONS: `--require "${hook}"` });
  assert.equal(interrupted.signal, 'SIGKILL', interrupted.stderr);
  assert.equal(fs.readFileSync(target, 'utf8'), 'cor vermelha\n');
  assert.ok(fs.readdirSync(ws).some((file) => /^alvo\.txt\.tmp-\d+-[\da-f-]+$/.test(file)));
  const dbFile = path.join(home, 'ultravil.db');
  const before = await openDatabase(dbFile);
  const id = before.get('SELECT id FROM tasks WHERE title=?', [title]).id;
  assert.equal(before.get("SELECT status FROM steps WHERE task_id=? AND tool='edit_file'", [id]).status, 'running');
  before.close();

  const resumed = cli(ws, home, ['--yes', 'retomar', id]);
  assert.equal(resumed.status, 0, resumed.stderr + resumed.stdout);
  assert.equal(fs.readFileSync(target, 'utf8'), 'cor azul\n');
  const after = await openDatabase(dbFile);
  try {
    assert.equal(after.get('SELECT status FROM tasks WHERE id=?', [id]).status, 'completed');
    assert.deepEqual(after.all("SELECT status FROM steps WHERE task_id=? AND tool='edit_file' ORDER BY seq", [id]).map(({ status }) => status), ['failed', 'completed']);
  } finally {
    after.close();
  }
});

test('SIGKILL após rename: confirma edição por hash sem repeti-la e bloqueia conteúdo divergente', { skip: process.platform === 'win32', timeout: 12000 }, async (t) => {
  for (const diverge of [false, true]) {
    const { base, ws, home } = temp();
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const target = path.join(ws, 'alvo.txt');
    const hook = path.join(base, 'interrupt.cjs');
    const title = 'edite alvo.txt trocando a por aa';
    fs.writeFileSync(target, 'a');
    fs.writeFileSync(hook, `
      const fs = require('node:fs');
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        rename(from, to);
        if (to === ${JSON.stringify(target)}) process.kill(process.pid, 'SIGKILL');
      };
    `);
    const interrupted = cli(ws, home, ['--yes', title], { NODE_OPTIONS: `--require "${hook}"` });
    assert.equal(interrupted.signal, 'SIGKILL', interrupted.stderr);
    assert.equal(fs.readFileSync(target, 'utf8'), 'aa');
    const dbFile = path.join(home, 'ultravil.db');
    const before = await openDatabase(dbFile);
    const id = before.get('SELECT id FROM tasks WHERE title=?', [title]).id;
    assert.equal(before.get("SELECT status FROM steps WHERE task_id=? AND tool='edit_file'", [id]).status, 'running');
    before.close();
    if (diverge) fs.writeFileSync(target, 'edição externa');
    const resumed = cli(ws, home, ['--yes', 'retomar', id]);
    assert.equal(resumed.status, diverge ? 1 : 0, resumed.stderr + resumed.stdout);
    if (diverge) assert.match(resumed.stderr, /retomada bloqueada: conflito de conteúdo/);
    const after = await openDatabase(dbFile);
    try {
      const edits = after.all("SELECT status, result_redacted FROM steps WHERE task_id=? AND tool='edit_file'", [id]);
      assert.equal(edits.length, 1);
      assert.equal(edits[0].status, diverge ? 'failed' : 'completed');
      if (!diverge) assert.match(edits[0].result_redacted, /hash verificado/);
      assert.equal(fs.readFileSync(target, 'utf8'), diverge ? 'edição externa' : 'aa');
    } finally {
      after.close();
    }
  }
});
