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
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-ext-'));
  const ws = path.join(base, 'ws');
  const home = path.join(base, 'home');
  fs.mkdirSync(ws, { recursive: true });
  return { base, ws, home };
};

const run = (ws, home, args, env = {}) => spawnSync(node, [cliEntry, ...args], {
  cwd: ws,
  encoding: 'utf8',
  env: { ...process.env, ...env, ULTRAVIL_HOME: home, NO_COLOR: '1' },
});

test('ferramentas novas de arquivo funcionam com checkpoint e validação rápida', () => {
  const { ws, home } = setup();
  fs.mkdirSync(path.join(ws, 'src'));
  fs.writeFileSync(path.join(ws, 'src', 'a.js'), 'const a = 1;\nconst b = 2;\n');
  assert.equal(run(ws, home, ['/arvore', '.', '2']).status, 0);
  assert.match(run(ws, home, ['/stat', 'src/a.js']).stdout, /arquivo/);
  assert.match(run(ws, home, ['/find', 'a.js']).stdout, /src.a\.js|src\/a\.js/);
  const edit = run(ws, home, ['--yes', '/editar-linha', 'src/a.js', '2', 'const b = 3;']);
  assert.equal(edit.status, 0, edit.stderr + edit.stdout);
  assert.match(fs.readFileSync(path.join(ws, 'src', 'a.js'), 'utf8'), /const b = 3/);
  const move = run(ws, home, ['--yes', '/mover', 'src/a.js', 'src/b.js']);
  assert.equal(move.status, 0, move.stderr + move.stdout);
  assert.ok(fs.existsSync(path.join(ws, 'src', 'b.js')));
  const del = run(ws, home, ['--yes', '/apagar', 'src/b.js']);
  assert.equal(del.status, 0, del.stderr + del.stdout);
  assert.ok(!fs.existsSync(path.join(ws, 'src', 'b.js')));
});

test('validação pós-edição confia só no workspace indicado pelo ambiente externo e permite opt-out', () => {
  const { ws, home } = setup();
  fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ scripts: { test: 'node --version' } }));
  fs.writeFileSync(path.join(ws, '.env'), `ULTRAVIL_TRUSTED_WORKSPACE=${ws}\n`);
  const edit = (flags, trusted = '') => run(ws, home, ['--yes', ...flags, '/escrever', 'a.txt', 'texto'], { ULTRAVIL_TRUSTED_WORKSPACE: trusted || undefined });
  assert.doesNotMatch(edit([]).stdout, /validação automática/);
  assert.match(edit([], ws).stdout, /validação automática: passou/);
  assert.doesNotMatch(edit(['--sem-auto-validar'], ws).stdout, /validação automática/);
});

test('estado cifrar mantém dados e checkpoints legados, com cópia do banco já cifrada', (t) => {
  const { base, ws, home } = setup();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const env = { ULTRAVIL_STATE_PASSWORD: 'frase de teste somente' };
  const file = path.join(ws, 'a.txt');
  const before = 'conteúdo original para restaurar';
  fs.writeFileSync(file, before);
  const edit = run(ws, home, ['--yes', '/escrever', 'a.txt', 'conteúdo editado'], { ULTRAVIL_STATE_PASSWORD: undefined });
  assert.equal(edit.status, 0, edit.stderr + edit.stdout);
  const checkpoint = /checkpoint:\s+(\S+)/.exec(edit.stdout)?.[1];
  assert.ok(checkpoint);
  const db = path.join(home, 'ultravil.db');
  const plaintext = fs.readFileSync(db);
  fs.writeFileSync(db + '-wal', '');
  assert.match(run(ws, home, ['estado', 'cifrar'], env).stderr, /journal SQLite/);
  fs.unlinkSync(db + '-wal');
  assert.deepEqual(fs.readFileSync(db), plaintext);
  const result = run(ws, home, ['estado', 'cifrar'], env);
  assert.equal(result.status, 0, result.stderr);
  const backup = result.stdout.trim().split('cópia cifrada do original: ')[1];
  const sealed = fs.readFileSync(db);
  assert.match(sealed.toString('utf8'), /^ULTRAVIL-SEALED/);
  assert.deepEqual(sealed, fs.readFileSync(backup));
  assert.match(run(ws, home, ['estado', 'cifrar'], env).stderr, /já criptografado/);
  assert.match(run(ws, home, ['/onde'], { ULTRAVIL_STATE_PASSWORD: 'frase incorreta testada' }).stderr, /senha de estado incorreta/);
  const undo = run(ws, home, ['--yes', '/undo', checkpoint], env);
  assert.equal(undo.status, 0, undo.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('memória pode ser lembrada, editada, exportada criptografada e esquecida', () => {
  const { ws, home } = setup();
  const add = run(ws, home, ['/lembrar', 'prefiro respostas curtas']);
  assert.equal(add.status, 0, add.stderr + add.stdout);
  const id = (add.stdout.match(/mem_[a-z0-9_]+/) || [])[0];
  assert.ok(id, add.stdout);
  const edit = run(ws, home, ['/memoria', 'editar', id, 'prefiro respostas muito curtas']);
  assert.equal(edit.status, 0, edit.stderr + edit.stdout);
  const exp = run(ws, home, ['/exportar-memoria'], { ULTRAVIL_MASTER_PASSWORD: 'senha-teste-123' });
  assert.equal(exp.status, 0, exp.stderr + exp.stdout);
  const file = (exp.stdout.match(/criptografada:\s*(.+?)\s*$/) || [])[1];
  assert.ok(file, exp.stdout);
  const raw = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(raw, /respostas muito curtas/);
  const rm = run(ws, home, ['--yes', '/esquecer', id]);
  assert.equal(rm.status, 0, rm.stderr + rm.stdout);
  const list = run(ws, home, ['/memoria', 'buscar', 'respostas muito curtas']);
  assert.equal(list.status, 0, list.stderr);
  assert.doesNotMatch(list.stdout, /prefiro respostas muito curtas/);
});

test('fila persistente executa comando e registra resultado', () => {
  const { ws, home } = setup();
  const add = run(ws, home, ['--yes', '/fila', 'add', '/escrever fila.txt conteudo-da-fila']);
  assert.equal(add.status, 0, add.stderr + add.stdout);
  const runOne = run(ws, home, ['--yes', '/fila', 'run']);
  assert.equal(runOne.status, 0, runOne.stderr + runOne.stdout);
  assert.equal(fs.readFileSync(path.join(ws, 'fila.txt'), 'utf8'), 'conteudo-da-fila\n');
  const list = run(ws, home, ['/fila', 'list']);
  assert.match(list.stdout, /completed|concluída/);
});

test('skills padrão, macro e snippets funcionam localmente', () => {
  const { ws, home } = setup();
  const inst = run(ws, home, ['/skills', 'instalar']);
  assert.equal(inst.status, 0, inst.stderr + inst.stdout);
  assert.match(run(ws, home, ['/skills', 'list']).stdout, /padrao-vant-noir/);
  const macro = run(ws, home, ['/macro', 'salvar', 'oi', '/ler README.md']);
  assert.equal(macro.status, 0, macro.stderr + macro.stdout);
  assert.match(run(ws, home, ['/macro', 'list']).stdout, /oi/);
  const snip = run(ws, home, ['/snippets', 'salvar', 'base', 'texto-base']);
  assert.equal(snip.status, 0, snip.stderr + snip.stdout);
  assert.match(run(ws, home, ['/snippets', 'usar', 'base']).stdout, /texto-base/);
});

test('modo privado persiste e bloqueia GitHub externo', () => {
  const { ws, home } = setup();
  assert.equal(run(ws, home, ['/privado', 'on']).status, 0);
  const gh = run(ws, home, ['/github', 'status']);
  assert.notEqual(gh.status, 0);
  assert.match(gh.stderr + gh.stdout, /modo privado/);
  assert.match(run(ws, home, ['/privado']).stdout, /on/);
});

test('scanner de segredos bloqueia push antes de chamar remote', () => {
  const { ws, home } = setup();
  spawnSync('git', ['init'], { cwd: ws, encoding: 'utf8' });
  fs.writeFileSync(path.join(ws, 'leak.txt'), `ghp_${'a'.repeat(40)}`);
  spawnSync('git', ['add', 'leak.txt'], { cwd: ws, encoding: 'utf8' });
  const push = run(ws, home, ['--yes', '/git', 'push']);
  assert.notEqual(push.status, 0);
  assert.match(push.stderr + push.stdout, /scanner de segredos bloqueou push/);
});

test('TUI gera moldura vant noir compacta', () => {
  const { noirFrame } = require('../dist/tui.js');
  const out = noirFrame('ULTRAVIL // vant noir', '1 chat\n2 arquivos', 34);
  assert.match(out, /ULTRAVIL/);
  assert.match(out, /\+-+\+/);
});
