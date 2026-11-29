const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GitHubClient } = require('../dist/github/client');
const { GitHubFeatures } = require('../dist/github/features');

const repo = 'Hats444/teste';
const options = (target, dryRun = false) => ({
  dryRun,
  confirm: async (_plan, actual) => { assert.equal(actual, target); return true; },
});
const mock = (t, reply) => {
  const previous = global.fetch;
  t.after(() => { global.fetch = previous; });
  const calls = [];
  global.fetch = async (url, init) => {
    const route = new URL(url).pathname;
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ route, method });
    const value = reply(route, method, body);
    return value === null ? new Response(null, { status: 204 }) : Response.json(value ?? { message: 'Not Found' }, { status: value === undefined ? 404 : value.http ?? 200 });
  };
  return { features: new GitHubFeatures(new GitHubClient(() => 'credencial-simulada')), calls };
};

test('gist não listado é confirmado, listado sem conteúdo e excluído apenas com confirmação do ID', async (t) => {
  let gist;
  const { features, calls } = mock(t, (route, method, body) => {
    if (route === '/user') return { id: 1 };
    if (route === '/gists' && method === 'POST') {
      assert.deepEqual(body, { description: 'descrição', public: false, files: { 'note.txt': { content: 'texto fictício' } } });
      return gist = { ...body, id: 'ab12', owner: { id: 1 } };
    }
    if (route === '/gists') return gist ? [gist] : [];
    if (route === '/gists/ab12' && method === 'DELETE') { gist = undefined; return null; }
    return gist;
  });
  assert.match(await features.createGist('descrição', 'note.txt', 'texto fictício', options('gist', true)), /DRY-RUN/);
  assert.deepEqual(calls, []);
  assert.match(await features.createGist('descrição', 'note.txt', 'texto fictício', options('gist')), /criado: ab12/);
  const list = await features.gists();
  assert.match(list, /descrição/);
  assert.doesNotMatch(list, /texto fictício/);
  await assert.rejects(features.deleteGist('ab12', { dryRun: false, confirm: async () => false }), /não confirmada/);
  await assert.rejects(features.deleteGist('ab12', options('ab12'), 'outro gist'), /não corresponde ao ID/);
  assert.ok(!calls.some((call) => call.method === 'DELETE'));
  assert.match(await features.deleteGist('ab12', options('ab12')), /excluído: ab12/);
  assert.deepEqual(calls.at(-1), { route: '/gists/ab12', method: 'GET' });
});

test('secret do Actions vai ao stdin do gh, sem valor nos argumentos, resultado ou ambiente filho', { skip: process.platform === 'win32' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uv-secrets-'));
  const originalPath = process.env.PATH;
  const name = 'UV_MOCK_INPUT_VALUE';
  const value = 'valor fictício de demonstração';
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    process.env.PATH = originalPath;
    delete process.env[name];
  });
  fs.writeFileSync(path.join(dir, 'gh'), `#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
assert.deepEqual(process.argv.slice(2), ['secret', 'set', 'DEMO', '--app', 'actions', '--repo', 'github.com/${repo}']);
assert.equal(process.env.${name}, undefined);
assert.equal(process.env.GH_TOKEN, 'credencial-simulada');
assert.equal(fs.readFileSync(0, 'utf8'), ${JSON.stringify(value)});
process.stdout.write(${JSON.stringify(value)});
fs.writeFileSync(${JSON.stringify(path.join(dir, 'set'))}, '');
`, { mode: 0o755 });
  process.env.PATH = dir + path.delimiter + originalPath;
  process.env[name] = value;
  const { features } = mock(t, (route, method) => {
    if (method === 'DELETE') { fs.unlinkSync(path.join(dir, 'set')); return null; }
    const found = fs.existsSync(path.join(dir, 'set'));
    if (route.endsWith('/DEMO')) return found ? { name: 'DEMO' } : undefined;
    return { secrets: found ? [{ name: 'DEMO', value }] : [] };
  });
  assert.match(await features.setActionSecret(repo, 'DEMO', name, options(repo, true)), /DRY-RUN/);
  assert.equal(fs.existsSync(path.join(dir, 'set')), false);
  assert.equal(await features.setActionSecret(repo, 'DEMO', name, options(repo)), 'Secret do Actions definido: DEMO');
  assert.equal(await features.actionSecrets(repo), 'DEMO');
  assert.equal(await features.deleteActionSecret(repo, 'DEMO', options(repo)), 'Secret do Actions excluído: DEMO');
});

test('Pages reporta indisponibilidade e só habilita/solicita build depois da confirmação', async (t) => {
  let pages;
  let unavailable = true;
  const { features, calls } = mock(t, (route, method, body) => {
    if (route.endsWith('/branches/main')) return {};
    if (route.endsWith('/pages/builds')) return { status: 'queued' };
    if (method === 'POST') {
      assert.deepEqual(body, { build_type: 'legacy', source: { branch: 'main', path: '/docs' } });
      return pages = { source: body.source, status: 'built' };
    }
    if (unavailable) return { http: 403, message: 'Upgrade to Pro or make this repository public to enable Pages.' };
    return pages;
  });
  assert.match(await features.pages(repo), /indisponível \(HTTP 403\)/);
  unavailable = false;
  assert.match(await features.pages(repo), /HTTP 404/);
  assert.match(await features.enablePages(repo, 'main', '/docs', options(repo, true)), /DRY-RUN/);
  assert.ok(!calls.some((call) => call.method === 'POST'));
  assert.match(await features.enablePages(repo, 'main', '/docs', options(repo)), /habilitado/);
  assert.match(await features.pages(repo), /main \/docs/);
  assert.match(await features.buildPages(repo, options(repo, true)), /DRY-RUN/);
  assert.match(await features.buildPages(repo, options(repo)), /aceito: queued/);
  assert.equal(calls.filter((call) => call.method === 'POST').length, 2);
});
