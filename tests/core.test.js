const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { openDatabase } = require('../dist/core/db');
const { colorDiff } = require('../dist/core/diffreview');

const root = path.resolve(__dirname, '..');
const cliEntry = path.join(root, 'dist', 'cli.js');
const node = process.execPath;

const setup = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-test-'));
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

test('diff interativo destaca adições e remoções sem retransmitir controles do arquivo', () => {
  const colored = colorDiff('@@ -1 +1 @@\n-old\x1b[2J\n+new');
  assert.equal(colored, '\x1b[36m@@ -1 +1 @@\x1b[0m\n\x1b[31m-old\x1b[0m\n\x1b[32m+new\x1b[0m');
});

test('doctor funciona e cria sqlite local', () => {
  const { ws, home } = setup();
  const r = run(ws, home, ['doctor']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /sqlite:/);
  assert.ok(fs.existsSync(path.join(home, 'ultravil.db')));
});

test('CLI só roda scripts pós-edição com --auto-validar', (t) => {
  const { base, ws, home } = setup();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.writeFileSync(path.join(ws, 'package.json'), JSON.stringify({ scripts: {
    test: 'node -e "if (process.env.TEST_API_KEY) process.exit(7); console.log(12345)"',
  } }));
  const off = run(ws, home, ['--mode', 'auto', '/escrever', 'sample.js', '42;']);
  assert.equal(off.status, 0, off.stderr);
  assert.doesNotMatch(off.stdout, /12345/);
  const on = run(ws, home, ['--mode', 'auto', '--auto-validar', '/anexar', 'sample.js', '43;'], { TEST_API_KEY: 'fixture' });
  assert.equal(on.status, 0, on.stderr);
  assert.match(on.stdout, /validação automática: passou[\s\S]*12345/);
});

test('push valida a branch limpa e impede envio com teste falho ou segredo histórico', (t) => {
  const { base, ws, home } = setup();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const remote = path.join(base, 'remote');
  fs.mkdirSync(remote);
  const git = (cwd, ...args) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const save = (file, value) => fs.writeFileSync(path.join(ws, file), value);
  const commit = (message) => git(ws, '-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-m', message);
  const script = (code) => save('package.json', JSON.stringify({ scripts: { test: `node -e "process.exit(${code})"` } }));
  git(remote, 'init', '--bare');
  git(ws, 'init', '-b', 'feature');
  git(ws, 'remote', 'add', 'origin', remote);
  script(9);
  git(ws, 'add', 'package.json');
  commit('test fails');
  const push = () => run(ws, home, ['--yes', '--mode', 'auto', '/git', 'push', 'origin', 'feature']);
  const failed = push();
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /publicação bloqueada: validação falhou/);
  assert.equal(git(remote, 'for-each-ref'), '');
  script(0);
  git(ws, 'add', 'package.json');
  commit('test passes');
  const passed = push();
  assert.equal(passed.status, 0, passed.stderr);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/feature'), git(ws, 'rev-parse', 'HEAD'));
  const published = git(remote, 'rev-parse', 'refs/heads/feature');
  save('old.txt', 'ghp_' + 'x'.repeat(30));
  git(ws, 'add', 'old.txt');
  commit('old content');
  git(ws, 'rm', 'old.txt');
  commit('remove old content');
  const blocked = push();
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /possível segredo no conteúdo do histórico/);
  assert.equal(git(remote, 'rev-parse', 'refs/heads/feature'), published);
});

test('estado opcional cifra o SQLite e backups, abre com a mesma frase e rejeita acesso indevido', (t) => {
  const { base, ws, home } = setup();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const file = path.join(ws, 'sample.txt');
  const expected = 'estado inicial que não deve aparecer no backup';
  const env = { ULTRAVIL_STATE_PASSWORD: 'frase longa de teste' };
  const invoke = (args, options = env) => run(ws, home, args, options);
  fs.writeFileSync(file, expected);
  const edit = invoke(['--mode', 'auto', '/escrever', 'sample.txt', 'dado privado de teste']);
  assert.equal(edit.status, 0, edit.stderr);
  const checkpoint = /checkpoint: (ckpt_[\w]+)/.exec(edit.stdout)[1];
  const dir = path.join(home, 'backups', checkpoint);
  const dbFile = path.join(home, 'ultravil.db');
  const sealed = fs.readFileSync(dbFile);
  assert.match(sealed.subarray(0, 18).toString(), /^ULTRAVIL-SEALED-1/);
  assert.equal(sealed.includes(Buffer.from('dado privado de teste')), false);
  const backup = fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]));
  assert.equal(backup.includes(Buffer.from(expected)), false);
  assert.match(invoke(['/doutor'], { ULTRAVIL_STATE_PASSWORD: '' }).stderr, /pelo menos 12/);
  assert.match(invoke(['/doutor'], { ULTRAVIL_STATE_PASSWORD: 'frase errada de teste' }).stderr, /senha de estado incorreta/);
  assert.deepEqual(fs.readFileSync(dbFile), sealed);
  const diff = invoke(['/diff', checkpoint]);
  assert.equal(diff.status, 0, diff.stderr);
  assert.match(diff.stdout, /-estado inicial/);
  const undo = invoke(['--mode', 'auto', '--yes', '/undo', checkpoint]);
  assert.equal(undo.status, 0, undo.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), expected);
});

test('launcher instalado por symlink executa /doutor', { skip: process.platform === 'win32' }, () => {
  const { ws, home } = setup();
  const installed = path.join(ws, 'ultravil');
  fs.symlinkSync(path.join(root, 'bin', 'ultravil'), installed);
  const r = spawnSync(installed, ['/doutor'], {
    cwd: ws,
    encoding: 'utf8',
    env: { ...process.env, ULTRAVIL_HOME: home, PATH: `${path.dirname(node)}${path.delimiter}${process.env.PATH}` },
  });
  assert.equal(r.status, 0, r.error?.message || r.stderr);
  assert.match(r.stdout, /sqlite: (node:sqlite|sql\.js-wasm)/);
});

test('/limpar chama o Clean Select separado, só com --scan e por pedido direto', () => {
  const { base, ws, home } = setup();
  const cleaner = path.join(base, 'clean select');
  fs.mkdirSync(path.join(cleaner, 'src'), { recursive: true });
  fs.writeFileSync(path.join(cleaner, 'src', 'main.ts'), `
    if (process.argv.slice(2).join(' ') !== '--scan' || process.env.GITHUB_TOKEN ||
        process.env.CLEAN_SELECT_HOME === 'lixeira-real') process.exit(2);
    console.log('relatório simulado');
  `);
  const env = { ULTRAVIL_CLEAN_SELECT_DIR: cleaner, CLEAN_SELECT_HOME: 'lixeira-real', GITHUB_TOKEN: 'credencial-falsa' };
  const scan = run(ws, home, ['limpar'], env);
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major > 22 || (major === 22 && minor >= 18)) {
    assert.equal(scan.status, 0, scan.stderr);
    assert.match(scan.stdout, /relatório simulado/);
    assert.ok(!fs.readdirSync(home).some((entry) => entry.startsWith('clean-select-')));
  } else {
    assert.notEqual(scan.status, 0);
    assert.match(scan.stderr, /requer Node.js >= 22.18/);
  }
  assert.match(run(ws, home, ['/limpar --apply'], env).stderr, /somente relatório/);
  assert.equal(run(ws, home, ['/macro salvar limpa /limpar'], env).status, 0);
  const macro = run(ws, home, ['/macro limpa'], env);
  assert.notEqual(macro.status, 0);
  assert.match(macro.stderr, /digite \/limpar diretamente/);
});

test('repo-delete --apply sem confirmação digitável bloqueia antes de acessar o GitHub, mesmo com --yes', () => {
  const { ws, home } = setup();
  const r = run(ws, home, ['--yes', '--mode', 'auto', 'github', 'repo-delete', 'dono/app', '--apply']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /exige sessão interativa e confirmação digitada/);
});

test('cofre interativo oculta a credencial, não a deixa no histórico e permite sair', { skip: process.platform !== 'linux', timeout: 8000 }, async (t) => {
  if (spawnSync('script', ['--version']).error?.code === 'ENOENT') return t.skip('script (util-linux) indisponível');
  const { ws, home } = setup();
  const fixture = 'segredo-ficticio-para-pty';
  const child = spawn('script', ['-qec', 'exec "$ULTRAVIL_TEST_NODE" "$ULTRAVIL_TEST_CLI"', '/dev/null'], {
    cwd: ws,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      ULTRAVIL_HOME: home,
      ULTRAVIL_MASTER_PASSWORD: 'senha-ficticia-para-pty',
      ULTRAVIL_TEST_NODE: node,
      ULTRAVIL_TEST_CLI: cliEntry,
    },
  });
  t.after(() => child.kill());
  const dialogue = [
    ['uv[ask]> ', '/cofre init\n'],
    ['cofre inicializado', ''],
    ['uv[ask]> ', '/cofre definir GITHUB_DELETE_TOKEN\n'],
    ['segredo GITHUB_DELETE_TOKEN: ', `${fixture}\n`],
    ['segredo gravado no cofre', ''],
    ['uv[ask]> ', '\x1b[A\x15/sair\n'],
  ];
  let output = '';
  let cursor = 0;
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    output += chunk;
    while (dialogue.length) {
      const [prompt, answer] = dialogue[0];
      const position = output.indexOf(prompt, cursor);
      if (position < 0) break;
      cursor = position + prompt.length;
      dialogue.shift();
      if (answer) child.stdin.write(answer);
    }
  });
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  assert.equal(code, 0);
  assert.equal(dialogue.length, 0);
  assert.ok(!output.includes(fixture), 'credencial exibida no terminal');
  assert.ok(!fs.existsSync(path.join(home, 'ultravil.lock')));
});

test('SQLite persiste transações completas e não exporta alterações revertidas', async () => {
  const { base } = setup();
  const file = path.join(base, 'transaction.db');
  const db = await openDatabase(file);
  db.exec('CREATE TABLE values_test (value TEXT)');
  db.transaction(() => {
    db.run('INSERT INTO values_test VALUES (?)', ['commit']);
  });
  assert.throws(() => db.transaction(() => {
    db.run('INSERT INTO values_test VALUES (?)', ['rollback']);
    throw new Error('abortar');
  }), /abortar/);
  db.close();
  const reopened = await openDatabase(file);
  assert.deepEqual(reopened.all('SELECT value FROM values_test').map((row) => row.value), ['commit']);
  reopened.close();
});

test('leitura é permitida e escrita sem confirmação falha em ask', () => {
  const { ws, home } = setup();
  fs.writeFileSync(path.join(ws, 'a.txt'), 'alfa\n');
  const read = run(ws, home, ['read', 'a.txt']);
  assert.equal(read.status, 0, read.stderr + read.stdout);
  assert.match(read.stdout, /alfa/);
  const write = run(ws, home, ['write', 'b.txt', 'beta']);
  assert.notEqual(write.status, 0);
  assert.match(write.stderr + write.stdout, /ação não confirmada/);
});

test('write/edit/diff/undo usam checkpoint persistente', () => {
  const { ws, home } = setup();
  const w = run(ws, home, ['--yes', 'write', 'c.txt', 'abc']);
  assert.equal(w.status, 0, w.stderr + w.stdout);
  assert.equal(fs.readFileSync(path.join(ws, 'c.txt'), 'utf8'), 'abc\n');
  const ck = (w.stdout.match(/checkpoint: (ckpt_[a-z0-9_]+)/) || [])[1];
  assert.ok(ck, w.stdout);
  const e = run(ws, home, ['--yes', 'edit', 'c.txt', 'abc => xyz']);
  assert.equal(e.status, 0, e.stderr + e.stdout);
  assert.equal(fs.readFileSync(path.join(ws, 'c.txt'), 'utf8'), 'xyz\n');
  const u = run(ws, home, ['--yes', 'undo', ck]);
  assert.equal(u.status, 0, u.stderr + u.stdout);
  assert.ok(!fs.existsSync(path.join(ws, 'c.txt')));
});

test('memória redige segredos comuns', () => {
  const { ws, home } = setup();
  const token = 'ghp_' + 'a'.repeat(40);
  const r = run(ws, home, ['memory', 'add', 'token', token]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const list = run(ws, home, ['memory', 'list']);
  assert.match(list.stdout, /REDACTED_GITHUB_TOKEN/);
  assert.doesNotMatch(list.stdout, new RegExp(token));
});

test('política bloqueia .env, rm e injeção shell', () => {
  const { ws, home } = setup();
  fs.writeFileSync(path.join(ws, '.env'), 'TOKEN=x\n');
  for (const args of [
    ['read', '.env'],
    ['shell', 'rm a.txt'],
    ['shell', 'cat a.txt; rm a.txt'],
  ]) {
    const r = run(ws, home, args);
    assert.notEqual(r.status, 0, args.join(' '));
  }
});

test('ferramentas de arquivos bloqueiam .. e symlinks para fora ou para arquivos protegidos', (t) => {
  const { base, ws, home } = setup();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  fs.writeFileSync(path.join(base, 'outside.txt'), 'arquivo externo');
  assert.match(run(ws, home, ['read', '../outside.txt']).stderr, /fora do workspace/);
  if (process.platform === 'win32') return;
  fs.writeFileSync(path.join(ws, '.env'), 'texto protegido');
  fs.symlinkSync('.env', path.join(ws, 'alias.txt'));
  fs.symlinkSync(base, path.join(ws, 'external'), 'dir');
  assert.match(run(ws, home, ['read', 'alias.txt']).stderr, /arquivo protegido/);
  assert.match(run(ws, home, ['read', 'external/outside.txt']).stderr, /symlink.*fora/);
  assert.match(run(ws, home, ['--mode', 'auto', 'write', 'external/missing/nested.txt', 'teste']).stderr, /symlink.*fora/);
  assert.equal(fs.existsSync(path.join(base, 'missing')), false);
});

test('plan bloqueia exclusão mesmo com --yes; auto ainda exige confirmação para apagar', (t) => {
  const { base, ws, home } = setup();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const file = path.join(ws, 'sample.txt');
  fs.writeFileSync(file, 'dados');
  assert.match(run(ws, home, ['--mode', 'plan', '--yes', '/apagar', 'sample.txt']).stderr, /modo plan/);
  assert.match(run(ws, home, ['--mode', 'auto', '/apagar', 'sample.txt']).stderr, /confirma/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'dados');
  const result = run(ws, home, ['--mode', 'auto', 'write', 'created.txt', 'teste']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(path.join(ws, 'created.txt'), 'utf8'), 'teste\n');
});

test('atalhos de PR, issue, Actions e backup delegam ao GitHub e respeitam privado', (t) => {
  const { base, ws, home } = setup();
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  for (const [alias, target] of [['pr', 'prs'], ['issue', 'issues'], ['actions', 'actions'], ['backup', 'backup']]) {
    assert.match(run(ws, home, [alias]).stderr, new RegExp(`uso: /github ${target} dono/nome`));
    assert.match(run(ws, home, [`/${alias}`, 'owner/repo'], { ULTRAVIL_PRIVADO: '1' }).stderr, /modo privado.*GitHub bloqueado/);
  }
});

test('cofre criptografa valor e rejeita senha errada', () => {
  const { ws, home } = setup();
  const env = { ULTRAVIL_MASTER_PASSWORD: 'senha-teste-123', ULTRAVIL_SECRET_VALUE: 'segredo-super-privado' };
  const init = run(ws, home, ['vault', 'init'], env);
  assert.equal(init.status, 0, init.stderr + init.stdout);
  const set = run(ws, home, ['vault', 'definir', 'TESTE_CHAVE'], env);
  assert.equal(set.status, 0, set.stderr + set.stdout);
  const raw = fs.readFileSync(path.join(home, 'vault.json'), 'utf8');
  assert.doesNotMatch(raw, /segredo-super-privado/);
  assert.match(raw, /scrypt/);
  const bad = run(ws, home, ['vault', 'listar'], { ULTRAVIL_MASTER_PASSWORD: 'senha-errada-123' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr + bad.stdout, /senha mestra incorreta/);
});

test('estado da tarefa fica persistido com passos', () => {
  const { ws, home } = setup();
  fs.writeFileSync(path.join(ws, 'x.txt'), 'x\n');
  const r = run(ws, home, ['read', 'x.txt']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const tasks = run(ws, home, ['tasks']);
  assert.equal(tasks.status, 0);
  assert.match(tasks.stdout, /read x\.txt/);
  assert.match(tasks.stdout, /passo 1|passo 0/);
});
