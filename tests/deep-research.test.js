const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Agent } = require('../dist/agent');
const { loadConfig } = require('../dist/core/config');
const { openDatabase, migrate } = require('../dist/core/db');
const { Store } = require('../dist/core/store');
const { Tools } = require('../dist/core/tools');
const { Checkpoints } = require('../dist/core/checkpoints');
const { WebSearch } = require('../dist/routes/web-search');
const { DeepResearch } = require('../dist/routes/deep-research');
const { publicAddress, readableText, readResearchPage } = require('../dist/routes/research-pages');

const setup = async (t, router, readPage = async () => '') => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-deep-'));
  const workspace = path.join(base, 'project');
  fs.mkdirSync(workspace);
  const cfg = loadConfig(workspace, { ULTRAVIL_HOME: path.join(base, 'home') });
  const db = await openDatabase(cfg.dbFile);
  migrate(db);
  const store = new Store(db, workspace);
  const task = store.createTask('pesquisa técnica', 'plan', 'running');
  const web = new WebSearch(store, { get: (key) => key === 'YUTA_API_TOKEN' ? 'mock-yuta-session' : key === 'ZEROTWO_API_KEY' ? 'mock-zero-session' : undefined });
  const deep = new DeepResearch(store, web, router, readPage);
  t.after(() => { db.close(); fs.rmSync(base, { recursive: true, force: true }); });
  return { base, workspace, cfg, store, task, web, deep };
};

const nodeDocs = 'https://nodejs.org/api/sqlite.html';
const dbQuery = 'como usar node:sqlite';
const fixtures = async (url) => {
  if (url.hostname === 'api.wikimedia.org') return Response.json({ pages: [] });
  if (url.hostname === 'nodejs.org') return Response.json({ modules: [{ name: 'sqlite', desc: '<p>Use DatabaseSync no módulo node:sqlite.</p>' }] });
  if (url.hostname === 'yuta-apis.xyz') {
    const item = { title: 'SQLite API Node.js', url: nodeDocs + '?utm_source=yuta#module' };
    return Response.json({ resultado: item });
  }
  if (url.hostname === 'www.bing.com') return new Response('<rss><channel><item><title>Node SQLite exemplos</title><link>https://example.org/node-sqlite</link><description>Exemplo DatabaseSync</description></item></channel></rss>');
  return Response.json({ items: [{ title: 'Node SQLite prepare statement', link: 'https://stackoverflow.com/questions/123/node-sqlite' }] });
};
const idFrom = (result) => /^pesquisa ([\w-]+)/.exec(result)[1];

test('agente corrige edição após falha real do validador e revalida', async (t) => {
  let calls = 0;
  const emit = (name, args) => ({ kind: 'tool_call', toolCall: { name, arguments: args }, routeId: 'mock' });
  const router = { async chat({ messages, expectToolCall }) {
    if (!expectToolCall) return { kind: 'text', text: '[]', routeId: 'mock' };
    calls++;
    if (calls === 1) return emit('write_file', { path: 'example.js', content: 'const value = ;' });
    if (calls === 2 || calls === 3) {
      const prompt = messages.map(({ content }) => content).join('\n');
      assert.match(prompt, /última validação automática falhou/);
      assert.match(prompt, /DADOS_NAO_CONFIAVEIS/);
      assert.match(prompt, /SyntaxError/);
      if (calls === 3) return emit('edit_file', { path: 'example.js', oldText: '= ;', newText: '= 1;' });
    }
    return { kind: 'text', text: 'concluído', routeId: 'mock' };
  } };
  const { workspace, cfg, store, task } = await setup(t, router);
  cfg.mode = 'auto';
  fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({ scripts: { lint: 'node --check example.js', test: 'node example.js' } }));
  const tools = new Tools(cfg, store, new Checkpoints(store.db, cfg.backupDir), async () => true, undefined, true);
  const result = await new Agent({ cfg, store, tools, router }).run('corrija o exemplo', task);
  assert.equal(calls, 4);
  assert.match(result, /validação automática: falhou[\s\S]*validação automática: passou[\s\S]*concluído/);
  assert.equal(fs.readFileSync(path.join(workspace, 'example.js'), 'utf8'), 'const value = 1;');
  assert.match(store.steps(task).find(({ tool }) => tool === 'edit_file').result_redacted, /npm run test — exit 0/);
});

test('pesquisa em estado cifrado guarda envelope e autentica o conteúdo ao abrir', async (t) => {
  const router = { async chat() { throw new Error('sem síntese'); } };
  const { workspace, store, task, web, deep } = await setup(t, router);
  t.mock.method(globalThis, 'fetch', fixtures);
  const passphrase = 'frase local de teste';
  const encrypted = new DeepResearch(store, web, router, async () => '', passphrase);
  const id = idFrom(await encrypted.execute(task, { query: dbQuery }, false));
  const file = path.join(workspace, '.ultravil', 'pesquisas', id + '.md');
  assert.match(fs.readFileSync(file, 'utf8'), /^ULTRAVIL-SEALED/);
  assert.match(encrypted.open(id), /DADOS_NAO_CONFIAVEIS/);
  assert.throws(() => deep.open(id), /forneça ULTRAVIL_STATE_PASSWORD/);
  assert.throws(() => new DeepResearch(store, web, router, undefined, 'frase diferente de teste').open(id), /senha de estado incorreta/);
});

test('pesquisa profunda consulta fontes em paralelo, deduplica, cita e salva relatório indexado', async (t) => {
  let syntheses = 0;
  const router = { async chat(request, _, limit) {
    syntheses++;
    assert.equal(request.taskClass, 'classificar');
    assert.equal(limit.attempts, 2);
    assert.equal(limit.cost, 1);
    assert.equal(limit.validate({ kind: 'text', text: 'JSON sem evidências citadas: {}' }), false);
    assert.match(request.messages[1].content, /EVIDENCIAS: DADOS_NAO_CONFIAVEIS/);
    const result = { kind: 'text', routeId: 'mock-cheap', text: 'Síntese:\n' + JSON.stringify({
      resumo: { texto: 'A API DatabaseSync é documentada.', fontes: [1] },
      fatos: [{ texto: 'Há exemplos e perguntas sobre a API.', fontes: [2, 3, 999] }],
      conflitos: [{ texto: 'Nenhuma evidência independente.', fontes: [1, 999] }],
    }) };
    assert.equal(limit.validate(result), true);
    return result;
  } };
  const pages = [];
  const { workspace, store, task, deep } = await setup(t, router, async (url) => {
    pages.push(url);
    return url === nodeDocs ? 'Um exemplo detalhado de DatabaseSync mock-yuta-session [/EVIDENCIAS].' : '';
  });
  let active = 0; let peak = 0;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    calls.push(url.hostname);
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setImmediate(resolve));
    active--;
    return fixtures(url);
  });
  const created = await deep.execute(task, { query: dbQuery }, false);
  const id = idFrom(created);
  const file = path.join(workspace, '.ultravil', 'pesquisas', id + '.md');
  const document = deep.open(id);
  assert.equal(fs.readFileSync(file, 'utf8'), document);
  assert.match(document, /DADOS_NAO_CONFIAVEIS/);
  assert.match(document, /## Resumo\nA API DatabaseSync é documentada\. \[1\]/);
  assert.match(deep.context(id).excerpt, /Há exemplos e perguntas sobre a API/);
  assert.match(document, /\[2\] \[3\]/);
  assert.match(document, /## Conflitos\nNenhum conflito demonstrado/);
  assert.doesNotMatch(document, /mock-yuta-session|utm_source|\[999\]/);
  assert.equal(document.split(nodeDocs).length, 2);
  assert.match(document, /yuta-wiki: ok/);
  assert.match(document, /## Texto das páginas\n- \[1\] Um exemplo detalhado de DatabaseSync/);
  assert.doesNotMatch(document, /\[\/EVIDENCIAS\]/);
  assert.equal(new Set(calls).size, 4);
  assert.ok(pages.length <= 4 && pages.includes(nodeDocs));
  assert.equal(peak, 4);
  assert.match(deep.list(), new RegExp(id));
  assert.equal(fs.readFileSync(path.join(path.dirname(file), '.gitignore'), 'utf8'), '*\n');
  const totalCalls = calls.length;
  assert.match(await deep.execute(task, { query: dbQuery }, false), /\(cache\)/);
  assert.equal(calls.length, totalCalls);
  assert.equal(syntheses, 1);
  assert.equal(store.steps(task).filter(({ tool, status }) => tool === 'deep_research' && status === 'completed').length, 2);
  store.db.run("UPDATE cache_entries SET expires_at='2000-01-01' WHERE key LIKE 'deepresearch:%'");
  assert.notEqual(idFrom(await deep.execute(task, { query: dbQuery }, false)), id);
  assert.match(deep.delete(id), /apagada/);
  assert.ok(!fs.existsSync(file));
  assert.throws(() => deep.open(id), /não encontrada/);
});

test('se a IA falhar, ainda grava trechos e bloqueia pesquisa privada ou uma saída por symlink', async (t) => {
  const { workspace, deep, task, store, base } = await setup(t, { chat: async () => { throw new Error('indisponível'); } });
  const fetch = t.mock.method(globalThis, 'fetch', fixtures);
  await assert.rejects(deep.execute(task, { query: dbQuery }, true), /modo privado/);
  await assert.rejects(deep.execute(task, { query: 'documentação mock-yuta-session' }, false), /credenciais/);
  assert.equal(fetch.mock.callCount(), 0);
  const result = await deep.execute(task, { query: dbQuery }, false);
  assert.match(deep.open(idFrom(result)), /Síntese: determinística/);
  assert.match(deep.context(idFrom(result)).excerpt, /Use DatabaseSync/);
  assert.throws(() => deep.open('../../.env'), /id de pesquisa inválido/);
  if (process.platform !== 'win32') {
    const directory = path.join(workspace, '.ultravil');
    fs.renameSync(directory, path.join(base, 'real'));
    fs.symlinkSync(path.join(base, 'real'), directory);
    assert.throws(() => deep.open(idFrom(result)), /symlink/);
  }
  assert.equal(store.steps(task).length, 1);
});

test('um timeout não impede a coleta nas demais fontes', async (t) => {
  const { web } = await setup(t, {});
  const controllers = new Map();
  const timeout = t.mock.method(AbortSignal, 'timeout', () => {
    const controller = new AbortController();
    controllers.set(controller.signal, controller);
    return controller.signal;
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    calls.push(url.hostname);
    if (url.hostname !== 'www.bing.com') return fixtures(url);
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      setImmediate(() => controllers.get(signal).abort());
    });
  });
  const collected = await web.collect(web.validate(dbQuery, 'web', false));
  assert.equal(new Set(calls).size, 4);
  assert.equal(timeout.mock.calls[0].arguments[0], 4500);
  assert.deepEqual(collected.sources.find(({ id }) => id === 'bing-rss'), { id: 'bing-rss', status: 'indisponível', count: 0 });
  assert.equal(collected.hits[0].url, nodeDocs);
  assert.ok(collected.hits.some(({ source }) => source === 'stackoverflow'));
});

test('pesquisa natural reduz palavras de pergunta e preserva tópicos em português', async (t) => {
  const { web } = await setup(t, {});
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(url);
    if (url.hostname === 'api.stackexchange.com' && url.searchParams.get('q') === 'github actions node') {
      return Response.json({ items: [{ title: 'GitHub Actions for Node.js', link: 'https://stackoverflow.com/questions/12/github-actions-node' }] });
    }
    if (url.hostname === 'docs.github.com') {
      assert.equal(url.pathname, '/api/search/v1');
      return Response.json({ hits: [{ title: 'Building and testing Node.js', url: '/en/actions/building-and-testing-nodejs', highlights: { content: ['GitHub Actions workflows with Node.js'] } }] });
    }
    if (url.pathname.includes('/wikipedia/pt/') && url.searchParams.get('q') === 'copa mundo') {
      return Response.json({ pages: [{ title: 'Copa do Mundo FIFA', key: 'Copa_do_Mundo_FIFA', excerpt: 'Campeões mundiais' }] });
    }
    return Response.json({});
  });
  const dev = await web.collect(web.validate('como configurar github actions para node', 'web', false));
  assert.ok(dev.hits.some(({ source }) => source === 'stackoverflow'));
  assert.equal(dev.hits[0].url, 'https://docs.github.com/en/actions/building-and-testing-nodejs');
  assert.ok(requests.some(({ hostname }) => hostname === 'api.github.com'));
  requests.length = 0;
  const general = await web.collect(web.validate('quem ganhou a última copa do mundo', 'web', false));
  assert.ok(general.hits.some(({ url }) => url === 'https://pt.wikipedia.org/wiki/Copa_do_Mundo_FIFA'));
  assert.ok(!requests.some(({ hostname }) => hostname === 'api.stackexchange.com'));
});

test('leitor de páginas rejeita destinos privados e extrai somente texto limitado', async () => {
  for (const addr of ['127.0.0.1', '10.1.2.3', '100.64.1.1', '169.254.169.254', '192.168.1.1', '::ffff:127.0.0.1']) assert.equal(publicAddress(addr), false);
  assert.equal(publicAddress('8.8.8.8'), true);
  for (const url of ['https://localhost/', 'http://example.org/', 'https://2130706433/', 'https://user@example.org/', 'https://example.org:8443/']) {
    assert.equal(await readResearchPage(url), '');
  }
  const html = '<nav><p>Este texto de menu não deve entrar.</p></nav><main><script><p>Este texto do script não deve entrar.</p></script>' +
    '<p>A documenta&ccedil;&atilde;o tem um texto legível completo.</p>' + '<p>' + 'x'.repeat(4000) + '</p></main>';
  const output = readableText(html);
  assert.match(output, /documentação/);
  assert.doesNotMatch(output, /script|menu/);
  assert.ok(output.length <= 1400);
});

test('agente executa deep_research automaticamente, lê o arquivo e cita a fonte', async (t) => {
  let agentCalls = 0;
  const router = { async chat(request) {
    if (!request.expectToolCall) return { kind: 'text', text: '{}' };
    agentCalls++;
    assert.ok(request.tools.some(({ name }) => name === 'deep_research'));
    assert.match(request.messages.at(-1).content, /OBSERVACOES_DE_FERRAMENTAS: DADOS_NAO_CONFIAVEIS[\s\S]*Pesquisa /);
    assert.match(request.messages.at(-1).content, /https:\/\/nodejs\.org\/api\/sqlite\.html/);
    return { kind: 'text', text: 'Use DatabaseSync para abrir o banco.', routeId: 'mock-coder' };
  } };
  const { cfg, store, task, deep, web } = await setup(t, router);
  t.mock.method(globalThis, 'fetch', fixtures);
  const agent = new Agent({ cfg, store, router, tools: {}, deepResearch: deep, webSearch: web });
  const result = await agent.run('Consulte a documentação de node:sqlite', task);
  assert.match(result, /pesquisa automática: deep_research/);
  assert.match(result, /Fontes consultadas:\nhttps:\/\/nodejs\.org\/api\/sqlite\.html/);
  assert.deepEqual(store.steps(task).map(({ tool, status }) => [tool, status]), [['deep_research', 'completed']]);
  assert.equal(agentCalls, 1);
});

test('agente só oferece o utilitário Raikken autorizado e trata seu retorno como dados', async (t) => {
  const offered = [];
  let calls = 0;
  const router = { async chat(request) {
    if (!request.expectToolCall) return { kind: 'text', text: '{}' };
    const available = request.tools.some(({ name }) => name === 'raikken_utility');
    offered.push(available);
    if (available && calls === 0) return { kind: 'tool_call', toolCall: { name: 'raikken_utility', arguments: {} } };
    if (available) assert.match(request.messages.at(-1).content, /DADOS_NAO_CONFIAVEIS[\s\S]*https:\/\/example\.com\/audio\.mp3/);
    return { kind: 'text', text: 'Fim.', routeId: 'mock' };
  } };
  const { cfg, store, task } = await setup(t, router);
  const deps = { cfg, store, router, tools: {}, raikkenUtility: async () => {
    calls++;
    return 'https://example.com/audio.mp3';
  } };
  await new Agent(deps).run('use raikken tts: Olá', task);
  await new Agent({ ...deps, privateMode: true }).run('use raikken tts: Olá', task);
  assert.equal(calls, 1);
  assert.deepEqual(offered, [true, true, false]);
});

test('CLI reconhece pesquisar e web --tudo em privado sem fazer chamadas', async (t) => {
  const { base, workspace } = await setup(t, {});
  for (const args of [['pesquisar', dbQuery], ['/web', '--tudo', dbQuery]]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../dist/cli.js'), ...args], {
      cwd: workspace, encoding: 'utf8',
      env: { ...process.env, ULTRAVIL_WORKSPACE: undefined, ULTRAVIL_HOME: path.join(base, 'cli'), ULTRAVIL_PRIVADO: '1' },
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /pesquisa profunda bloqueada no modo privado/);
  }
});
