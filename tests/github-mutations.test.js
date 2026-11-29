const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GitHubClient } = require('../dist/github/client');
const { GitHubMutations, parseGithubMutation } = require('../dist/github/mutations');
const { openDatabase, migrate } = require('../dist/core/db');
const { Store } = require('../dist/core/store');

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const notFound = () => json({ message: 'Not Found' }, 404);

const withGitHubMock = async (handler, fn) => {
  const calls = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    calls.push({ url: u, init, method: init.method || 'GET' });
    return handler(u, init);
  };
  try { return { out: await fn(calls), calls }; }
  finally { globalThis.fetch = old; }
};

const client = () => new GitHubClient((name) => name === 'GITHUB_TOKEN' ? 'token-teste' : undefined);
const repoBody = { full_name: 'Hats444/x', private: true, default_branch: 'main', archived: false, has_issues: true, permissions: { push: true } };
const confirmYes = async () => true;
const confirmNo = async () => false;

test('releases e proteção são leitura; workflow só dispara após confirmação', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);
  const { calls } = await withGitHubMock((u, init) => {
    const route = u.pathname.replace('/repos/Hats444/x', '');
    if (!route) return json(repoBody);
    if (route === '/releases' && u.searchParams.get('per_page') === '3') return json([{ tag_name: 'v1' }]);
    if (route === '/branches/feature%2Ftest/protection') return json({ enforce_admins: { enabled: true } });
    if (route === '/actions/workflows/ci.yml') return json({ id: 15, state: 'active' });
    if (route === '/branches/main') return json({ name: 'main' });
    if (route === '/actions/workflows/15/dispatches' && init.method === 'POST') {
      assert.deepEqual(JSON.parse(init.body), { ref: 'main' });
      return new Response(null, { status: 204 });
    }
    return notFound();
  }, async (calls) => {
    assert.equal((await gh.releases('Hats444/x', 3))[0].tag_name, 'v1');
    assert.equal((await gh.branchProtection('Hats444/x', 'feature/test')).enforce_admins.enabled, true);
    const dispatch = (opts) => mut.dispatchWorkflow('Hats444/x', 'ci.yml', 'main', opts);
    assert.match(await dispatch({ confirm: confirmNo, dryRun: true }), /DRY-RUN/);
    await assert.rejects(dispatch({ confirm: confirmNo }), /ação não confirmada/);
    assert.ok(calls.every(({ method }) => method === 'GET'));
    assert.match(await dispatch({ confirm: confirmYes }), /Dispatch aceito/);
  });
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 1);
});

test('journal GitHub recupera recibos e não repete escritas com resultado remoto incerto', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-gh-effects-'));
  const file = path.join(dir, 'state.db');
  let db = await openDatabase(file);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  migrate(db);
  let store = new Store(db, dir);
  const taskId = store.createTask('uma issue', 'ask');
  const uncertainTask = store.createTask('outra issue', 'ask');
  const input = { kind: 'issue-create', repo: 'Hats444/x', title: 'teste' };
  let writes = 0;
  const gh = {
    repo: async () => repoBody,
    createIssue: async () => ({ number: ++writes }),
    issue: async (_, number) => {
      if (number === 2) throw new Error('rede caiu após POST');
      return { number, title: input.title };
    },
  };
  let mut = new GitHubMutations(gh, store);
  const result = await mut.execute(input, { taskId, confirm: confirmYes });
  await assert.rejects(mut.execute(input, { taskId: uncertainTask, confirm: confirmYes }), /rede caiu/);
  db.close();
  db = await openDatabase(file);
  store = new Store(db, dir);
  mut = new GitHubMutations(gh, store);
  assert.equal(await mut.execute(input, { taskId, confirm: confirmNo }), result);
  assert.match(store.uncertainGithubEffect(uncertainTask), /^[0-9a-f]{64}$/);
  await assert.rejects(mut.execute({ ...input, title: 'reformulado' }, { taskId: uncertainTask, confirm: confirmYes }), /efeito GitHub incerto/);
  assert.equal(writes, 2);
});

test('release e ruleset fazem precheck e só escrevem depois de confirmar', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);
  await withGitHubMock((url, init) => {
    const route = url.pathname.replace('/repos/Hats444/x', '');
    if (!route) return json(repoBody);
    if (route === '/git/ref/tags/v1' || route === '/branches/main') return json({});
    if (route === '/rulesets' && !init.method) return json([{ id: 7 }]);
    if (route === '/rulesets/7') return json({ id: 7, name: 'proteção' });
    if (route === '/rulesets' && init.method === 'POST') {
      assert.deepEqual(JSON.parse(init.body), {
        name: 'proteção', target: 'branch', enforcement: 'active',
        conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
        rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
      });
      return json({ id: 7, name: 'proteção' }, 201);
    }
    if (route === '/releases' && init.method === 'POST') {
      assert.deepEqual(JSON.parse(init.body), { tag_name: 'v1', name: 'Primeira', body: 'notas' });
      return json({ id: 8, tag_name: 'v1' }, 201);
    }
    return notFound();
  }, async (calls) => {
    const release = (opts) => mut.createRelease('Hats444/x', 'v1', 'Primeira', 'notas', opts);
    const ruleset = (opts) => mut.createRuleset('Hats444/x', 'proteção', 'main', opts);
    assert.deepEqual(await gh.rulesets('Hats444/x'), [{ id: 7 }]);
    assert.equal((await gh.rulesets('Hats444/x', 7)).name, 'proteção');
    for (const run of [release, ruleset]) {
      assert.match(await run({ dryRun: true, confirm: () => assert.fail('dry-run não confirma') }), /DRY-RUN/);
      await assert.rejects(run({ confirm: confirmNo }), /ação não confirmada/);
    }
    assert.ok(calls.every(({ method }) => method === 'GET'));
    assert.match(await release({ confirm: confirmYes }), /Release criado: 8/);
    assert.match(await ruleset({ confirm: confirmYes }), /Ruleset criado: 7/);
    assert.equal(calls.at(-1).url.pathname, '/repos/Hats444/x/rulesets/7');
    assert.equal(calls.filter(({ method }) => method === 'POST').length, 2);
  });
});

test('ruleset em repo privado sem suporte informa HTTP 403 antes da confirmação ou escrita', async () => {
  const message = 'Upgrade to GitHub Pro or make this repository public to enable this feature.';
  const gh = client();
  const mut = new GitHubMutations(gh);
  const { calls } = await withGitHubMock((url) => {
    if (url.pathname.endsWith('/rulesets')) return json({ message }, 403);
    return json(repoBody);
  }, async () => {
    for (const dryRun of [true, false]) {
      await assert.rejects(
        mut.createRuleset('Hats444/x', 'proteção', 'main', { dryRun, confirm: () => assert.fail('não pode pedir confirmação') }),
        { message: `GitHub HTTP 403: ${message}` },
      );
    }
  });
  assert.equal(calls.filter(({ url }) => url.pathname.endsWith('/rulesets')).length, 2);
  assert.ok(calls.every(({ method }) => method === 'GET'));
});

test('dry-run de issue faz precheck, mas não executa POST nem pede confirmação', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);
  const { out, calls } = await withGitHubMock((u) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    return notFound();
  }, async () => mut.execute({ kind: 'issue-create', repo: 'Hats444/x', title: 'teste' }, { dryRun: true, confirm: confirmNo }));
  assert.match(out, /DRY-RUN/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.ok(calls.every((c) => !String(c.url).includes('token-teste')));
});

test('issue-create sem confirmação aborta antes de escrever', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);
  await withGitHubMock((u) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    return notFound();
  }, async (calls) => {
    await assert.rejects(() => mut.execute({ kind: 'issue-create', repo: 'Hats444/x', title: 'teste' }, { confirm: confirmNo }), /ação não confirmada/);
    assert.equal(calls.filter((c) => c.method === 'POST').length, 0);
  });
});

test('issue-create confirmado executa POST e verifica issue criada', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);
  const { out, calls } = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/issues' && init.method === 'POST') return json({ number: 5, title: 'teste', html_url: 'https://github.com/Hats444/x/issues/5' });
    if (u.pathname === '/repos/Hats444/x/issues/5') return json({ number: 5, title: 'teste', state: 'open' });
    return notFound();
  }, async () => mut.execute({ kind: 'issue-create', repo: 'Hats444/x', title: 'teste', body: 'corpo' }, { confirm: confirmYes }));
  assert.match(out, /verificado: issue #5 criada/);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
});

test('issue-comment confirmado executa POST e verifica comentário', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);
  const { out, calls } = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/issues/5' && !init.method) return json({ number: 5, title: 'teste', state: 'open' });
    if (u.pathname === '/repos/Hats444/x/issues/5/comments' && init.method === 'POST') return json({ id: 99, body: 'comentário' });
    if (u.pathname === '/repos/Hats444/x/issues/comments/99') return json({ id: 99, body: 'comentário' });
    return notFound();
  }, async () => mut.execute({ kind: 'issue-comment', repo: 'Hats444/x', issueNumber: 5, body: 'comentário' }, { confirm: confirmYes }));
  assert.match(out, /verificado: comentário 99 criado/);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
});

test('upsert-file em branch de trabalho grava backup local e verifica conteúdo', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-ghmut-'));
  const db = await openDatabase(path.join(base, 'state.db'));
  migrate(db);
  const store = new Store(db, base);
  const gh = client();
  const mut = new GitHubMutations(gh, store);
  let contentGets = 0;
  const oldContent = Buffer.from('antes', 'utf8').toString('base64');
  const newContent = Buffer.from('depois', 'utf8').toString('base64');
  const { out, calls } = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/branches/feature') return json({ name: 'feature', protected: false });
    if (u.pathname === '/repos/Hats444/x/contents/docs/a.txt' && !init.method) {
      contentGets++;
      return json({ sha: contentGets === 1 ? 'oldsha' : 'newsha', content: contentGets === 1 ? oldContent : newContent });
    }
    if (u.pathname === '/repos/Hats444/x/contents/docs/a.txt' && init.method === 'PUT') return json({ content: { sha: 'newsha' }, commit: { sha: 'abcdef123456', html_url: 'https://github.com/Hats444/x/commit/abcdef123456' } });
    return notFound();
  }, async () => mut.execute({ kind: 'upsert-file', repo: 'Hats444/x', branch: 'feature', path: 'docs/a.txt', content: 'depois', message: 'teste' }, { confirm: confirmYes }));
  assert.match(out, /backup: ghbak_/);
  assert.match(out, /verificado: commit abcdef12/);
  assert.equal(calls.filter((c) => c.method === 'PUT').length, 1);
  const backup = db.get('SELECT * FROM github_backups WHERE repo=? AND path=?', ['Hats444/x', 'docs/a.txt']);
  assert.equal(Buffer.from(String(backup.content_base64), 'base64').toString('utf8'), 'antes');
  db.close();
});

test('upsert-file bloqueia branch padrão, protegida e possível segredo', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);
  await withGitHubMock((u) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/branches/main') return json({ name: 'main', protected: false });
    if (u.pathname === '/repos/Hats444/x/branches/feature') return json({ name: 'feature', protected: true });
    return notFound();
  }, async () => {
    await assert.rejects(() => mut.execute({ kind: 'upsert-file', repo: 'Hats444/x', branch: 'main', path: 'a.txt', content: 'x', message: 'x' }, { dryRun: true, confirm: confirmYes }), /branch padrão bloqueada/);
    await assert.rejects(() => mut.execute({ kind: 'upsert-file', repo: 'Hats444/x', branch: 'feature', path: 'a.txt', content: 'x', message: 'x' }, { dryRun: true, confirm: confirmYes }), /branch protegida/);
  });
  await assert.rejects(() => mut.execute({ kind: 'upsert-file', repo: 'Hats444/x', branch: 'feature', path: 'a.txt', content: 'token=abcdef', message: 'x' }, { dryRun: true, confirm: confirmYes }), /possível segredo/);
});

test('branch-create e pr-create executam só após confirmação e verificam estado final', async () => {
  const gh = client();
  let validationCount = 0;
  let validationFails = true;
  const mut = new GitHubMutations(gh, undefined, (branch, sha) => {
    assert.equal(branch, 'feature');
    assert.equal(sha, 'feature123');
    validationCount++;
    if (validationFails) throw new Error('publicação bloqueada: validação falhou');
    return { output: 'lint e testes passaram' };
  });
  let branchExists = false;
  const first = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/git/ref/heads/main') return json({ object: { sha: 'base123' } });
    if (u.pathname === '/repos/Hats444/x/git/ref/heads/feature') return branchExists ? json({ object: { sha: 'base123' } }) : notFound();
    if (u.pathname === '/repos/Hats444/x/git/refs' && init.method === 'POST') { branchExists = true; return json({ ref: 'refs/heads/feature' }); }
    return notFound();
  }, async () => mut.execute({ kind: 'branch-create', repo: 'Hats444/x', branch: 'feature', base: 'main' }, { confirm: confirmYes }));
  assert.match(first.out, /verificado: branch feature criada/);
  assert.equal(first.calls.filter((c) => c.method === 'POST').length, 1);

  const second = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/branches/feature') return json({ name: 'feature', commit: { sha: 'feature123' } });
    if (u.pathname === '/repos/Hats444/x/pulls' && !init.method) return json([]);
    if (u.pathname === '/repos/Hats444/x/pulls' && init.method === 'POST') return json({ number: 7, html_url: 'https://github.com/Hats444/x/pull/7' });
    if (u.pathname === '/repos/Hats444/x/pulls/7') return json({ number: 7, head: { ref: 'feature' }, base: { ref: 'main' } });
    return notFound();
  }, async () => {
    const input = { kind: 'pr-create', repo: 'Hats444/x', branch: 'feature', base: 'main', title: 'teste' };
    assert.match(await mut.execute(input, { dryRun: true, confirm: confirmYes }), /DRY-RUN/);
    assert.equal(validationCount, 0);
    await assert.rejects(mut.execute(input, { confirm: confirmYes }), /publicação bloqueada/);
    validationFails = false;
    return mut.execute(input, { confirm: confirmYes });
  });
  assert.match(second.out, /verificado: PR #7 aberto/);
  assert.match(second.out, /lint e testes passaram/);
  assert.equal(validationCount, 2);
  assert.equal(second.calls.filter((c) => c.method === 'POST').length, 1);
});

test('issue-close e pr-review executam PATCH/POST e verificam estado final', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);
  let closed = false;
  const closeRun = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/issues/5' && init.method === 'PATCH') { closed = true; return json({ number: 5, state: 'closed' }); }
    if (u.pathname === '/repos/Hats444/x/issues/5') return json({ number: 5, title: 'teste', state: closed ? 'closed' : 'open' });
    return notFound();
  }, async () => mut.execute({ kind: 'issue-close', repo: 'Hats444/x', issueNumber: 5 }, { confirm: confirmYes }));
  assert.match(closeRun.out, /verificado: issue\/PR #5 fechada/);
  assert.equal(closeRun.calls.filter((c) => c.method === 'PATCH').length, 1);

  const reviewRun = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/pulls/7' && !init.method) return json({ number: 7, title: 'pr', state: 'open', draft: false, merged: false });
    if (u.pathname === '/repos/Hats444/x/pulls/7/reviews' && init.method === 'POST') return json({ id: 44, state: 'COMMENTED' });
    if (u.pathname === '/repos/Hats444/x/pulls/7/reviews') return json([{ id: 44, state: 'COMMENTED' }]);
    return notFound();
  }, async () => mut.execute({ kind: 'pr-review', repo: 'Hats444/x', issueNumber: 7, reviewEvent: 'COMMENT', body: 'ok' }, { confirm: confirmYes }));
  assert.match(reviewRun.out, /review COMMENTED registrada/);
  assert.equal(reviewRun.calls.filter((c) => c.method === 'POST').length, 1);
});

test('issue-edit, pr-edit e pr-close verificam alterações finais', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);
  const editIssue = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/issues/5' && init.method === 'PATCH') return json({ number: 5, title: 'novo', body: 'corpo novo' });
    if (u.pathname === '/repos/Hats444/x/issues/5') return json({ number: 5, title: 'novo', body: 'corpo novo', state: 'open' });
    return notFound();
  }, async () => mut.execute({ kind: 'issue-edit', repo: 'Hats444/x', issueNumber: 5, title: 'novo', body: 'corpo novo' }, { confirm: confirmYes }));
  assert.match(editIssue.out, /verificado: issue\/PR #5 editada/);

  let closed = false;
  const editClose = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/pulls/7' && init.method === 'PATCH') {
      const body = JSON.parse(String(init.body));
      if (body.state === 'closed') closed = true;
      return json({ number: 7, title: body.title || 'novo pr', state: closed ? 'closed' : 'open', merged: false });
    }
    if (u.pathname === '/repos/Hats444/x/pulls/7') return json({ number: 7, title: 'novo pr', state: closed ? 'closed' : 'open', merged: false, draft: false });
    return notFound();
  }, async () => {
    const edited = await mut.execute({ kind: 'pr-edit', repo: 'Hats444/x', issueNumber: 7, title: 'novo pr' }, { confirm: confirmYes });
    assert.match(edited, /verificado: PR #7 editado/);
    const closedOut = await mut.execute({ kind: 'pr-close', repo: 'Hats444/x', issueNumber: 7 }, { confirm: confirmYes });
    assert.match(closedOut, /verificado: PR #7 fechado sem merge/);
  });
  assert.equal(editClose.calls.filter((c) => c.method === 'PATCH').length, 2);
});

test('issue-reopen e pr-reopen executam PATCH e bloqueiam estados inválidos', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);

  let issueState = 'closed';
  const issueRun = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/issues/5' && init.method === 'PATCH') {
      const body = JSON.parse(String(init.body));
      issueState = body.state;
      return json({ number: 5, state: issueState });
    }
    if (u.pathname === '/repos/Hats444/x/issues/5') return json({ number: 5, title: 'teste', state: issueState });
    return notFound();
  }, async () => {
    const out = await mut.execute({ kind: 'issue-reopen', repo: 'Hats444/x', issueNumber: 5 }, { confirm: confirmYes });
    assert.match(out, /verificado: issue\/PR #5 reaberta/);
    await assert.rejects(() => mut.execute({ kind: 'issue-reopen', repo: 'Hats444/x', issueNumber: 5 }, { confirm: confirmYes }), /já está aberta/);
  });
  assert.equal(issueRun.calls.filter((c) => c.method === 'PATCH').length, 1);

  let prState = 'closed';
  let merged = false;
  const prRun = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/pulls/7' && init.method === 'PATCH') {
      const body = JSON.parse(String(init.body));
      prState = body.state;
      return json({ number: 7, state: prState, merged });
    }
    if (u.pathname === '/repos/Hats444/x/pulls/7') return json({ number: 7, title: 'pr', state: prState, merged, draft: false });
    return notFound();
  }, async () => {
    const out = await mut.execute({ kind: 'pr-reopen', repo: 'Hats444/x', issueNumber: 7 }, { confirm: confirmYes });
    assert.match(out, /verificado: PR #7 reaberto/);
    await assert.rejects(() => mut.execute({ kind: 'pr-reopen', repo: 'Hats444/x', issueNumber: 7 }, { confirm: confirmYes }), /já está aberto/);
    prState = 'closed';
    merged = true;
    await assert.rejects(() => mut.execute({ kind: 'pr-reopen', repo: 'Hats444/x', issueNumber: 7 }, { confirm: confirmYes }), /não pode ser reaberto/);
  });
  assert.equal(prRun.calls.filter((c) => c.method === 'PATCH').length, 1);
});

test('pr-merge exige PR mergeável e verifica merge', async () => {
  const gh = client();
  const mut = new GitHubMutations(gh);
  let merged = false;
  const blocked = await withGitHubMock((u) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/pulls/7') return json({ number: 7, state: 'open', draft: false, merged: false, mergeable: false, mergeable_state: 'dirty' });
    return notFound();
  }, async (calls) => {
    await assert.rejects(() => mut.execute({ kind: 'pr-merge', repo: 'Hats444/x', issueNumber: 7, mergeMethod: 'squash' }, { confirm: confirmYes }), /não está mergeável/);
    assert.equal(calls.filter((c) => c.method === 'PUT').length, 0);
  });

  const run = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/pulls/7' && !init.method) return json({ number: 7, state: merged ? 'closed' : 'open', draft: false, merged, mergeable: true, mergeable_state: 'clean' });
    if (u.pathname === '/repos/Hats444/x/pulls/7/merge' && init.method === 'PUT') { merged = true; return json({ merged: true, sha: 'merge123' }); }
    return notFound();
  }, async () => mut.execute({ kind: 'pr-merge', repo: 'Hats444/x', issueNumber: 7, mergeMethod: 'squash' }, { confirm: confirmYes }));
  assert.match(run.out, /verificado: PR #7 mergeado/);
  assert.equal(run.calls.filter((c) => c.method === 'PUT').length, 1);
});

test('rollback-file restaura conteúdo do backup SQLite com nova verificação', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-ghrollback-'));
  const db = await openDatabase(path.join(base, 'state.db'));
  migrate(db);
  const store = new Store(db, base);
  const backupId = store.saveGithubBackup('Hats444/x', 'docs/a.txt', 'feature', 'oldsha', 'antes');
  const gh = client();
  const mut = new GitHubMutations(gh, store);
  let contentGets = 0;
  const current = Buffer.from('depois', 'utf8').toString('base64');
  const restored = Buffer.from('antes', 'utf8').toString('base64');
  const run = await withGitHubMock((u, init) => {
    if (u.pathname === '/repos/Hats444/x') return json(repoBody);
    if (u.pathname === '/repos/Hats444/x/branches/feature') return json({ name: 'feature', protected: false });
    if (u.pathname === '/repos/Hats444/x/contents/docs/a.txt' && !init.method) {
      contentGets++;
      return json({ sha: contentGets === 1 ? 'atual' : 'restaurado', content: contentGets === 1 ? current : restored });
    }
    if (u.pathname === '/repos/Hats444/x/contents/docs/a.txt' && init.method === 'PUT') return json({ content: { sha: 'restaurado' }, commit: { sha: 'rollback123' } });
    return notFound();
  }, async () => mut.execute({ kind: 'rollback-file', repo: 'Hats444/x', backupId }, { confirm: confirmYes }));
  assert.match(run.out, /rollback: usar backup local/);
  assert.match(run.out, /verificado: commit rollback/);
  assert.equal(run.calls.filter((c) => c.method === 'PUT').length, 1);
  db.close();
});

test('parser de mutação separa flags e preserva conteúdo', () => {
  const parsed = parseGithubMutation(['upsert-file', 'Hats444/x', 'feature', 'docs/a.txt', 'mensagem', 'conteúdo', '--dry-run', '--allow-protected']);
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.input.content, 'conteúdo');
  assert.equal(parsed.input.allowProtectedBranch, true);
  assert.equal(parsed.input.allowDefaultBranch, false);
  const merge = parseGithubMutation(['pr-merge', 'Hats444/x', '7', 'squash', 'titulo']);
  assert.equal(merge.input.issueNumber, 7);
  assert.equal(merge.input.mergeMethod, 'squash');
  const rollback = parseGithubMutation(['rollback-file', 'Hats444/x', 'ghbak_1', 'mensagem']);
  assert.equal(rollback.input.backupId, 'ghbak_1');
  assert.equal(rollback.input.message, 'mensagem');
  const review = parseGithubMutation(['pr-review', 'Hats444/x', '7', 'request_changes', 'corrigir']);
  assert.equal(review.input.reviewEvent, 'REQUEST_CHANGES');
  const reopen = parseGithubMutation(['pr-reopen', 'Hats444/x', '7']);
  assert.equal(reopen.input.kind, 'pr-reopen');
  assert.equal(reopen.input.issueNumber, 7);
});
