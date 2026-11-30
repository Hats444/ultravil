const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const script = path.join(root, 'scripts', 'e2e-github.sh');
const driver = path.join(root, 'scripts', 'e2e-github-repl.cjs');
const repo = 'Hats444/ultravil-github-teste';
const label = 'e2e-20261129120000-123456789abc';
const fixture = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-github-script-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const run = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', timeout: 15_000, ...options });

test('driver E2E usa confirmação digitada do CLI real e recusa outro repositório', (t) => {
  const cwd = fixture(t);
  const preload = path.join(cwd, 'mock.cjs');
  const requests = path.join(cwd, 'requests.txt');
  fs.writeFileSync(preload, `
    const fs = require('node:fs');
    global.fetch = async (url, init) => {
      const route = new URL(url).pathname;
      const base = '/repos/${repo}';
      if (init.headers.authorization !== 'Bearer fake-for-test') return Response.json({ message: 'credencial ausente' }, { status: 401 });
      if (route === '/user') return Response.json({ id: 1 });
      const gistFile = process.env.GITHUB_MOCK_REQUESTS + '.gist';
      if (route === '/gists' && init.method === 'POST') {
        const gist = { ...JSON.parse(init.body), id: 'ab17', owner: { id: 1 } };
        fs.writeFileSync(gistFile, JSON.stringify(gist));
        return Response.json(gist);
      }
      if (route === '/gists/ab17' && fs.existsSync(gistFile)) {
        if (init.method === 'DELETE') {
          fs.unlinkSync(gistFile);
          return new Response(null, { status: 204 });
        }
        return Response.json(JSON.parse(fs.readFileSync(gistFile, 'utf8')));
      }
      if (route === base) return Response.json({ default_branch: 'main', permissions: { push: true } });
      if (route === base + '/pulls/7') return Response.json({ number: 7, state: 'open' });
      if (route === base + '/pulls/7/reviews' && init.method === 'POST') {
        if (process.env.MOCK_FAIL === '1') return Response.json({ message: 'review não aceito fake-for-test' }, { status: 422 });
        fs.appendFileSync(process.env.GITHUB_MOCK_REQUESTS, JSON.stringify(JSON.parse(init.body)) + '\\n');
        return Response.json({ id: 17, state: 'COMMENTED' });
      }
      if (route === base + '/pulls/7/reviews') return Response.json([{ id: 17, state: 'COMMENTED' }]);
      return Response.json({}, { status: 404 });
    };
  `);
  const env = {
    ...process.env, NODE_OPTIONS: `--require="${preload.split(path.sep).join('/')}"`, GITHUB_MOCK_REQUESTS: requests,
    GITHUB_TOKEN: 'fake-for-test', ULTRAVIL_HOME: path.join(cwd, 'home'), ULTRAVIL_WORKSPACE: cwd,
    ULTRAVIL_PRIVADO: '0', ULTRAVIL_STATE_PASSWORD: undefined, NO_COLOR: '1',
  };
  const forbidden = run(process.execPath, [driver, `/github mutation pr-review Hats444/outra 7 COMMENT ${label}`, 'review'], { cwd, env });
  assert.equal(forbidden.status, 2);
  assert.equal(fs.existsSync(requests), false);
  const review = run(process.execPath, [driver, `/github mutation pr-review ${repo} 7 COMMENT ${label}`, 'review COMMENTED registrada'], { cwd, env });
  assert.equal(review.status, 0, review.error?.message || review.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(requests, 'utf8')), { body: label, event: 'COMMENT' });
  const rejected = run(process.execPath, [driver, `/github mutation pr-review ${repo} 7 COMMENT ${label}`, 'review COMMENTED registrada'], {
    cwd, env: { ...env, E2E_DEBUG: '1', MOCK_FAIL: '1' },
  });
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /GitHub HTTP 422: review não aceito \[REDACTED\]/);
  assert.doesNotMatch(rejected.stderr, /fake-for-test/);
  const gist = run(process.execPath, [driver, `/github gist-create ${label} e2e.txt ${label}`, 'Gist secreto criado:'], { cwd, env });
  assert.equal(gist.status, 0, gist.stderr);
  assert.match(gist.stdout, /^Gist secreto criado: ab17\r?\n$/);
  const forbiddenDelete = run(process.execPath, [driver, '/github gist-delete ab17', 'Gist excluído:'], { cwd, env });
  assert.equal(forbiddenDelete.status, 2);
  const deleteGist = run(process.execPath, [driver, `/github gist-delete ab17 --expect-description ${label}`, 'Gist excluído:'], { cwd, env });
  assert.equal(deleteGist.status, 0, deleteGist.stderr);
  assert.equal(fs.existsSync(requests + '.gist'), false);
});

test('runner E2E falha fechado e tenta limpar apenas as branches desta execução', { skip: process.platform === 'win32' }, (t) => {
  const cwd = fixture(t);
  const log = path.join(cwd, 'gh.log');
  const temp = path.join(cwd, 'Git Bash temp');
  fs.mkdirSync(temp);
  const preload = path.join(cwd, 'fetch.cjs');
  fs.writeFileSync(preload, `
    global.fetch = async (url, init) => {
      if (new URL(url).pathname !== '/repos/${repo}') throw new Error('rota inesperada');
      if (init.headers.authorization !== 'Bearer segredo-simulado') throw new Error('credencial ausente no CLI');
      if (process.env.MSYS_NO_PATHCONV !== '1' || process.env.MSYS2_ARG_CONV_EXCL !== '*' ||
          !process.env.ULTRAVIL_HOME.includes('Git Bash temp') || !process.env.ULTRAVIL_HOME.startsWith('//')) {
        throw new Error('isolamento Git Bash ausente');
      }
      if (process.env.MOCK_ACCESS === 'fail') return Response.json({ message: 'leitura recusada segredo-simulado' }, { status: 403 });
      return Response.json({ full_name: '${repo}', private: true, default_branch: 'main' });
    };
  `);
  fs.writeFileSync(path.join(cwd, 'cygpath'), `#!/usr/bin/env bash
[[ $1 == -m ]] || exit 2
printf '/%s\\n' "$2"
`, { mode: 0o755 });
  fs.writeFileSync(path.join(cwd, 'gh'), `#!/usr/bin/env bash
set -eu
[[ -z ${"$"}{GITHUB_TOKEN:-} && -z ${"$"}{GH_TOKEN:-} ]]
if [[ $1 == auth ]]; then printf 'segredo-simulado\\r\\n'; exit 0; fi
printf '%s\\n' "$*" >> "$MOCK_LOG"
[[ $1 == api && $2 == --hostname && $3 == github.com ]] || exit 7
if [[ $4 != repos/${repo}* ]]; then
  [[ ${"$"}{MOCK_FULL:-} == limited ]] || exit 7
fi
case $4 in
  user) printf 'Hats444\\n';;
  '/gists?per_page=100')
    if [[ -f "$MOCK_GIST" ]]; then printf 'ab17\\t%s\\r\\n' "$(<"$MOCK_LABEL")"; fi;;
  'gists/ab17')
    if [[ -f "$MOCK_GIST" && $* == *'DELETE --include' ]]; then rm "$MOCK_GIST"; exit 0; fi
    if [[ -f "$MOCK_GIST" ]]; then exit 0; fi
    printf 'HTTP/2.0 404 Not Found\\n'; exit 1;;
  repos/${repo}) printf '%s\\ttrue\\tmain\\ttrue\\tfalse\\n' '${repo}';;
  repos/${repo}/actions/secrets/E2E_*)
    if [[ -f "$MOCK_SECRET" && $* == *'DELETE --include' ]]; then rm "$MOCK_SECRET"; exit 0; fi
    if [[ -f "$MOCK_SECRET" ]]; then exit 0; fi
    printf 'HTTP/2.0 404 Not Found\\n'; exit 1;;
  */git/ref/heads/e2e-*) if [[ $* == *object.sha ]]; then printf 'abc\\r\\n'; else printf 'refs/heads/%s\\n' "${"$"}{4##*/}"; fi;;
  */git/refs/heads/e2e-*) [[ $5 == --method && $6 == DELETE ]];;
  */issues/17) label=$(<"$MOCK_LABEL"); case $* in
    *'.state,.title'*) printf 'open\\t%s\\r\\n' "$label";;
    *'.title') printf '%s\\r\\n' "$label";;
    *'PATCH -f state=closed') :;;
    *) exit 7;;
  esac;;
  */actions/workflows*) :;;
  */rulesets*) [[ ${"$"}{MOCK_FULL:-} == unverified ]];;
  */issues*) :;;
  *) exit 7;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(cwd, 'git'), `#!/usr/bin/env bash
set -eu
case $1 in
  clone) printf '%s' "$5" >"$MOCK_BRANCH"; mkdir "$7";;
  remote) printf '%s\\n' 'https://github.com/${repo}.git';;
  branch) cat "$MOCK_BRANCH";;
  add|-c) :;;
  rev-parse) printf 'abc\\n';;
  *) exit 7;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(cwd, 'node'), `#!/usr/bin/env bash
set -eu
case $1 in
  -e) exit 0;;
  -p) if [[ $2 == *'randomBytes(16)'* ]]; then printf '%032d' 0; else printf 123456789abc; fi; exit 0;;
  */e2e-github-debug.cjs) exec "$MOCK_REAL_NODE" "$@";;
esac
[[ ${"$"}{GH_TOKEN:-} == segredo-simulado && -z ${"$"}{GITHUB_TOKEN:-} ]]
case "$*" in
  *'github repo ${repo}') exec "$MOCK_REAL_NODE" --require "$MOCK_PRELOAD" "$@";;
  *'branch-create ${repo} '*'-base main') shift 9; printf '%s' "${"$"}{1%-base}" >"$MOCK_LABEL"; printf 'verificado: branch %s criada\\n' "$1";;
  *'branch-create ${repo} '*'-head '*'-base')
    if [[ -n ${"$"}{MOCK_FULL:-} ]]; then shift 9; printf 'verificado: branch %s criada\\n' "$1"; exit 0; fi
    printf 'diagnóstico sem segredo: segredo-simulado api_key=instrumento-simulado\\n' >&2
    for ((n=2; n<20; n++)); do printf 'linha %s\\n' "$n" >&2; done
    exit 1;;
  *'upsert-file ${repo} '*) printf ' aplicado em ';;
  *'git push origin '*)
    if compgen -G 'e2e-dirty.*' >/dev/null; then
      printf 'publicação bloqueada: a branch precisa estar com a árvore limpa\\n' >&2
      [[ ${"$"}{MOCK_FULL:-} == unverified ]] && exit 0
      exit 1
    fi
    printf 'publicação validada\\n';;
  *'github branch-protection '*|*'github rulesets '*)
    if [[ ${"$"}{MOCK_FULL:-} == unverified ]]; then printf '[]\\n'; exit 0; fi
    printf 'GitHub HTTP 403: Upgrade to GitHub Pro or make this repository public to enable this feature.\\n' >&2; exit 1;;
  *'github ruleset-create '*|*'/github ruleset-create '*) [[ ${"$"}{MOCK_FULL:-} == unverified ]]; printf 'DRY-RUN\\n';;
  *'github mutation issue-create '*) printf 'verificado: issue #17 criada\\r\\n';;
  *'github mutation issue-close '*) printf 'verificado: issue #17 fechada\\r\\n';;
  *'/github gist-create '*) [[ ${"$"}{MOCK_FULL:-} == limited ]]; touch "$MOCK_GIST"; printf 'Gist secreto criado: ab17\\n';;
  *'/github gist-delete ab17'*) rm "$MOCK_GIST";;
  *'/github actions-secret-set '*)
    [[ ${"$"}{MOCK_FULL:-} == limited && ${"$"}{E2E_ACTION_VALUE:-} =~ ^[0-9a-f]{32}$ ]]
    read -r command repo_cmd sub target name source env_name <<<"$2"
    printf '%s' "$target" >"$MOCK_SECRET";;
  *'github actions-secrets '*) cat "$MOCK_SECRET";;
  *'/github actions-secret-delete '*) printf 'simula falha do CLI para testar a limpeza\\n' >&2; exit 1;;
  *'github pages '*) printf 'GitHub Pages não configurado ou indisponível (HTTP 404)\\n';;
  *)
    printf 'diagnóstico sem segredo: segredo-simulado api_key=instrumento-simulado\\n' >&2
    for ((n=2; n<20; n++)); do printf 'linha %s\\n' "$n" >&2; done
    exit 1;;
esac
`, { mode: 0o755 });
  const env = {
    ...process.env, MSYSTEM: undefined, TMPDIR: temp, PATH: cwd + path.delimiter + process.env.PATH, MOCK_LOG: log,
    MOCK_REAL_NODE: process.execPath, MOCK_PRELOAD: preload, MOCK_LABEL: path.join(cwd, 'label'), MOCK_BRANCH: path.join(cwd, 'branch'),
    MOCK_GIST: path.join(cwd, 'gist'), MOCK_SECRET: path.join(cwd, 'secret'),
    GITHUB_TOKEN: 'valor-antigo', GH_TOKEN: 'outro-valor-antigo', E2E_DEBUG: '0',
  };
  const forbidden = run('bash', [script, 'Hats444/outra'], { cwd, env });
  assert.equal(forbidden.status, 2);
  assert.equal(fs.existsSync(log), false);
  const result = run('bash', [script, repo], { cwd, env });
  assert.equal(result.status, 1, result.error?.message || result.stdout + result.stderr);
  assert.match(result.stdout, /PASS acesso ao repo pelo CLI Node/);
  assert.match(result.stdout, /PASS criar branch base isolada/);
  assert.match(result.stdout, /FAIL criar branch head isolada/);
  assert.match(result.stdout, /SKIP commit de arquivo via API/);
  assert.match(result.stdout, /PASS limpeza branch head\nPASS limpeza branch base\nResumo: PASS=\d+ FAIL=[1-9]\d* SKIP=[1-9]\d*/);
  assert.doesNotMatch(result.stdout + result.stderr, /segredo-simulado|diagnóstico sem segredo/);
  const debug = run('bash', [script, repo], { cwd, env: { ...env, E2E_DEBUG: '1', MOCK_LOG: path.join(cwd, 'debug-gh.log') } });
  assert.equal(debug.status, 1);
  assert.match(debug.stdout, /\[debug\] diagnóstico sem segredo: \[REDACTED\] api_key=\[REDACTED\]/);
  assert.doesNotMatch(debug.stdout + debug.stderr, /segredo-simulado|instrumento-simulado|\[debug\] linha 16/);
  const headFailure = debug.stdout.split('FAIL criar branch head isolada')[1].split('SKIP commit de arquivo via API')[0];
  assert.equal(headFailure.match(/\[debug\]/g)?.length, 15);
  const deniedLog = path.join(cwd, 'denied-gh.log');
  const denied = run('bash', [script, repo], { cwd, env: { ...env, E2E_DEBUG: '1', MOCK_ACCESS: 'fail', MOCK_LOG: deniedLog } });
  assert.equal(denied.status, 1);
  assert.match(denied.stdout, /PASS acesso e identidade do repo\nFAIL acesso ao repo pelo CLI Node — GitHub HTTP 403/);
  const accessFailure = denied.stdout.split('FAIL acesso ao repo pelo CLI Node')[1].split('Execução:')[0];
  assert.match(accessFailure, /  \[debug\] GitHub HTTP 403: leitura recusada \[REDACTED\]/);
  assert.match(denied.stdout, /SKIP criar branch base isolada/);
  assert.doesNotMatch(denied.stdout + denied.stderr, /segredo-simulado/);
  assert.equal(fs.readFileSync(deniedLog, 'utf8').trim().split('\n').length, 1);
  const limitedLog = path.join(cwd, 'limited-gh.log');
  const limited = run('bash', [script, repo], { cwd, env: { ...env, MOCK_FULL: 'limited', MOCK_LOG: limitedLog } });
  assert.match(limited.stdout, /PASS push rejeita árvore suja\nPASS push validado e SHA confirmado/);
  for (const step of ['ler proteção clássica', 'listar rulesets', 'criar ruleset na base temporária']) {
    assert.ok(limited.stdout.includes(`SKIP ${step} — GitHub HTTP 403: Upgrade to GitHub Pro`));
  }
  assert.match(limited.stdout, /PASS criar issue\nPASS fechar issue/);
  assert.match(limited.stdout, /PASS limpeza issue/);
  assert.match(limited.stdout, /PASS criar gist secreto na conta de teste\nPASS excluir gist secreto/);
  assert.match(limited.stdout, /PASS definir e listar secret temporário do Actions\nFAIL excluir secret temporário do Actions/);
  assert.match(limited.stdout, /SKIP consultar status de GitHub Pages — GitHub Pages não configurado ou indisponível \(HTTP 404\)/);
  assert.match(limited.stdout, /PASS limpeza secret do Actions\nPASS limpeza gist secreto/);
  assert.equal(fs.existsSync(env.MOCK_GIST), false);
  assert.equal(fs.existsSync(env.MOCK_SECRET), false);
  assert.doesNotMatch(fs.readFileSync(limitedLog, 'utf8'), /\/rulesets/);
  const unverified = run('bash', [script, repo], { cwd, env: { ...env, MOCK_FULL: 'unverified', MOCK_LOG: path.join(cwd, 'unverified-gh.log') } });
  assert.match(unverified.stdout, /FAIL push rejeita árvore suja — push com árvore suja não retornou erro\nPASS push validado e SHA confirmado/);
  assert.match(unverified.stdout, /FAIL criar ruleset na base temporária/);
  const deletes = fs.readFileSync(log, 'utf8').split('\n').filter((line) => line.includes('--method DELETE'));
  assert.equal(deletes.length, 2);
  assert.ok(deletes.every((line) => new RegExp(`^api --hostname github.com repos/${repo}/git/refs/heads/e2e-[0-9]{14}-123456789abc-(base|head) --method DELETE --include$`).test(line)));
});
