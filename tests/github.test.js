const test = require('node:test');
const assert = require('node:assert/strict');
const { GitHubClient, formatRepos, formatPrs } = require('../dist/github/client');

test('GitHubClient exige token sem expor segredo', async () => {
  const gh = new GitHubClient(() => undefined);
  await assert.rejects(() => gh.viewer(), /GitHub não conectado/);
});

test('GitHubClient lê usuário, repos, PRs e Actions sem token na URL', async () => {
  const calls = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    const u = String(url);
    let body = {};
    if (u.endsWith('/user')) body = { login: 'boots' };
    else if (u.includes('/user/repos')) body = [{ full_name: 'Hats444/x', private: true, default_branch: 'main' }];
    else if (u.includes('/pulls')) body = [{ number: 2, title: 'corrige bug', head: { ref: 'fix' }, base: { ref: 'main' }, user: { login: 'boots' } }];
    else if (u.includes('/actions/runs')) body = { workflow_runs: [{ name: 'ci', status: 'completed', conclusion: 'success', head_branch: 'main' }] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const gh = new GitHubClient((name) => name === 'GITHUB_TOKEN' ? 'token-teste' : undefined);
    assert.equal((await gh.viewer()).login, 'boots');
    assert.match(formatRepos(await gh.repos()), /Hats444\/x/);
    assert.match(formatPrs(await gh.pulls('Hats444/x')), /#2 corrige bug/);
    assert.equal((await gh.workflowRuns('Hats444/x'))[0].conclusion, 'success');
    assert.ok(calls.every((c) => !c.url.includes('token-teste')));
    assert.match(calls[0].init.headers.authorization, /Bearer/);
  } finally { globalThis.fetch = old; }
});

test('GitHubClient valida formato dono/nome', async () => {
  const gh = new GitHubClient((name) => name === 'GITHUB_TOKEN' ? 'x' : undefined);
  assert.throws(() => gh.repo('sem-barra'), /dono\/nome/);
});
