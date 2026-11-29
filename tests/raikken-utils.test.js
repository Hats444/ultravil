const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { RaikkenApi, RaikkenMedia, formatRaikkenResult } = require('../dist/raikken/client');

const root = path.resolve(__dirname, '..');
const cliEntry = path.join(root, 'dist', 'cli.js');

const withFetch = async (fn) => {
  const calls = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: new URL(String(url)), init });
    return new Response(JSON.stringify({ success: true, resultado: { resposta: 'ok' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try { return { out: await fn(), calls }; }
  finally { globalThis.fetch = old; }
};

test('RaikkenApi chama grammarly, tts e imagem com parâmetros documentados', async () => {
  const api = new RaikkenApi((name) => name === 'RAIKKEN_API_KEY' ? 'fake-key' : undefined);
  const g = await withFetch(() => api.grammarly('texto de teste'));
  assert.equal(g.calls[0].url.pathname, '/api/ai/grammarly');
  assert.equal(g.calls[0].url.searchParams.get('text'), 'texto de teste');
  const t = await withFetch(() => api.tts('olá', 'ChristopherMultilingual'));
  assert.equal(t.calls[0].url.pathname, '/api/ai/tts');
  assert.equal(t.calls[0].url.searchParams.get('voice'), 'ChristopherMultilingual');
  const i = await withFetch(() => api.image('upscale', 'https://exemplo.com/a.png', { provider: 'sharpify', scale: 2 }));
  assert.equal(i.calls[0].url.pathname, '/api/ai/image/upscale');
  assert.equal(i.calls[0].url.searchParams.get('provider'), 'sharpify');
  assert.equal(i.calls[0].url.searchParams.get('scale'), '2');
  const il = await withFetch(() => api.image('upscale', 'https://exemplo.com/a.png', { provider: 'iloveimg', scale: 2 }));
  assert.equal(il.calls[0].url.pathname, '/api/ai/image/upscale/iloveimg');
  assert.equal(il.calls[0].url.searchParams.get('provider'), null);
});

test('RaikkenApi cria Simi por POST e formata resposta limpa', async () => {
  const api = new RaikkenApi((name) => name === 'RAIKKEN_API_KEY' ? 'fake-key' : undefined);
  const { out, calls } = await withFetch(() => api.simiCreate('ultravil', 'Você é um assistente privado'));
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].url.pathname, '/api/simi/create');
  assert.equal(calls[0].url.searchParams.get('apikey'), 'fake-key');
  assert.equal(JSON.parse(calls[0].init.body).apikey, undefined);
  assert.match(String(calls[0].init.body), /systemPrompt/);
  assert.equal(formatRaikkenResult(out), 'ok');
});

test('RaikkenApi monta operações Simi por ID e nunca usa corpo JSON em DELETE', async () => {
  const api = new RaikkenApi(() => 'fake-key');
  const { calls } = await withFetch(async () => {
    await api.simiPatch('simi-1', 'Novo prompt');
    await api.simiChat('simi-1', 'Olá');
    await api.simiGreeting('simi-1');
    await api.simiTeach('simi-1', 'Qual?', 'Esta');
    await api.simiForget('simi-1', 'Qual?');
    await api.simiState('simi-1', 'cache');
    await api.simiState('simi-1', 'context', true);
    await api.simiDelete('simi-1');
  });
  assert.deepEqual(calls.map(({ url, init }) => [init.method, url.pathname]), [
    ['PATCH', '/api/simi/simi-1'], ['GET', '/api/simi/chat'], ['GET', '/api/simi/simi-1/greeting'],
    ['GET', '/api/simi/teach'], ['GET', '/api/simi/forget'], ['GET', '/api/simi/simi-1/cache'],
    ['DELETE', '/api/simi/simi-1/context'], ['DELETE', '/api/simi/simi-1'],
  ]);
  assert.equal(JSON.parse(calls[0].init.body).systemPrompt, 'Novo prompt');
  assert.equal(calls[1].url.searchParams.get('learn'), 'false');
  assert.equal(calls[3].url.searchParams.get('answer'), 'Esta');
  assert.equal(calls[4].url.searchParams.get('question'), 'Qual?');
  assert.equal(calls[6].init.headers['content-type'], undefined);
  assert.throws(() => api.simiDelete('../context/all'), /ID de Simi inválido/);
});

test('Raikken conserva classificação, URLs de mídia e PNG binário sem expor a chave', async () => {
  const api = new RaikkenApi(() => 'fake-key');
  const old = globalThis.fetch;
  try {
    assert.match(formatRaikkenResult({ resultado: { text: 'amostra', score: 0 } }), /"score": 0/);
    assert.equal(formatRaikkenResult({ resultado: { audio_url: 'https://example.com/audio.mp3' } }), 'https://example.com/audio.mp3');
    assert.equal(formatRaikkenResult({ resultado: { image_url: ['https://example.com/out.png'] } }), 'https://example.com/out.png');
    globalThis.fetch = async () => new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'content-type': 'image/png' } });
    const media = await api.image('removebg', 'https://example.com/in.png');
    assert.ok(media instanceof RaikkenMedia);
    assert.equal(media.extension, 'png');
    assert.deepEqual(media.bytes, Buffer.from([137, 80, 78, 71]));
    globalThis.fetch = async () => new Response(JSON.stringify({ success: false, message: 'Erro: fake-key' }), { status: 500 });
    await assert.rejects(() => api.grammarly('oi'), (err) => /HTTP 500/.test(err.message) && !err.message.includes('fake-key'));
  } finally { globalThis.fetch = old; }
});

test('RaikkenApi rejeita operação de imagem fora do catálogo', async () => {
  const api = new RaikkenApi((name) => name === 'RAIKKEN_API_KEY' ? 'fake-key' : undefined);
  assert.throws(() => api.image('bad', 'https://x'), /operação de imagem desconhecida/);
});

test('CLI /raikken rotas lista todas as rotas utilitárias sem chamar rede', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-rk-test-'));
  const ws = path.join(base, 'ws');
  const home = path.join(base, 'home');
  fs.mkdirSync(ws);
  const r = spawnSync(process.execPath, [cliEntry, 'raikken', 'rotas'], {
    cwd: ws,
    encoding: 'utf8',
    env: { ...process.env, ULTRAVIL_HOME: home, NO_COLOR: '1' },
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  for (const text of ['grammarly', 'tts', 'upscale', 'removebg', 'enhance', 'colorize', 'unwatermark', 'simi-list', 'simi-create', 'simi-chat', 'simi-delete', 'simi-clear-context']) {
    assert.match(r.stdout, new RegExp(text));
  }
});

test('CLI bloqueia escrita Simi em plan, exclusão sem ID digitado e acesso em privado', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ultravil-rk-policy-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const run = (args, env = {}) => spawnSync(process.execPath, [cliEntry, '--yes', ...args], {
    cwd: base, encoding: 'utf8', env: { ...process.env, ULTRAVIL_HOME: path.join(base, 'home'), ...env },
  });
  assert.match(run(['--mode', 'plan', 'raikken', 'simi-teach', 'simi-1', 'pergunta', 'resposta']).stderr, /modo plan/);
  assert.match(run(['--mode', 'auto', 'raikken', 'simi-delete', 'simi-1']).stderr, /ação não confirmada/);
  assert.match(run(['raikken', 'simi-list'], { ULTRAVIL_PRIVADO: '1' }).stderr, /modo privado/);
});
