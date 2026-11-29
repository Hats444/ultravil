export type TaskClass = 'editar_codigo' | 'ler_resumir' | 'classificar' | 'extrair_memoria' | 'logs_longos' | 'offline' | 'conversar';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
}

export interface ToolSchema {
  name: string;
  description: string;
  risk: 'leitura' | 'escrita' | 'sensivel' | 'destrutiva';
  parameters: Record<string, unknown>;
}

export interface NormalizedToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface NormalizedResponse {
  kind: 'text' | 'tool_call';
  text?: string;
  toolCall?: NormalizedToolCall;
}

export interface ChatRequest {
  messages: ChatMessage[];
  taskClass: TaskClass;
  tools?: ToolSchema[];
  expectToolCall?: boolean;
  maxOutputChars?: number;
}

export interface SecretResolver {
  get(name: string): string | undefined;
}

export interface RouteAdapter {
  id: string;
  family: string;
  cost: number;
  timeoutMs: number;
  rpm: number;
  maxInputChars: number;
  supportsTools: boolean;
  privacyTier: 'externa' | 'local';
  defaultEnabled: boolean;
  chat(request: ChatRequest, secrets: SecretResolver): Promise<NormalizedResponse>;
  stream?(request: ChatRequest, secrets: SecretResolver): AsyncIterable<NormalizedResponse>;
  configured(secrets: SecretResolver): boolean;
}

export type RouteErrorKind = 'missing_key' | 'rate_limit' | 'timeout' | 'provider' | 'invalid_output' | 'network' | 'disabled';

export class RouteError extends Error {
  constructor(public kind: RouteErrorKind, message: string, public routeId?: string) {
    super(message);
    this.name = 'RouteError';
  }
}

export const flattenMessages = (messages: ChatMessage[]): string => messages.map((m) => {
  const role = m.role === 'system' ? 'SISTEMA' : m.role === 'user' ? 'USUARIO' : m.role === 'assistant' ? 'ASSISTENTE' : 'FERRAMENTA';
  return `[${role}]\n${m.content}`;
}).join('\n\n');

export const looksLikeProviderError = (text: string): boolean => /falha ao conectar|request failed with status|todos os m[eé]todos|internal server error|rate.?limit|muitas requisi|^\s*error\b|^\s*\{"?status"?\s*:\s*false|api key|apikey inv|assinatura expirou/i.test(text);

export const cleanText = (text: string): string => {
  const out = text.replace(/\r\n/g, '\n').trim();
  if (!out) throw new RouteError('invalid_output', 'resposta vazia');
  if (/^\s*<(!doctype|html)/i.test(out)) throw new RouteError('invalid_output', 'provedor devolveu HTML em vez de texto');
  if (looksLikeProviderError(out)) throw new RouteError('provider', 'provedor devolveu texto de erro');
  return out;
};
