const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { GitHubRepoAdmin, scanBareRepoSecrets } = require('../dist/github/admin.js');
const { GitHubClient, GitHubHttpError } = require('../dist/github/client.js');
const { backupGithubRepo } = require('../dist/github/backup.js');

const git = (cwd, args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
};

const makeBare = (content = 'seguro\n') => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-admin-'));
  const work = path.join(base, 'work');
  const bare = path.join(base, 'mirror.git');
  fs.mkdirSync(work);
  git(work, ['init']);
  fs.writeFileSync(path.join(work, 'a.txt'), content);
  git(work, ['add', 'a.txt']);
  git(work, ['-c', 'user.name=Teste', '-c', 'user.email=teste@example.com', 'commit', '-m', 'test: inicial']);
  git(work, ['clone', '--bare', work, bare]);
  return { base, bare };
};

const fakeClient = (state) => ({
  calls: [],
  viewer: async () => ({ login: 'dono' }),
  repo: async (full) => {
    if (!state.repos[full]) throw new Error('GitHub HTTP 404: not found');
    return state.repos[full];
  },
  createUserRepo: async (name, description, isPrivate) => {
    state.calls?.push?.('create');
    state.repos[`dono/${name}`] = { full_name: `dono/${name}`, private: isPrivate, description, permissions: { admin: true }, html_url: `https://example/${name}` };
    return state.repos[`dono/${name}`];
  },
  branch: async (full, name) => {
    const row = state.branches?.[`${full}#${name}`];
    if (!row) throw new Error('GitHub HTTP 404: not found');
    return row;
  },
  gitRef: async (full, ref) => {
    const row = state.refs?.[`${full}#${ref}`];
    if (!row) throw new Error('GitHub HTTP 404: not found');
    return row;
  },
  deleteRef: async (full, ref) => {
    state.calls?.push?.(`delete:${ref}`);
    delete state.refs[`${full}#${ref}`];
    return {};
  },
  updateRepo: async (full, fields) => {
    state.calls?.push?.('update');
    const current = state.repos[full];
    Object.assign(current, fields);
    if (fields.name) {
      const nextFull = `${full.split('/')[0]}/${fields.name}`;
      current.full_name = nextFull;
      state.repos[nextFull] = current;
      delete state.repos[full];
    }
    return current;
  },
});

test('repo-create é dry-run, idempotente e cria privado com verificação', async () => {
  const state = { repos: {}, calls: [] };
  const fake = fakeClient(state);
  fake.calls = state.calls;
  const admin = new GitHubRepoAdmin(fake);
  const dry = await admin.createPrivateRepo('novo', 'desc', async () => false, true);
  assert.match(dry, /dry-run/);
  assert.equal(state.calls.length, 0);
  const created = await admin.createPrivateRepo('novo', 'desc', async () => true);
  assert.match(created, /verificado/);
  assert.equal(state.repos['dono/novo'].private, true);
  const again = await admin.createPrivateRepo('novo', 'desc', async () => false);
  assert.match(again, /idempotente/);
});

test('repo-delete planeja por padrão e exige backup, nome canônico, DELETE e HTTP 404 nessa ordem', async (t) => {
  const calls = [];
  const repo = { id: 42, full_name: 'Dono/App', permissions: { admin: true } };
  let gone = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.match(url, /^https:\/\/github\.example\/repos\/dono\/app$/i);
    if (init.method === 'DELETE') {
      assert.equal(init.headers.authorization, 'Bearer token-separado');
      calls.push('DELETE');
      gone = true;
      return new Response(null, { status: 204 });
    }
    assert.equal(init.headers.authorization, 'Bearer token-leitura');
    calls.push(gone ? 'GET 404' : 'GET 200');
    return gone ? new Response(null, { status: 404 }) : Response.json(repo);
  });
  const admin = new GitHubRepoAdmin(new GitHubClient(() => 'token-leitura', 'https://github.example'));
  const elevated = new GitHubClient(() => 'token-separado', 'https://github.example');
  assert.match(await admin.deleteRepoGuarded('dono/app'), /dry-run/);
  assert.deepEqual(calls, ['GET 200']);
  calls.length = 0;
  const out = await admin.deleteRepoGuarded('dono/app', {
    backup: async (fullName) => {
      calls.push('backup');
      assert.equal(fullName, repo.full_name);
      return { mirror: 'espelho.git', metadata: 'metadata.json' };
    },
    confirm: async (message, fullName) => {
      calls.push('confirmar');
      assert.equal(fullName, repo.full_name);
      assert.match(message, /espelho\.git/);
      return true;
    },
    deleteRepo: (fullName) => elevated.deleteRepo(fullName),
  });
  assert.match(out, /verificado: Dono\/App apagado \(HTTP 404\)/);
  assert.deepEqual(calls, ['GET 200', 'backup', 'confirmar', 'GET 200', 'DELETE', 'GET 404']);
  assert.match(await admin.deleteRepoGuarded('dono/app'), /ausente ou inacessível/);
});

test('repo-delete bloqueia sem admin, backup ou confirmação e não confunde HTTP 403 com 404', async () => {
  const repo = { id: 42, full_name: 'dono/app', permissions: { admin: false } };
  let deleted = false;
  const admin = new GitHubRepoAdmin({
    repo: async () => {
      if (deleted) throw new GitHubHttpError(403, 'texto com 404');
      return repo;
    },
  });
  const apply = {
    backup: async () => ({ mirror: 'espelho.git', metadata: 'metadata.json' }),
    confirm: async () => false,
    deleteRepo: async () => { deleted = true; },
  };
  await assert.rejects(admin.deleteRepoGuarded('dono/app', apply), /permissão admin/);
  repo.permissions.admin = true;
  await assert.rejects(admin.deleteRepoGuarded('dono/app', { ...apply, backup: async () => { throw new Error('backup falhou'); } }), /backup falhou/);
  await assert.rejects(admin.deleteRepoGuarded('dono/app', apply), /ação não confirmada/);
  assert.equal(deleted, false);
  await assert.rejects(admin.deleteRepoGuarded('dono/app', { ...apply, confirm: async () => true }), /HTTP 403/);
  assert.equal(deleted, true);
});

test('backup para exclusão valida o espelho e pagina metadados ou bloqueia em caso de cobertura incompleta', async () => {
  const { base, bare } = makeBare();
  let withArtifacts = false;
  const fake = {
    repo: async (name) => ({ full_name: name, has_wiki: false, has_discussions: false, has_pages: false }),
    api: async (url) => {
      if (url.includes('/issues?state=all')) {
        return url.endsWith('page=1') ? Array.from({ length: 100 }, (_, number) => ({ number })) : [{ number: 100 }];
      }
      for (const [endpoint, key] of [['runs', 'workflow_runs'], ['workflows', 'workflows'], ['secrets', 'secrets'], ['variables', 'variables'], ['artifacts', 'artifacts']]) {
        if (url.includes(`/actions/${endpoint}?`)) {
          const rows = withArtifacts && endpoint === 'artifacts' ? [{ id: 1 }] : [];
          return { [key]: rows, total_count: rows.length };
        }
      }
      return [];
    },
  };
  const result = await backupGithubRepo(fake, base, 'dono/app', bare, true);
  assert.ok(fs.existsSync(result.mirror));
  assert.equal(JSON.parse(fs.readFileSync(result.metadata, 'utf8')).issues.length, 101);
  withArtifacts = true;
  await assert.rejects(backupGithubRepo(fake, base, 'dono/app', bare, true), /actions\/artifacts/);
});

test('tornar público exige backup antes do PATCH, scanner limpo e verificação', async () => {
  const { bare } = makeBare('seguro\n');
  const state = { repos: { 'dono/app': { full_name: 'dono/app', private: true, permissions: { admin: true } } }, calls: [] };
  const fake = fakeClient(state);
  fake.calls = state.calls;
  const admin = new GitHubRepoAdmin(fake);
  let backupCalled = false;
  const out = await admin.setVisibility('dono/app', 'public', async () => true, false, async () => {
    backupCalled = true;
    assert.equal(state.calls.includes('update'), false);
    return { mirror: bare, metadata: 'meta.json' };
  });
  assert.equal(backupCalled, true);
  assert.equal(state.repos['dono/app'].private, false);
  assert.match(out, /verificado/);
});

test('scanner de segredos no espelho bloqueia tornar público antes do PATCH', async () => {
  const secret = `token = "ghp_${'a'.repeat(24)}"\n`;
  const { base, bare } = makeBare(secret);
  const work = path.join(base, 'work');
  fs.writeFileSync(path.join(work, 'a.txt'), 'segredo removido do HEAD\n');
  git(work, ['add', 'a.txt']);
  git(work, ['-c', 'user.name=Teste', '-c', 'user.email=teste@example.com', 'commit', '-m', 'test: remove segredo do head']);
  git(bare, ['fetch', 'origin']);
  assert.deepEqual(scanBareRepoSecrets(bare), ['a.txt']);
  const state = { repos: { 'dono/app': { full_name: 'dono/app', private: true, permissions: { admin: true } } }, calls: [] };
  const fake = fakeClient(state);
  fake.calls = state.calls;
  const admin = new GitHubRepoAdmin(fake);
  await assert.rejects(
    admin.setVisibility('dono/app', 'public', async () => true, false, async () => ({ mirror: bare, metadata: 'meta' })),
    /possíveis segredos/,
  );
  assert.equal(state.repos['dono/app'].private, true);
  assert.equal(state.calls.includes('update'), false);
});

test('visibilidade exige permissão admin e é idempotente', async () => {
  const state = { repos: { 'dono/app': { full_name: 'dono/app', private: false, permissions: { admin: false } } }, calls: [] };
  const fake = fakeClient(state);
  fake.calls = state.calls;
  const admin = new GitHubRepoAdmin(fake);
  await assert.rejects(admin.setVisibility('dono/app', 'private', async () => true, true), /permissão admin/);
  state.repos['dono/app'].permissions.admin = true;
  const same = await admin.setVisibility('dono/app', 'public', async () => false, false);
  assert.match(same, /idempotente/);
  assert.equal(state.calls.length, 0);
});

test('rename é dry-run, exige admin e verifica novo nome sem repetir escrita idempotente', async () => {
  const state = { repos: { 'dono/app': { full_name: 'dono/app', name: 'app', private: true, permissions: { admin: true } } }, calls: [] };
  const fake = fakeClient(state);
  fake.calls = state.calls;
  const admin = new GitHubRepoAdmin(fake);
  const dry = await admin.renameRepo('dono/app', 'app2', async () => false, true);
  assert.match(dry, /dry-run/);
  assert.equal(state.calls.length, 0);
  await assert.rejects(admin.renameRepo('dono/app', 'nome inválido', async () => true), /nome de repositório inválido/);
  const out = await admin.renameRepo('dono/app', 'app2', async () => true);
  assert.match(out, /renomeado para dono\/app2/);
  assert.equal(state.repos['dono/app'], undefined);
  assert.equal(state.repos['dono/app2'].name, 'app2');
  const again = await admin.renameRepo('dono/app2', 'app2', async () => false);
  assert.match(again, /idempotente/);
  assert.equal(state.calls.filter((x) => x === 'update').length, 1);

  const denied = { repos: { 'dono/x': { full_name: 'dono/x', name: 'x', permissions: { admin: false } } }, calls: [] };
  const deniedAdmin = new GitHubRepoAdmin(fakeClient(denied));
  await assert.rejects(deniedAdmin.renameRepo('dono/x', 'y', async () => true), /permissão admin/);
});

test('archive é idempotente, confirmado e verificável nos dois sentidos', async () => {
  const state = { repos: { 'dono/app': { full_name: 'dono/app', name: 'app', archived: false, permissions: { admin: true } } }, calls: [] };
  const fake = fakeClient(state);
  fake.calls = state.calls;
  const admin = new GitHubRepoAdmin(fake);
  const dry = await admin.setArchived('dono/app', true, async () => false, true);
  assert.match(dry, /dry-run/);
  assert.equal(state.repos['dono/app'].archived, false);
  const out = await admin.setArchived('dono/app', true, async () => true);
  assert.match(out, /arquivado/);
  assert.equal(state.repos['dono/app'].archived, true);
  const same = await admin.setArchived('dono/app', true, async () => false);
  assert.match(same, /idempotente/);
  const back = await admin.setArchived('dono/app', false, async () => true);
  assert.match(back, /desarquivado/);
  assert.equal(state.repos['dono/app'].archived, false);
  assert.equal(state.calls.filter((x) => x === 'update').length, 2);
});

test('delete de branch/tag exige backup antes do DELETE, bloqueia padrão/protegida e verifica 404', async () => {
  const state = {
    repos: { 'dono/app': { full_name: 'dono/app', name: 'app', default_branch: 'main', permissions: { admin: true, push: true } } },
    branches: {
      'dono/app#main': { name: 'main', protected: false },
      'dono/app#feat': { name: 'feat', protected: false },
      'dono/app#hotfix': { name: 'hotfix', protected: true },
    },
    refs: {
      'dono/app#heads/main': { object: { sha: 'mainsha' } },
      'dono/app#heads/feat': { object: { sha: 'featsha' } },
      'dono/app#heads/hotfix': { object: { sha: 'hotsha' } },
      'dono/app#tags/v1': { object: { sha: 'tagsha' } },
    },
    calls: [],
  };
  const fake = fakeClient(state);
  fake.calls = state.calls;
  const admin = new GitHubRepoAdmin(fake);
  let deletesBeforeBackup = 0;
  const backupRunner = async () => {
    assert.equal(state.calls.filter((x) => String(x).startsWith('delete:')).length, deletesBeforeBackup);
    deletesBeforeBackup++;
    return { mirror: makeBare('seguro\n').bare, metadata: 'meta.json' };
  };
  await assert.rejects(admin.deleteRefGuarded('dono/app', 'branch', 'main', async () => true, false, backupRunner), /branch padrão/);
  await assert.rejects(admin.deleteRefGuarded('dono/app', 'branch', 'hotfix', async () => true, false, backupRunner), /branch protegida/);
  const dry = await admin.deleteRefGuarded('dono/app', 'branch', 'feat', async () => false, true, backupRunner);
  assert.match(dry, /PLANO IRREVERSÍVEL/);
  assert.equal(state.refs['dono/app#heads/feat'] !== undefined, true);
  const out = await admin.deleteRefGuarded('dono/app', 'branch', 'feat', async () => true, false, backupRunner);
  assert.match(out, /verificado/);
  assert.equal(state.refs['dono/app#heads/feat'], undefined);
  const again = await admin.deleteRefGuarded('dono/app', 'branch', 'feat', async () => false, false, backupRunner);
  assert.match(again, /idempotente/);
  const tag = await admin.deleteRefGuarded('dono/app', 'tag', 'v1', async () => true, false, backupRunner);
  assert.match(tag, /tag v1 apagada/);
  assert.equal(state.refs['dono/app#tags/v1'], undefined);
  assert.deepEqual(state.calls.filter((x) => String(x).startsWith('delete:')), ['delete:heads/feat', 'delete:tags/v1']);
});
