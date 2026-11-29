import { ChatRequest, ChatMessage, NormalizedResponse, RouteAdapter, RouteError, SecretResolver, cleanText, flattenMessages } from './types';

const textFromJson = (value: unknown, depth = 0): string | undefined => {
  if (depth > 5 || value == null) return undefined;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = textFromJson(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const key of ['resultado', 'result', 'resposta', 'response', 'answer', 'text', 'content', 'data']) {
      if (key in obj) {
        const found = textFromJson(obj[key], depth + 1);
        if (found) return found;
      }
    }
  }
  return undefined;
};

const fetchWithTimeout = async (url: string, timeoutMs: number, init: RequestInit = {}): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fetch(url, { ...init, signal: controller.signal }),
      new Promise<Response>((_, reject) => {
        deadline = setTimeout(() => reject(new RouteError('timeout', 'timeout da rota')), timeoutMs + 100);
      }),
    ]);
  } catch (err) {
    if (err instanceof RouteError) throw err;
    if (err instanceof Error && err.name === 'AbortError') throw new RouteError('timeout', 'timeout da rota');
    throw new RouteError('network', 'falha de rede ao consultar a rota');
  } finally {
    clearTimeout(timer);
    clearTimeout(deadline);
  }
};

const readResponse = async (response: Response): Promise<string> => {
  const raw = await response.text();
  if (response.status === 429 || /muitas requisi/i.test(raw)) throw new RouteError('rate_limit', 'rota em rate limit');
  if (!response.ok) throw new RouteError('provider', `HTTP ${response.status}`);
  if (/text\/html/i.test(response.headers.get('content-type') || '') || /^\s*<(!doctype|html)/i.test(raw)) {
    throw new RouteError('invalid_output', 'provedor devolveu HTML');
  }
  try {
    const json = JSON.parse(raw) as unknown;
    if (json && typeof json === 'object') {
      const obj = json as Record<string, unknown>;
      if (obj.status === false || obj.success === false || obj.erro === true || obj.error === true) {
        throw new RouteError('provider', 'provedor devolveu status de erro');
      }
    }
    const text = textFromJson(json);
    if (!text) throw new RouteError('invalid_output', 'JSON sem campo de texto reconhecido');
    return cleanText(text);
  } catch (err) {
    if (err instanceof RouteError) throw err;
    return cleanText(raw);
  }
};

class ZeroTwoAdapter implements RouteAdapter {
  privacyTier = 'externa' as const;
  supportsTools = false;

  constructor(
    public id: string,
    public family: string,
    private endpoint: string,
    private param: 'texto' | 'query',
    public cost: number,
    public timeoutMs: number,
    public maxInputChars = 3600,
    public rpm = 20,
    public defaultEnabled = true,
  ) {}

  configured(secrets: SecretResolver): boolean {
    return Boolean(secrets.get('HANORK_API_KEY') || secrets.get('ZEROTWO_API_KEY'));
  }

  private key(secrets: SecretResolver): string {
    const key = secrets.get('HANORK_API_KEY') || secrets.get('ZEROTWO_API_KEY');
    if (!key) throw new RouteError('missing_key', 'configure HANORK_API_KEY ou ZEROTWO_API_KEY', this.id);
    return key;
  }

  async chat(request: ChatRequest, secrets: SecretResolver): Promise<NormalizedResponse> {
    const base = (secrets.get('HANORK_API_BASE') || secrets.get('ZEROTWO_API_BASE') || 'https://zero-two-apis.store').replace(/\/+$/, '');
    const prompt = flattenMessages(request.messages);
    const url = new URL(`${base}${this.endpoint}`);
    url.searchParams.set('apikey', this.key(secrets));
    url.searchParams.set(this.param, prompt);
    const response = await fetchWithTimeout(url.toString(), this.timeoutMs, {
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 Ultravil/0.1' },
    });
    const text = await readResponse(response);
    return { kind: 'text', text };
  }
}

class YutaAdapter implements RouteAdapter {
  privacyTier = 'externa' as const;
  supportsTools = false;
  rpm = 20;
  maxInputChars = 3600;
  timeoutMs = 30000;
  defaultEnabled = true;

  constructor(public id: string, public family: string, private endpoint: string, public cost = 2) {}

  configured(secrets: SecretResolver): boolean {
    return Boolean(secrets.get('YUTA_API_TOKEN')) && /^(1|true|sim|on)$/i.test(secrets.get('IA_YUTA_ATIVA') || '');
  }

  async chat(request: ChatRequest, secrets: SecretResolver): Promise<NormalizedResponse> {
    const token = secrets.get('YUTA_API_TOKEN');
    if (!token) throw new RouteError('missing_key', 'configure YUTA_API_TOKEN', this.id);
    if (!/^(1|true|sim|on)$/i.test(secrets.get('IA_YUTA_ATIVA') || '')) throw new RouteError('disabled', 'Yuta desligada; defina IA_YUTA_ATIVA=1', this.id);
    const base = (secrets.get('YUTA_API_BASE') || 'https://yuta-apis.xyz').replace(/\/+$/, '');
    const prompt = flattenMessages(request.messages);
    const url = new URL(`${base}${this.endpoint}`);
    url.searchParams.set('apitoken', token);
    url.searchParams.set('query', prompt);
    const response = await fetchWithTimeout(url.toString(), this.timeoutMs, {
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 Ultravil/0.1' },
    });
    const text = await readResponse(response);
    return { kind: 'text', text };
  }
}

class RaikkenAdapter implements RouteAdapter {
  privacyTier = 'externa' as const;
  supportsTools = false;
  rpm = 20;
  timeoutMs = 45000;

  constructor(
    public id: string,
    public family: string,
    private endpoint: string,
    private mode: 'chat' | 'simi',
    public cost = 1,
    public maxInputChars = 5000,
  ) {}

  get defaultEnabled(): boolean { return this.mode === 'chat'; }

  configured(secrets: SecretResolver): boolean {
    if (!secrets.get('RAIKKEN_API_KEY')) return false;
    return this.mode === 'chat' || Boolean(secrets.get('RAIKKEN_SIMI_ID'));
  }

  private params(request: ChatRequest, secrets: SecretResolver): Record<string, string> {
    const prompt = flattenMessages(request.messages);
    if (this.mode === 'simi') {
      const simiId = secrets.get('RAIKKEN_SIMI_ID');
      if (!simiId) throw new RouteError('missing_key', 'configure RAIKKEN_SIMI_ID para usar o Simi', this.id);
      return {
        simiId,
        message: prompt,
        useCache: 'false',
        learn: 'false',
        useContext: 'false',
      };
    }
    return { text: prompt };
  }

  async chat(request: ChatRequest, secrets: SecretResolver): Promise<NormalizedResponse> {
    const key = secrets.get('RAIKKEN_API_KEY');
    if (!key) throw new RouteError('missing_key', 'configure RAIKKEN_API_KEY', this.id);
    const base = (secrets.get('RAIKKEN_API_BASE') || 'https://api.raikken.com.br').replace(/\/+$/, '');
    const endpoint = `${base}${this.endpoint}`;
    const params = { ...this.params(request, secrets), apikey: key };

    const url = new URL(endpoint);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    const response = await fetchWithTimeout(url.toString(), this.timeoutMs, {
      redirect: 'error',
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 Ultravil/0.1' },
    });
    const text = await readResponse(response);
    return { kind: 'text', text: text.replaceAll(key, '[REDACTED_RAIKKEN_API_KEY]') };
  }
}

class LocalOpenAiAdapter implements RouteAdapter {
  id = 'local-openai';
  family = 'local';
  cost = 0;
  timeoutMs = 60000;
  rpm = 60;
  maxInputChars = 12000;
  supportsTools = true;
  privacyTier = 'local' as const;
  defaultEnabled = true;

  configured(secrets: SecretResolver): boolean {
    return Boolean(secrets.get('ULTRAVIL_LOCAL_BASE_URL') || secrets.get('OLLAMA_BASE_URL'));
  }

  async chat(request: ChatRequest, secrets: SecretResolver): Promise<NormalizedResponse> {
    const base = (secrets.get('ULTRAVIL_LOCAL_BASE_URL') || secrets.get('OLLAMA_BASE_URL') || '').replace(/\/+$/, '');
    if (!base) throw new RouteError('missing_key', 'configure ULTRAVIL_LOCAL_BASE_URL para fallback local', this.id);
    const model = secrets.get('ULTRAVIL_LOCAL_MODEL') || 'qwen2.5-coder:1.5b';
    const body: Record<string, unknown> = {
      model,
      messages: request.messages.map((m: ChatMessage) => ({ role: m.role === 'tool' ? 'user' : m.role, content: m.content })),
      temperature: 0.2,
    };
    if (request.tools?.length) {
      body.tools = request.tools.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
      body.tool_choice = 'auto';
    }
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const key = secrets.get('ULTRAVIL_LOCAL_API_KEY');
    if (key) headers.authorization = `Bearer ${key}`;
    const endpoint = base.endsWith('/chat/completions') ? base : `${base}${base.endsWith('/v1') ? '' : '/v1'}/chat/completions`;
    const response = await fetchWithTimeout(endpoint, this.timeoutMs, { method: 'POST', headers, body: JSON.stringify(body) });
    const raw = await response.text();
    if (response.status === 429) throw new RouteError('rate_limit', 'rota local em rate limit');
    if (!response.ok) throw new RouteError('provider', `HTTP ${response.status}`);
    let json: any;
    try { json = JSON.parse(raw); } catch { throw new RouteError('invalid_output', 'resposta local não é JSON'); }
    const message = json?.choices?.[0]?.message;
    const calls = message?.tool_calls;
    if (Array.isArray(calls) && calls.length) {
      const call = calls[0];
      let args: Record<string, unknown> = {};
      try { args = JSON.parse(call.function?.arguments || '{}'); } catch { throw new RouteError('invalid_output', 'tool_call local com argumentos inválidos'); }
      return { kind: 'tool_call', toolCall: { name: String(call.function?.name || ''), arguments: args } };
    }
    return { kind: 'text', text: cleanText(String(message?.content || '')) };
  }

  async *stream(request: ChatRequest, secrets: SecretResolver): AsyncIterable<NormalizedResponse> {
    const base = (secrets.get('ULTRAVIL_LOCAL_BASE_URL') || secrets.get('OLLAMA_BASE_URL') || '').replace(/\/+$/, '');
    if (!base) throw new RouteError('missing_key', 'configure ULTRAVIL_LOCAL_BASE_URL para fallback local', this.id);
    const model = secrets.get('ULTRAVIL_LOCAL_MODEL') || 'qwen2.5-coder:1.5b';
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const key = secrets.get('ULTRAVIL_LOCAL_API_KEY');
    if (key) headers.authorization = `Bearer ${key}`;
    const endpoint = base.endsWith('/chat/completions') ? base : `${base}${base.endsWith('/v1') ? '' : '/v1'}/chat/completions`;
    const response = await fetchWithTimeout(endpoint, this.timeoutMs, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: request.messages.map((m: ChatMessage) => ({ role: m.role === 'tool' ? 'user' : m.role, content: m.content })),
        temperature: 0.2,
        stream: true,
      }),
    });
    if (response.status === 429) throw new RouteError('rate_limit', 'rota local em rate limit');
    if (!response.ok) throw new RouteError('provider', `HTTP ${response.status}`);
    if (!response.body) throw new RouteError('invalid_output', 'resposta local sem corpo de stream');
    const decoder = new TextDecoder();
    let buffer = '';
    const emitLine = (line: string): string | undefined | null => {
      if (!line.startsWith('data:')) return undefined;
      const data = line.slice(5).trim();
      if (!data) return undefined;
      if (data === '[DONE]') return null;
      try {
        const json = JSON.parse(data);
        return String(json?.choices?.[0]?.delta?.content || json?.message?.content || '');
      } catch {
        return undefined;
      }
    };
    for await (const raw of response.body as any) {
      buffer += decoder.decode(raw as Uint8Array, { stream: true });
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trimEnd();
        buffer = buffer.slice(index + 1);
        const piece = emitLine(line);
        if (piece === null) return;
        if (piece) yield { kind: 'text', text: piece };
        index = buffer.indexOf('\n');
      }
    }
    const piece = emitLine(buffer.trim());
    if (piece) yield { kind: 'text', text: piece };
  }
}

class MockAdapter implements RouteAdapter {
  privacyTier = 'local' as const;
  cost = 0;
  timeoutMs = 1000;
  rpm = 999;
  maxInputChars = 10000;
  supportsTools = true;
  defaultEnabled = true;

  constructor(public id: string, public family: string, private failKind?: 'rate_limit' | 'timeout' | 'provider') {}

  configured(secrets: SecretResolver): boolean {
    return /^(1|true|sim|on)$/i.test(secrets.get('ULTRAVIL_MOCK_ROUTES') || '');
  }

  async chat(request: ChatRequest): Promise<NormalizedResponse> {
    if (this.failKind) throw new RouteError(this.failKind, `falha simulada ${this.failKind}`, this.id);
    const rawLast = [...request.messages].reverse().find((m) => m.role === 'user')?.content || '';
    const wrapped = rawLast.match(/\[PEDIDO_ATUAL_DO_USUARIO:[^\]]+\]\n([\s\S]*?)\n\[\/PEDIDO_ATUAL_DO_USUARIO\]/);
    const last = (wrapped?.[1] || rawLast).trim();
    if (request.expectToolCall) {
      if (last.includes('[OBSERVACOES_DE_FERRAMENTAS')) {
        return { kind: 'text', text: JSON.stringify({ final: `mock ${this.id}: tarefa concluída com base nas observações` }) };
      }
      const fileToken = (last.match(/([\w.-]+\/[\\\w./-]+|[\w-]+\.[a-z0-9]{1,8})(?=\s|$)/i) || [])[1];
      if (/\b(?:ler|leia|analise|analisar|mostre|mostrar|resuma)\b/i.test(last)) {
        return { kind: 'tool_call', toolCall: { name: 'read_file', arguments: { path: fileToken || 'README.md' } } };
      }
      const edit = last.match(/(?:edite|editar|troque|trocar)\s+([\w./\\-]+)\s+(?:de\s+|trocando\s+)?(.+?)\s+(?:por|para)\s+(.+)$/i);
      if (edit) {
        return { kind: 'tool_call', toolCall: { name: 'edit_file', arguments: { path: edit[1], oldText: edit[2], newText: edit[3] } } };
      }
      const write = last.match(/(?:crie|criar|escreva|escrever)\s+([\w./\\-]+)\s+(?:com|contendo)\s+(?:conteudo\s+|conteúdo\s+)?(.+)$/i);
      if (write) {
        return { kind: 'tool_call', toolCall: { name: 'write_file', arguments: { path: write[1], content: write[2] } } };
      }
    }
    return { kind: 'text', text: `mock ${this.id}: ${last.slice(0, 240)}` };
  }

  async *stream(request: ChatRequest): AsyncIterable<NormalizedResponse> {
    const response = await this.chat(request);
    if (response.kind !== 'text' || !response.text) return;
    const size = Math.max(1, Math.ceil(response.text.length / 4));
    for (let i = 0; i < response.text.length; i += size) {
      yield { kind: 'text', text: response.text.slice(i, i + size) };
    }
  }
}

export const createCatalog = (): RouteAdapter[] => [
  new ZeroTwoAdapter('zt-gpt4o-mini', 'gpt4omini', '/api/ia2/gpt4o_mini', 'texto', 1, 35000),
  new ZeroTwoAdapter('zt-gpt35', 'gpt35', '/api/ia2/gpt35', 'texto', 1, 35000),
  new ZeroTwoAdapter('zt-qwen', 'qwen', '/api/ia2/qwen', 'texto', 1, 35000),
  new ZeroTwoAdapter('zt-llama31', 'llama31', '/api/ia2/llama31', 'texto', 1, 35000),
  new ZeroTwoAdapter('zt-gpt4o', 'gpt4o', '/api/ia2/gpt4o', 'texto', 2, 35000),
  new ZeroTwoAdapter('zt-gpt4', 'gpt4', '/api/ia2/gpt4', 'texto', 2, 35000),
  new ZeroTwoAdapter('zt-claudesonnet', 'claude', '/api/ia2/claudesonnet', 'texto', 2, 35000),
  new ZeroTwoAdapter('zt-geminipro', 'gemini', '/api/ia2/geminipro', 'texto', 2, 35000),
  new ZeroTwoAdapter('zt-llama33', 'llama', '/api/ia2/llama33', 'texto', 2, 35000),
  new ZeroTwoAdapter('zt-deepseek', 'deepseek', '/api/ia2/deepseek', 'texto', 2, 35000),
  new ZeroTwoAdapter('zt-qwencoder', 'qwencoder', '/api/ia2/qwencoder', 'texto', 2, 35000),
  new ZeroTwoAdapter('zt-deepseek-r1', 'deepseekr1', '/api/ia2/deepseek_r1', 'texto', 3, 45000),
  new ZeroTwoAdapter('zt-gpt-classico', 'gpt', '/api/ia/gpt', 'query', 2, 30000),
  new ZeroTwoAdapter('zt-gpt4-classico', 'gpt4classico', '/api/ia/gpt4', 'query', 3, 30000, 3600, 20, false),
  new YutaAdapter('yuta-gpt', 'gpt', '/api/ias/gpt'),
  new YutaAdapter('yuta-gemini', 'gemini', '/api/ias/gemini'),
  new YutaAdapter('yuta-geminipro', 'gemini', '/api/ias/gemini-pro'),
  new YutaAdapter('yuta-perplexity', 'perplexity', '/api/ias/perplexity-ai'),
  new RaikkenAdapter('raikken-chat', 'raikken', '/api/ai/chat', 'chat', 1, 5000),
  new RaikkenAdapter('raikken-simi', 'simi', '/api/simi/chat', 'simi', 1, 5000),
  new LocalOpenAiAdapter(),
  new MockAdapter('mock-falha', 'mock', 'rate_limit'),
  new MockAdapter('mock-ok', 'mock'),
];
