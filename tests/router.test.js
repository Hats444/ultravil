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
const { createCatalog } = require('../dist/routes/adapters');
const { Router } = require('../dist/routes/router');
const { toolRegistry, parseFallbackResponse, fallbackProtocol } = require('../dist/routes/toolspec');
const { buildContextPackage } = require('../dist/routes/context');
const { loadConfig } = require('../dist/core/config');

const temp = () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-router-test-'));
  const ws = path.join(base, 'ws');
  fs.mkdirSync(ws);
  return { base, ws, home: path.join(base, 'home') };
};

const cli = (ws, home, args, env = {}) => spawnSync(process.execPath, [cliEntry, ...args], {
  cwd: ws,
  encoding: 'utf8',
  env: { ...process.env, ...env, ULTRAVIL_HOME: home, NO_COLOR: '1' },
});

test('CLI /ia faz failover de mock com cooldown persistente e /rotas mostra estado', () => {
  const { ws, home } = temp();
  const env = { ULTRAVIL_MOCK_ROUTES: '1' };
  const r = cli(ws, home, ['ia', 'ola router'], env);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /rota: mock-ok/);
  assert.match(r.stdout, /ola router/);
  const rotas = cli(ws, home, ['rotas'], env);
  assert.equal(rotas.status, 0, rotas.stderr + rotas.stdout);
  assert.match(rotas.stdout, /mock-falha\s+cooldown/);
  assert.match(rotas.stdout, /mock-ok\s+ok/);
  const custo = cli(ws, home, ['custo'], env);
  assert.match(custo.stdout, /mock-ok\/conversar/);
});

test('rota pode ser desligada e ligada manualmente', () => {
  const { ws, home } = temp();
  const env = { ULTRAVIL_MOCK_ROUTES: '1' };
  const off = cli(ws, home, ['rota', 'mock-ok', 'off'], env);
  assert.equal(off.status, 0, off.stderr + off.stdout);
  const rotas = cli(ws, home, ['rotas'], env);
  assert.match(rotas.stdout, /mock-ok\s+off/);
  const on = cli(ws, home, ['rota', 'mock-ok', 'on'], env);
  assert.equal(on.status, 0);
});

test('CLI configura Yuta pelo .env do workspace sem expor o token', () => {
  const { ws, home } = temp();
  fs.writeFileSync(path.join(ws, '.env'), 'YUTA_API_TOKEN=token-local-de-teste\nIA_YUTA_ATIVA=1\n');
  const r = cli(ws, home, ['rotas'], { YUTA_API_TOKEN: undefined, IA_YUTA_ATIVA: undefined, ULTRAVIL_WORKSPACE: undefined });
  assert.equal(r.status, 0, r.stderr);
  for (const id of ['gpt', 'gemini', 'geminipro', 'perplexity']) {
    assert.match(r.stdout, new RegExp(`^yuta-${id}\\s+ok\\b`, 'm'));
  }
  assert.doesNotMatch(r.stdout + r.stderr, /token-local-de-teste/);
  const off = cli(ws, home, ['rotas'], { IA_YUTA_ATIVA: '0', ULTRAVIL_WORKSPACE: undefined });
  assert.equal(off.status, 0, off.stderr);
  assert.match(off.stdout, /^yuta-gpt\s+sem_chave\b/m);
});

test('fallback JSON gera tool_call válido e rejeita ferramenta inventada', () => {
  const parsed = parseFallbackResponse('{"tool_call":{"name":"read_file","arguments":{"path":"README.md","offset":1}}}', toolRegistry);
  assert.equal(parsed.kind, 'tool_call');
  assert.equal(parsed.toolCall.name, 'read_file');
  assert.throws(() => parseFallbackResponse('{"tool_call":{"name":"delete_all","arguments":{}}}', toolRegistry), /fora do registro/);
  assert.match(fallbackProtocol(toolRegistry), /PROTOCOLO DE FERRAMENTAS ULTRAVIL/);
});

test('registro cobre web_fetch, code_outline e memory_update da especificação', () => {
  for (const name of ['web_fetch', 'code_outline', 'memory_update']) {
    assert.ok(toolRegistry.some((tool) => tool.name === name), name);
  }
  assert.equal(parseFallbackResponse('{"tool_call":{"name":"web_fetch","arguments":{"url":"https://example.com/docs"}}}', toolRegistry).toolCall.name, 'web_fetch');
  assert.equal(parseFallbackResponse('{"tool_call":{"name":"code_outline","arguments":{"path":"src/index.ts"}}}', toolRegistry).toolCall.name, 'code_outline');
  assert.throws(() => parseFallbackResponse('{"tool_call":{"name":"memory_update","arguments":{"id":"mem_x"}}}', toolRegistry), /argumento obrigatório ausente: text/);
});

test('fallback aceita variações JSON de web_search sem ignorar registro ou schema', () => {
  const expected = { kind: 'tool_call', toolCall: { name: 'web_search', arguments: { query: 'Node.js docs' } } };
  const args = { query: 'Node.js docs' };
  for (const call of [
    { tool: 'web_search', query: 'Node.js docs' },
    { toolCall: { name: 'web_search', arguments: JSON.stringify(args) } },
    { function_call: { name: 'web_search', arguments: JSON.stringify(args) } },
    { tool_calls: [{ function: { name: 'web_search', arguments: JSON.stringify(args) } }] },
  ]) assert.deepEqual(parseFallbackResponse(JSON.stringify(call), toolRegistry), expected);
  assert.throws(() => parseFallbackResponse('{"tool":"web_search","query":3}', toolRegistry), /tipo inválido/);
  assert.throws(() => parseFallbackResponse('{"tool":"web_search","query":"Node.js docs"}', []), /fora do registro/);
  assert.throws(() => parseFallbackResponse('{"function_call":{"name":"delete_file","arguments":{"path":"x"}}}', toolRegistry), /não segue o protocolo/);
  assert.match(fallbackProtocol(toolRegistry), /TypeScript latest version npm/);
  assert.doesNotMatch(fallbackProtocol([]), /web_search/);
});

test('router executa tool_call mock usando schema do registro', async () => {
  const { ws, home } = temp();
  process.env.ULTRAVIL_MOCK_ROUTES = '1';
  const db = await openDatabase(path.join(home, 'ultravil.db'));
  migrate(db);
  const store = new Store(db, ws);
  const router = new Router(createCatalog(), db, store, { get: (name) => process.env[name] });
  const response = await router.chat({
    taskClass: 'editar_codigo',
    messages: [{ role: 'user', content: 'ler arquivo.txt' }],
    tools: toolRegistry,
    expectToolCall: true,
  });
  assert.equal(response.kind, 'tool_call');
  assert.equal(response.toolCall.name, 'read_file');
  assert.equal(response.routeId, 'mock-ok');
  db.close();
  delete process.env.ULTRAVIL_MOCK_ROUTES;
});

test('router externo encaixa contexto sem truncar o protocolo de ferramentas nem travar', async () => {
  const { ws, home } = temp();
  const cfg = loadConfig(ws, { ULTRAVIL_HOME: home });
  const db = await openDatabase(cfg.dbFile);
  migrate(db);
  const store = new Store(db, ws);
  const adapter = createCatalog().find((x) => x.id === 'yuta-gpt');
  const values = { YUTA_API_TOKEN: 'token-teste', IA_YUTA_ATIVA: '1' };
  const router = new Router([adapter], db, store, { get: (name) => values[name] });
  const originalFetch = globalThis.fetch;
  const prompts = [];
  globalThis.fetch = async (url) => {
    prompts.push(new URL(url).searchParams.get('query'));
    return Response.json({ resposta: '{"tool_call":{"name":"read_file","arguments":{"path":"fixture.txt"}}}' });
  };
  try {
    const response = await router.chat({
      taskClass: 'editar_codigo',
      messages: [
        { role: 'system', content: 'persona de teste' },
        { role: 'system', content: 'x'.repeat(3400) },
        { role: 'user', content: 'Qual é o conteúdo de fixture.txt?' },
      ],
      tools: toolRegistry,
      expectToolCall: true,
    });
    assert.equal(response.toolCall.name, 'read_file');
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes(fallbackProtocol(toolRegistry)));
    assert.match(prompts[0], /\[USUARIO\]\nQual é o conteúdo de fixture.txt\?$/);
    assert.ok(prompts[0].replace(/\[(?:SISTEMA|USUARIO)\]\n|\n\n/g, '').length <= adapter.maxInputChars);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('adapter Yuta usa apitoken e normaliza a resposta documentada', async () => {
  const adapter = createCatalog().find((x) => x.id === 'yuta-geminipro');
  const values = { YUTA_API_TOKEN: 'token-teste', IA_YUTA_ATIVA: '1', YUTA_API_BASE: 'https://yuta.example' };
  const secrets = { get: (name) => values[name] };
  const request = { taskClass: 'conversar', messages: [{ role: 'user', content: 'oi' }] };
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(new URL(url));
    return Response.json({ status: true, resposta: 'ok yuta' });
  };
  try {
    assert.equal((await adapter.chat(request, secrets)).text, 'ok yuta');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].origin, 'https://yuta.example');
    assert.equal(calls[0].pathname, '/api/ias/gemini-pro');
    assert.equal(calls[0].searchParams.get('apitoken'), 'token-teste');
    assert.equal(calls[0].searchParams.get('query'), '[USUARIO]\noi');

    globalThis.fetch = async () => Response.json({ status: false, resposta: 'mensagem de erro token-teste' });
    await assert.rejects(adapter.chat(request, secrets), { kind: 'provider', message: 'provedor devolveu status de erro' });
    globalThis.fetch = async () => new Response('<html>intersticial</html>', { headers: { 'content-type': 'text/html' } });
    await assert.rejects(adapter.chat(request, secrets), { kind: 'invalid_output' });
    globalThis.fetch = async (url) => { throw new Error(`fetch failed: ${url}`); };
    await assert.rejects(adapter.chat(request, secrets), { kind: 'network', message: 'falha de rede ao consultar a rota' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('adapter Zero Two GPT clássico envia query e lê resultado', async () => {
  const adapter = createCatalog().find((x) => x.id === 'zt-gpt-classico');
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(new URL(url));
    return Response.json({ status: true, resultado: 'ok clássico' });
  };
  try {
    const values = { ZEROTWO_API_KEY: 'chave-teste', ZEROTWO_API_BASE: 'https://zerotwo.example' };
    const out = await adapter.chat({ taskClass: 'conversar', messages: [{ role: 'user', content: 'oi' }] }, { get: (name) => values[name] });
    assert.equal(out.text, 'ok clássico');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].origin, 'https://zerotwo.example');
    assert.equal(calls[0].pathname, '/api/ia/gpt');
    assert.equal(calls[0].searchParams.get('apikey'), 'chave-teste');
    assert.equal(calls[0].searchParams.get('query'), '[USUARIO]\noi');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('adapter Raikken usa GET com text e normaliza o envelope real', async () => {
  const adapter = createCatalog().find((x) => x.id === 'raikken-chat');
  assert.ok(adapter);
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ success: true, resultado: { resposta: 'ok raikken' } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const out = await adapter.chat({ taskClass: 'conversar', messages: [{ role: 'user', content: 'oi' }] }, { get: (name) => ({ RAIKKEN_API_KEY: 'teste' })[name] });
    assert.equal(out.text, 'ok raikken');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.method, undefined);
    assert.equal(calls[0].init.redirect, 'error');
    assert.equal(new URL(calls[0].url).searchParams.get('apikey'), 'teste');
    assert.equal(new URL(calls[0].url).searchParams.get('text'), '[USUARIO]\noi');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('adapter Simi usa GET, desativa memória do provedor e rejeita envelope de erro', async () => {
  const adapter = createCatalog().find((x) => x.id === 'raikken-simi');
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (calls.length === 2) return new Response(JSON.stringify({ success: false, resultado: 'erro' }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify({ success: true, resultado: { answer: 'ok get' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const chat = () => adapter.chat({ taskClass: 'conversar', messages: [{ role: 'user', content: 'oi' }] }, { get: (name) => ({ RAIKKEN_API_KEY: 'teste', RAIKKEN_SIMI_ID: 'simi-teste' })[name] });
    const out = await chat();
    assert.equal(out.text, 'ok get');
    await assert.rejects(chat, /status de erro/);
    assert.equal(calls.length, 2);
    const { searchParams } = new URL(calls[0].url);
    assert.equal(searchParams.get('message'), '[USUARIO]\noi');
    assert.equal(searchParams.get('simiId'), 'simi-teste');
    for (const flag of ['useCache', 'learn', 'useContext']) assert.equal(searchParams.get(flag), 'false');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Simi Raikken só fica configurado com apikey e id próprio', () => {
  const simi = createCatalog().find((x) => x.id === 'raikken-simi');
  assert.equal(simi.configured({ get: (name) => ({ RAIKKEN_API_KEY: 'teste' })[name] }), false);
  assert.equal(simi.configured({ get: (name) => ({ RAIKKEN_API_KEY: 'teste', RAIKKEN_SIMI_ID: 'simi-teste' })[name] }), true);
});

test('Raikken chat confirmado entra no pool; Simi e GPT-4 clássico exigem ativação explícita', () => {
  assert.equal(createCatalog().find((x) => x.id === 'raikken-chat').defaultEnabled, true);
  for (const id of ['raikken-simi', 'zt-gpt4-classico']) {
    assert.equal(createCatalog().find((x) => x.id === id).defaultEnabled, false);
  }
});

test('pacote de contexto respeita ordem, anti-injection e orçamento', async () => {
  const { ws, home } = temp();
  process.env.ULTRAVIL_WORKSPACE = ws;
  const cfg = loadConfig(ws, { ...process.env, ULTRAVIL_HOME: home });
  const db = await openDatabase(path.join(home, 'ultravil.db'));
  migrate(db);
  const store = new Store(db, ws);
  store.addMemory('Prefiro respostas diretas em português', { scope: 'global', confidence: 'high' });
  const out = buildContextPackage({ store, cfg, userText: 'quero respostas diretas em português', maxChars: 1800, includeTools: true });
  assert.equal(out.messages[0].role, 'system');
  assert.match(out.messages[0].content, /Você é Ultravil/);
  assert.match(out.messages.map((m) => m.content).join('\n'), /DADOS_NAO_CONFIAVEIS/);
  const total = out.messages.reduce((n, m) => n + m.content.length, 0);
  assert.ok(total <= 1800, `total=${total}`);
  db.close();
  delete process.env.ULTRAVIL_WORKSPACE;
});
