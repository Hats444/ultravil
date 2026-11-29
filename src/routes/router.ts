import { Database, Row } from '../core/db';
import { Store } from '../core/store';
import { redact } from '../core/redact';
import { newId, nowIso, truncate } from '../core/util';
import { ChatMessage, ChatRequest, NormalizedResponse, RouteAdapter, RouteError, SecretResolver, TaskClass } from './types';
import { fallbackProtocol, parseFallbackResponse } from './toolspec';

export interface RouteStatus {
  id: string;
  family: string;
  enabled: boolean;
  configured: boolean;
  privacyTier: string;
  cost: number;
  rpm: number;
  cooldownUntil?: string;
  consecutiveFail: number;
  ok: number;
  fail: number;
  p50Ms?: number;
  p95Ms?: number;
  usageLastMinute: number;
  lastError?: string;
}

const BASE_WEIGHTS: Record<TaskClass, Record<string, number>> = {
  editar_codigo: { qwencoder: 8, deepseek: 7, deepseekr1: 6, claude: 6, gpt4o: 6, gpt4: 5, gpt: 5, raikken: 5, qwen: 4, gemini: 4, simi: 2, mock: 9, local: 1 },
  ler_resumir: { gpt4omini: 8, gpt35: 8, perplexity: 7, gemini: 6, raikken: 5, qwen: 5, simi: 3, mock: 9, local: 2 },
  classificar: { gpt4omini: 9, gpt35: 9, llama31: 7, qwen: 7, gpt: 7, gemini: 7, raikken: 5, simi: 3, mock: 9, local: 2 },
  extrair_memoria: { gpt4omini: 9, gpt35: 9, llama31: 7, qwen: 7, raikken: 5, simi: 3, mock: 9, local: 2 },
  logs_longos: { gemini: 8, deepseek: 7, deepseekr1: 6, qwen: 6, raikken: 4, local: 4, mock: 9 },
  offline: { local: 10, mock: 9 },
  conversar: { claude: 7, gpt4o: 7, gpt4: 6, gemini: 6, raikken: 6, deepseek: 5, gpt4omini: 5, simi: 4, mock: 9, local: 2 },
};

export class Router {
  constructor(private adapters: RouteAdapter[], private db: Database, private store: Store, private secrets: SecretResolver) {}

  private setting(id: string): Row | undefined {
    return this.db.get('SELECT * FROM route_settings WHERE route_id=?', [id]);
  }

  isEnabled(adapter: RouteAdapter): boolean {
    const row = this.setting(adapter.id);
    return row ? Number(row.enabled) === 1 : adapter.defaultEnabled;
  }

  setEnabled(id: string, enabled: boolean): void {
    if (!this.adapters.some((x) => x.id === id)) throw new Error(`rota desconhecida: ${id}`);
    this.db.run('INSERT INTO route_settings(route_id,enabled,updated_at) VALUES(?,?,?) ON CONFLICT(route_id) DO UPDATE SET enabled=excluded.enabled, updated_at=excluded.updated_at', [id, enabled ? 1 : 0, nowIso()]);
    this.store.audit('route.toggled', { id, enabled });
  }

  setWeight(id: string, taskClass: TaskClass, weight: number): void {
    if (!this.adapters.some((x) => x.id === id)) throw new Error(`rota desconhecida: ${id}`);
    if (!Number.isFinite(weight) || weight < -100 || weight > 100) throw new Error('peso deve ficar entre -100 e 100');
    const row = this.setting(id);
    let weights: Record<string, number> = {};
    try { weights = row?.weights_json ? JSON.parse(String(row.weights_json)) : {}; } catch { weights = {}; }
    weights[taskClass] = weight;
    const enabled = row ? Number(row.enabled) : 1;
    this.db.run('INSERT INTO route_settings(route_id,enabled,weights_json,updated_at) VALUES(?,?,?,?) ON CONFLICT(route_id) DO UPDATE SET weights_json=excluded.weights_json, updated_at=excluded.updated_at', [
      id, enabled, JSON.stringify(weights), nowIso(),
    ]);
    this.store.audit('route.weighted', { id, taskClass, weight });
  }

  private metric(id: string, taskClass: TaskClass): Row | undefined {
    return this.db.get('SELECT * FROM route_metrics WHERE route_id=? AND task_class=?', [id, taskClass]);
  }

  private globalCooldown(id: string): string | undefined {
    const row = this.db.get('SELECT cooldown_until FROM route_metrics WHERE route_id=? AND cooldown_until IS NOT NULL ORDER BY cooldown_until DESC LIMIT 1', [id]);
    return row?.cooldown_until as string | undefined;
  }

  private usageLastMinute(id: string): number {
    const since = new Date(Date.now() - 60_000).toISOString();
    const row = this.db.get('SELECT COUNT(*) AS n FROM route_usage WHERE route_id=? AND created_at>=?', [id, since]);
    return Number(row?.n ?? 0);
  }

  private percentile(id: string, taskClass: TaskClass, p: number): number | undefined {
    const rows = this.db.all('SELECT latency_ms FROM route_usage WHERE route_id=? AND task_class=? AND success=1 ORDER BY created_at DESC LIMIT 50', [id, taskClass]);
    if (!rows.length) return undefined;
    const values = rows.map((x) => Number(x.latency_ms)).sort((a, b) => a - b);
    return values[Math.min(values.length - 1, Math.floor((p / 100) * values.length))];
  }

  private updateMetric(adapter: RouteAdapter, taskClass: TaskClass, ok: boolean, latencyMs: number, error?: string): void {
    const old = this.metric(adapter.id, taskClass);
    const now = nowIso();
    const consecutive = ok ? 0 : Number(old?.consecutive_fail ?? 0) + 1;
    let cooldownUntil: string | null = null;
    if (!ok) {
      const base = /rate.limit/i.test(error || '') ? 120_000 : /timeout/i.test(error || '') ? 60_000 : 90_000;
      const exponent = Math.min(4, Math.max(0, consecutive - 1));
      const jitter = 0.85 + Math.random() * 0.3;
      cooldownUntil = new Date(Date.now() + Math.min(600_000, base * (2 ** exponent)) * jitter).toISOString();
    }
    this.db.run(`INSERT INTO route_metrics(route_id,task_class,ok,fail,consecutive_fail,p50_ms,p95_ms,cooldown_until,last_error_redacted,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(route_id,task_class) DO UPDATE SET
        ok=excluded.ok, fail=excluded.fail, consecutive_fail=excluded.consecutive_fail,
        p50_ms=excluded.p50_ms, p95_ms=excluded.p95_ms, cooldown_until=excluded.cooldown_until,
        last_error_redacted=excluded.last_error_redacted, updated_at=excluded.updated_at`, [
      adapter.id,
      taskClass,
      Number(old?.ok ?? 0) + (ok ? 1 : 0),
      Number(old?.fail ?? 0) + (ok ? 0 : 1),
      consecutive,
      this.percentile(adapter.id, taskClass, 50) ?? latencyMs,
      this.percentile(adapter.id, taskClass, 95) ?? latencyMs,
      cooldownUntil,
      error ? truncate(redact(error), 500) : null,
      now,
    ]);
  }

  private recordUsage(adapter: RouteAdapter, request: ChatRequest, latencyMs: number, success: boolean, outputChars: number, error?: string): void {
    const inputChars = request.messages.reduce((n, m) => n + m.content.length, 0);
    this.db.run('INSERT INTO route_usage(id,route_id,task_class,input_chars,output_chars,latency_ms,cost,success,error_redacted,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', [
      newId('use'), adapter.id, request.taskClass, inputChars, outputChars, latencyMs, adapter.cost, success ? 1 : 0, error ? truncate(redact(error), 500) : null, nowIso(),
    ]);
  }

  statuses(taskClass: TaskClass = 'conversar'): RouteStatus[] {
    return this.adapters.map((adapter) => {
      const metric = this.metric(adapter.id, taskClass);
      return {
        id: adapter.id,
        family: adapter.family,
        enabled: this.isEnabled(adapter),
        configured: adapter.configured(this.secrets),
        privacyTier: adapter.privacyTier,
        cost: adapter.cost,
        rpm: adapter.rpm,
        cooldownUntil: this.globalCooldown(adapter.id),
        consecutiveFail: Number(metric?.consecutive_fail ?? 0),
        ok: Number(metric?.ok ?? 0),
        fail: Number(metric?.fail ?? 0),
        p50Ms: metric?.p50_ms == null ? undefined : Number(metric.p50_ms),
        p95Ms: metric?.p95_ms == null ? undefined : Number(metric.p95_ms),
        usageLastMinute: this.usageLastMinute(adapter.id),
        lastError: metric?.last_error_redacted as string | undefined,
      };
    });
  }

  costReport(): string {
    const rows = this.db.all(`SELECT route_id, task_class, COUNT(*) AS calls, SUM(success) AS ok, SUM(cost) AS cost,
      SUM(input_chars) AS input_chars, SUM(output_chars) AS output_chars, ROUND(AVG(latency_ms)) AS avg_ms
      FROM route_usage GROUP BY route_id, task_class ORDER BY cost DESC, calls DESC LIMIT 50`);
    if (!rows.length) return 'sem uso de rotas registrado';
    return rows.map((r) => `${r.route_id}/${r.task_class}: ${r.calls} chamadas, ${r.ok} ok, custo ${r.cost}, entrada ${r.input_chars} chars, saída ${r.output_chars} chars, média ${r.avg_ms}ms`).join('\n');
  }

  private weight(adapter: RouteAdapter, taskClass: TaskClass): number {
    const custom = this.setting(adapter.id)?.weights_json;
    if (custom) {
      try {
        const parsed = JSON.parse(String(custom)) as Record<string, number>;
        if (typeof parsed[taskClass] === 'number') return parsed[taskClass];
      } catch { /* ignora peso inválido */ }
    }
    return BASE_WEIGHTS[taskClass][adapter.family] ?? (adapter.privacyTier === 'local' ? 1 : 3);
  }

  private candidates(taskClass: TaskClass): RouteAdapter[] {
    const now = nowIso();
    const usable = this.adapters.filter((adapter) => {
      if (!this.isEnabled(adapter)) return false;
      if (!adapter.configured(this.secrets)) return false;
      const cooldown = this.globalCooldown(adapter.id);
      if (cooldown && cooldown > now) return false;
      if (this.usageLastMinute(adapter.id) >= adapter.rpm) return false;
      return true;
    });
    const byWeight = (a: RouteAdapter, b: RouteAdapter): number => this.weight(b, taskClass) - this.weight(a, taskClass) || a.cost - b.cost || a.id.localeCompare(b.id);
    const external = usable.filter((x) => x.privacyTier !== 'local').sort(byWeight);
    const local = usable.filter((x) => x.privacyTier === 'local').sort(byWeight);
    if (!external.length && !local.length) return [];
    if (taskClass === 'offline') return local;

    const rotate = (items: RouteAdapter[], keySuffix: string): RouteAdapter[] => {
      if (!items.length) return [];
      const key = `router.rr.${taskClass}.${keySuffix}`;
      const ptr = Number(this.store.getSetting(key) || 0);
      this.store.setSetting(key, String(ptr + 1));
      const k = ptr % items.length;
      return [...items.slice(k), ...items.slice(0, k)];
    };

    // Rotas externas primeiro; locais ficam sempre por último como contingência de indisponibilidade.
    return [...rotate(external, 'externa'), ...rotate(local, 'local')];
  }

  private fitInput(request: ChatRequest, maxChars: number): ChatRequest {
    const messages = request.messages.map((m) => ({ ...m }));
    let excess = messages.reduce((n, m) => n + m.content.length, 0) - Math.max(0, maxChars);
    if (excess <= 0) return { ...request, messages };
    const middle = messages.slice(1, -1).sort((a, b) => b.content.length - a.content.length);
    const first = messages.length > 1 ? [messages[0]] : [];
    for (const message of [...middle, ...messages.slice(-1), ...first]) {
      if (excess <= 0) break;
      const cut = Math.min(excess, message.content.length);
      message.content = message.content.slice(0, message.content.length - cut);
      excess -= cut;
    }
    return { ...request, messages: messages.filter((message) => message.content) };
  }

  private prepareRequest(request: ChatRequest, adapter: RouteAdapter): ChatRequest {
    if (!request.expectToolCall || adapter.supportsTools) return this.fitInput(request, adapter.maxInputChars);
    const protocol: ChatMessage = { role: 'system', content: fallbackProtocol(request.tools || []) };
    const base = this.fitInput(request, adapter.maxInputChars - protocol.content.length).messages;
    const last = base.pop();
    const messages: ChatMessage[] = last ? [...base, protocol, last] : [...base, protocol];
    return { ...request, messages, tools: undefined };
  }

  async chat(request: ChatRequest, onChunk?: (chunk: string) => void, limit?: { attempts: number; cost: number; validate?: (response: NormalizedResponse) => boolean }): Promise<NormalizedResponse & { routeId: string; attempts: string[] }> {
    const ordered = this.candidates(request.taskClass);
    const candidates = limit ? ordered.filter((route) => route.cost <= limit.cost).slice(0, limit.attempts) : ordered;
    if (!candidates.length) {
      throw new RouteError('missing_key', 'nenhuma rota configurada/saudável; configure chaves ou fallback local', undefined);
    }
    const attempts: string[] = [];
    const errors: string[] = [];
    for (const adapter of candidates) {
      attempts.push(adapter.id);
      const started = Date.now();
      try {
        const fitted = this.prepareRequest(request, adapter);
        let response: NormalizedResponse;
        if (onChunk && adapter.stream && !request.expectToolCall) {
          let text = '';
          for await (const part of adapter.stream(fitted, this.secrets)) {
            if (part.kind === 'text' && part.text) {
              text += part.text;
              onChunk(part.text);
            }
          }
          response = { kind: 'text', text };
        } else {
          response = await adapter.chat(fitted, this.secrets);
        }
        let normalized = response;
        if (request.expectToolCall && response.kind === 'text' && response.text) {
          try {
            normalized = parseFallbackResponse(response.text, request.tools) as NormalizedResponse;
          } catch (err) {
            throw new RouteError('invalid_output', err instanceof Error ? err.message : String(err), adapter.id);
          }
        }
        if (normalized.kind === 'text') normalized.text = truncate(normalized.text || '', request.maxOutputChars || 5000);
        if (limit?.validate && !limit.validate(normalized)) {
          throw new RouteError('invalid_output', 'resposta não atende ao formato pedido', adapter.id);
        }
        const latency = Date.now() - started;
        const outChars = normalized.text?.length ?? JSON.stringify(normalized.toolCall ?? {}).length;
        this.recordUsage(adapter, request, latency, true, outChars);
        this.updateMetric(adapter, request.taskClass, true, latency);
        this.store.audit('route.success', { route: adapter.id, taskClass: request.taskClass, latency });
        return { ...normalized, routeId: adapter.id, attempts };
      } catch (err) {
        const message = err instanceof RouteError ? `${err.kind}: ${err.message}` : err instanceof Error ? err.message : String(err);
        const latency = Date.now() - started;
        this.recordUsage(adapter, request, latency, false, 0, message);
        this.updateMetric(adapter, request.taskClass, false, latency, message);
        this.store.audit('route.failure', { route: adapter.id, taskClass: request.taskClass, error: message });
        errors.push(`${adapter.id}: ${redact(message)}`);
      }
    }
    throw new RouteError('provider', `todas as rotas falharam: ${errors.join(' | ')}`);
  }

  async probe(): Promise<string> {
    const lines: string[] = [];
    for (const adapter of this.adapters) {
      if (!this.isEnabled(adapter)) {
        lines.push(`${adapter.id}: desligada`);
        continue;
      }
      if (!adapter.configured(this.secrets)) {
        lines.push(`${adapter.id}: sem configuração/chave`);
        continue;
      }
      const request = { taskClass: 'classificar' as const, messages: [{ role: 'user' as const, content: 'Responda apenas: ok' }] };
      const started = Date.now();
      try {
        const response = await adapter.chat(request, this.secrets);
        const latency = Date.now() - started;
        this.recordUsage(adapter, request, latency, true, response.text?.length ?? 0);
        this.updateMetric(adapter, 'classificar', true, latency);
        lines.push(`${adapter.id}: ok (${latency}ms)`);
      } catch (err) {
        const latency = Date.now() - started;
        const message = err instanceof RouteError ? `${err.kind}: ${err.message}` : err instanceof Error ? err.message : String(err);
        this.recordUsage(adapter, request, latency, false, 0, message);
        this.updateMetric(adapter, 'classificar', false, latency, message);
        lines.push(`${adapter.id}: falha — ${redact(message)}`);
      }
    }
    return lines.join('\n');
  }
}

export const envSecrets = (vaultGet?: (name: string) => string | undefined): SecretResolver => ({
  get(name: string): string | undefined {
    return process.env[name] || vaultGet?.(name);
  },
});
