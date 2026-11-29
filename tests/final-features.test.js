const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const cliEntry = path.join(root, 'dist', 'cli.js');

const temp = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-final-'));
  const ws = path.join(base, 'ws');
  const home = path.join(base, 'home');
  fs.mkdirSync(ws, { recursive: true });
  return { base, ws, home };
};

const cli = (ws, home, args, env = {}) => spawnSync(process.execPath, [cliEntry, ...args], {
  cwd: ws,
  encoding: 'utf8',
  env: { ...process.env, ...env, ULTRAVIL_HOME: home, ULTRAVIL_MOCK_ROUTES: '1', NO_COLOR: '1' },
});

const git = (ws, args) => {
  const r = spawnSync('git', args, { cwd: ws, encoding: 'utf8' });
  assert.equal(r.status, 0, `${args.join(' ')}\n${r.stdout}${r.stderr}`);
  return r.stdout.trim();
};

const initRepo = (ws) => {
  git(ws, ['init']);
  fs.writeFileSync(path.join(ws, 'alvo.txt'), 'cor vermelha\n');
  git(ws, ['add', 'alvo.txt']);
  git(ws, ['-c', 'user.name=Teste', '-c', 'user.email=teste@example.com', 'commit', '-m', 'test: inicial']);
};

test('agente cria branch automática ultravil antes de editar em repo limpo', () => {
  const { ws, home } = temp();
  initRepo(ws);
  const r = cli(ws, home, ['--yes', 'edite alvo.txt trocando vermelha por azul']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const branch = git(ws, ['branch', '--show-current']);
  assert.match(branch, /^ultravil\/edite-alvo-txt/);
  assert.equal(fs.readFileSync(path.join(ws, 'alvo.txt'), 'utf8'), 'cor azul\n');
});

test('hunks são listados e um trecho pode ser rejeitado sem perder o outro', () => {
  const { ws, home } = temp();
  git(ws, ['init']);
  const original = ['linha1', 'linha2', 'linha3', 'linha4', 'linha5', 'linha6', 'linha7', 'linha8', 'linha9', 'linha10', 'linha11', 'linha12'].join('\n') + '\n';
  fs.writeFileSync(path.join(ws, 'h.txt'), original);
  git(ws, ['add', 'h.txt']);
  git(ws, ['-c', 'user.name=Teste', '-c', 'user.email=teste@example.com', 'commit', '-m', 'test: inicial']);
  const changed = original.replace('linha1', 'linha1 mudada').replace('linha12', 'linha12 mudada');
  fs.writeFileSync(path.join(ws, 'h.txt'), changed);
  const list = cli(ws, home, ['/hunks']);
  assert.equal(list.status, 0, list.stderr + list.stdout);
  assert.match(list.stdout, /1\. h\.txt/);
  const reject = cli(ws, home, ['--yes', '/rejeitar-hunks', '1']);
  assert.equal(reject.status, 0, reject.stderr + reject.stdout);
  const final = fs.readFileSync(path.join(ws, 'h.txt'), 'utf8');
  assert.match(final, /linha1\r?\n/);
  assert.doesNotMatch(final, /linha1 mudada/);
  assert.match(final, /linha12 mudada/);
});

test('backup GitHub exporta metadata sem token usando cliente simulado', async () => {
  const { backupGithubRepo } = require('../dist/github/backup.js');
  const calls = [];
  const fake = {
    repo: async (repo) => ({ full_name: repo, private: true }),
    api: async (p) => {
      calls.push(p);
      if (p.includes('/issues/comments')) return [{ id: 10, body: 'comentario' }];
      if (p.includes('/pulls/comments')) return [{ id: 11, body: 'review' }];
      if (p.match(/\/pulls\/2\/reviews/)) return [{ id: 12, state: 'COMMENTED' }];
      if (p.includes('/releases')) return [{ id: 13, tag_name: 'v1' }];
      if (p.includes('/issues')) return [{ id: 1, number: 1 }];
      if (p.includes('/pulls')) return [{ id: 2, number: 2 }];
      if (p.includes('/workflows')) return { workflows: [] };
      return { workflow_runs: [] };
    },
  };
  const { ws } = temp();
  const bare = path.join(ws, 'origin.git');
  const work = path.join(ws, 'work');
  fs.mkdirSync(work);
  git(work, ['init']);
  fs.writeFileSync(path.join(work, 'a.txt'), 'a\n');
  git(work, ['add', 'a.txt']);
  git(work, ['-c', 'user.name=Teste', '-c', 'user.email=teste@example.com', 'commit', '-m', 'test: inicial']);
  git(work, ['clone', '--bare', work, bare]);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-backup-'));
  const backupRoot = path.join(base, 'backup');
  const result = await backupGithubRepo(fake, backupRoot, 'teste/repo', bare);
  assert.equal(result.ok, true);
  assert.ok(fs.existsSync(result.mirror));
  const metadata = JSON.parse(fs.readFileSync(result.metadata, 'utf8'));
  assert.equal(metadata.repo.full_name, 'teste/repo');
  assert.equal(metadata.issues[0].number, 1);
  assert.equal(metadata.pulls[0].number, 2);
  assert.equal(metadata.issue_comments[0].id, 10);
  assert.equal(metadata.review_comments[0].id, 11);
  assert.equal(metadata.pr_reviews['2'][0].id, 12);
  assert.equal(metadata.releases[0].tag_name, 'v1');
  assert.ok(calls.some((x) => x.includes('/issues') && x.includes('per_page=100')));
  assert.ok(calls.some((x) => x.includes('/pulls') && x.includes('per_page=100')));
  const { StateCipher } = require('../dist/core/state-cipher.js');
  const passphrase = 'frase local de teste';
  const encrypted = await backupGithubRepo(fake, backupRoot, 'teste/repo', bare, false, passphrase);
  const envelope = fs.readFileSync(encrypted.metadata);
  assert.equal(encrypted.metadata, result.metadata);
  assert.match(envelope.toString('utf8'), /^ULTRAVIL-SEALED/);
  assert.equal(envelope.includes('comentario'), false);
  const opened = StateCipher.forFile(passphrase, 'github-metadata:teste__repo', envelope).open(envelope);
  assert.equal(JSON.parse(opened.toString()).issue_comments[0].id, 10);
});
