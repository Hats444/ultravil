"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.envSecrets = exports.Router = void 0;
const redact_1 = require("../core/redact");
const util_1 = require("../core/util");
const types_1 = require("./types");
const toolspec_1 = require("./toolspec");
const BASE_WEIGHTS = {
    editar_codigo: { qwencoder: 8, deepseek: 7, deepseekr1: 6, claude: 6, gpt4o: 6, gpt4: 5, gpt: 5, raikken: 5, qwen: 4, gemini: 4, simi: 2, mock: 9, local: 1 },
    ler_resumir: { gpt4omini: 8, gpt35: 8, perplexity: 7, gemini: 6, raikken: 5, qwen: 5, simi: 3, mock: 9, local: 2 },
    classificar: { gpt4omini: 9, gpt35: 9, llama31: 7, qwen: 7, gpt: 7, gemini: 7, raikken: 5, simi: 3, mock: 9, local: 2 },
    extrair_memoria: { gpt4omini: 9, gpt35: 9, llama31: 7, qwen: 7, raikken: 5, simi: 3, mock: 9, local: 2 },
    logs_longos: { gemini: 8, deepseek: 7, deepseekr1: 6, qwen: 6, raikken: 4, local: 4, mock: 9 },
    offline: { local: 10, mock: 9 },
    conversar: { claude: 7, gpt4o: 7, gpt4: 6, gemini: 6, raikken: 6, deepseek: 5, gpt4omini: 5, simi: 4, mock: 9, local: 2 },
};
class Router {
    adapters;
    db;
    store;
    secrets;
    constructor(adapters, db, store, secrets) {
        this.adapters = adapters;
        this.db = db;
        this.store = store;
        this.secrets = secrets;
    }
    setting(id) {
        return this.db.get('SELECT * FROM route_settings WHERE route_id=?', [id]);
    }
    isEnabled(adapter) {
        const row = this.setting(adapter.id);
        return row ? Number(row.enabled) === 1 : adapter.defaultEnabled;
    }
    setEnabled(id, enabled) {
        if (!this.adapters.some((x) => x.id === id))
            throw new Error(`rota desconhecida: ${id}`);
        this.db.run('INSERT INTO route_settings(route_id,enabled,updated_at) VALUES(?,?,?) ON CONFLICT(route_id) DO UPDATE SET enabled=excluded.enabled, updated_at=excluded.updated_at', [id, enabled ? 1 : 0, (0, util_1.nowIso)()]);
        this.store.audit('route.toggled', { id, enabled });
    }
    setWeight(id, taskClass, weight) {
        if (!this.adapters.some((x) => x.id === id))
            throw new Error(`rota desconhecida: ${id}`);
        if (!Number.isFinite(weight) || weight < -100 || weight > 100)
            throw new Error('peso deve ficar entre -100 e 100');
        const row = this.setting(id);
        let weights = {};
        try {
            weights = row?.weights_json ? JSON.parse(String(row.weights_json)) : {};
        }
        catch {
            weights = {};
        }
        weights[taskClass] = weight;
        const enabled = row ? Number(row.enabled) : 1;
        this.db.run('INSERT INTO route_settings(route_id,enabled,weights_json,updated_at) VALUES(?,?,?,?) ON CONFLICT(route_id) DO UPDATE SET weights_json=excluded.weights_json, updated_at=excluded.updated_at', [
            id, enabled, JSON.stringify(weights), (0, util_1.nowIso)(),
        ]);
        this.store.audit('route.weighted', { id, taskClass, weight });
    }
    metric(id, taskClass) {
        return this.db.get('SELECT * FROM route_metrics WHERE route_id=? AND task_class=?', [id, taskClass]);
    }
    globalCooldown(id) {
        const row = this.db.get('SELECT cooldown_until FROM route_metrics WHERE route_id=? AND cooldown_until IS NOT NULL ORDER BY cooldown_until DESC LIMIT 1', [id]);
        return row?.cooldown_until;
    }
    usageLastMinute(id) {
        const since = new Date(Date.now() - 60_000).toISOString();
        const row = this.db.get('SELECT COUNT(*) AS n FROM route_usage WHERE route_id=? AND created_at>=?', [id, since]);
        return Number(row?.n ?? 0);
    }
    percentile(id, taskClass, p) {
        const rows = this.db.all('SELECT latency_ms FROM route_usage WHERE route_id=? AND task_class=? AND success=1 ORDER BY created_at DESC LIMIT 50', [id, taskClass]);
        if (!rows.length)
            return undefined;
        const values = rows.map((x) => Number(x.latency_ms)).sort((a, b) => a - b);
        return values[Math.min(values.length - 1, Math.floor((p / 100) * values.length))];
    }
    updateMetric(adapter, taskClass, ok, latencyMs, error) {
        const old = this.metric(adapter.id, taskClass);
        const now = (0, util_1.nowIso)();
        const consecutive = ok ? 0 : Number(old?.consecutive_fail ?? 0) + 1;
        let cooldownUntil = null;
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
            error ? (0, util_1.truncate)((0, redact_1.redact)(error), 500) : null,
            now,
        ]);
    }
    recordUsage(adapter, request, latencyMs, success, outputChars, error) {
        const inputChars = request.messages.reduce((n, m) => n + m.content.length, 0);
        this.db.run('INSERT INTO route_usage(id,route_id,task_class,input_chars,output_chars,latency_ms,cost,success,error_redacted,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', [
            (0, util_1.newId)('use'), adapter.id, request.taskClass, inputChars, outputChars, latencyMs, adapter.cost, success ? 1 : 0, error ? (0, util_1.truncate)((0, redact_1.redact)(error), 500) : null, (0, util_1.nowIso)(),
        ]);
    }
    statuses(taskClass = 'conversar') {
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
                lastError: metric?.last_error_redacted,
            };
        });
    }
    costReport() {
        const rows = this.db.all(`SELECT route_id, task_class, COUNT(*) AS calls, SUM(success) AS ok, SUM(cost) AS cost,
      SUM(input_chars) AS input_chars, SUM(output_chars) AS output_chars, ROUND(AVG(latency_ms)) AS avg_ms
      FROM route_usage GROUP BY route_id, task_class ORDER BY cost DESC, calls DESC LIMIT 50`);
        if (!rows.length)
            return 'sem uso de rotas registrado';
        return rows.map((r) => `${r.route_id}/${r.task_class}: ${r.calls} chamadas, ${r.ok} ok, custo ${r.cost}, entrada ${r.input_chars} chars, saída ${r.output_chars} chars, média ${r.avg_ms}ms`).join('\n');
    }
    weight(adapter, taskClass) {
        const custom = this.setting(adapter.id)?.weights_json;
        if (custom) {
            try {
                const parsed = JSON.parse(String(custom));
                if (typeof parsed[taskClass] === 'number')
                    return parsed[taskClass];
            }
            catch { /* ignora peso inválido */ }
        }
        return BASE_WEIGHTS[taskClass][adapter.family] ?? (adapter.privacyTier === 'local' ? 1 : 3);
    }
    candidates(taskClass) {
        const now = (0, util_1.nowIso)();
        const usable = this.adapters.filter((adapter) => {
            if (!this.isEnabled(adapter))
                return false;
            if (!adapter.configured(this.secrets))
                return false;
            const cooldown = this.globalCooldown(adapter.id);
            if (cooldown && cooldown > now)
                return false;
            if (this.usageLastMinute(adapter.id) >= adapter.rpm)
                return false;
            return true;
        });
        const byWeight = (a, b) => this.weight(b, taskClass) - this.weight(a, taskClass) || a.cost - b.cost || a.id.localeCompare(b.id);
        const external = usable.filter((x) => x.privacyTier !== 'local').sort(byWeight);
        const local = usable.filter((x) => x.privacyTier === 'local').sort(byWeight);
        if (!external.length && !local.length)
            return [];
        if (taskClass === 'offline')
            return local;
        const rotate = (items, keySuffix) => {
            if (!items.length)
                return [];
            const key = `router.rr.${taskClass}.${keySuffix}`;
            const ptr = Number(this.store.getSetting(key) || 0);
            this.store.setSetting(key, String(ptr + 1));
            const k = ptr % items.length;
            return [...items.slice(k), ...items.slice(0, k)];
        };
        // Rotas externas primeiro; locais ficam sempre por último como contingência de indisponibilidade.
        return [...rotate(external, 'externa'), ...rotate(local, 'local')];
    }
    fitInput(request, maxChars) {
        const messages = request.messages.map((m) => ({ ...m }));
        let excess = messages.reduce((n, m) => n + m.content.length, 0) - Math.max(0, maxChars);
        if (excess <= 0)
            return { ...request, messages };
        const middle = messages.slice(1, -1).sort((a, b) => b.content.length - a.content.length);
        const first = messages.length > 1 ? [messages[0]] : [];
        for (const message of [...middle, ...messages.slice(-1), ...first]) {
            if (excess <= 0)
                break;
            const cut = Math.min(excess, message.content.length);
            message.content = message.content.slice(0, message.content.length - cut);
            excess -= cut;
        }
        return { ...request, messages: messages.filter((message) => message.content) };
    }
    prepareRequest(request, adapter) {
        if (!request.expectToolCall || adapter.supportsTools)
            return this.fitInput(request, adapter.maxInputChars);
        const protocol = { role: 'system', content: (0, toolspec_1.fallbackProtocol)(request.tools || []) };
        const base = this.fitInput(request, adapter.maxInputChars - protocol.content.length).messages;
        const last = base.pop();
        const messages = last ? [...base, protocol, last] : [...base, protocol];
        return { ...request, messages, tools: undefined };
    }
    async chat(request, onChunk, limit) {
        const ordered = this.candidates(request.taskClass);
        const candidates = limit ? ordered.filter((route) => route.cost <= limit.cost).slice(0, limit.attempts) : ordered;
        if (!candidates.length) {
            throw new types_1.RouteError('missing_key', 'nenhuma rota configurada/saudável; configure chaves ou fallback local', undefined);
        }
        const attempts = [];
        const errors = [];
        for (const adapter of candidates) {
            attempts.push(adapter.id);
            const started = Date.now();
            try {
                const fitted = this.prepareRequest(request, adapter);
                let response;
                if (onChunk && adapter.stream && !request.expectToolCall) {
                    let text = '';
                    for await (const part of adapter.stream(fitted, this.secrets)) {
                        if (part.kind === 'text' && part.text) {
                            text += part.text;
                            onChunk(part.text);
                        }
                    }
                    response = { kind: 'text', text };
                }
                else {
                    response = await adapter.chat(fitted, this.secrets);
                }
                let normalized = response;
                if (request.expectToolCall && response.kind === 'text' && response.text) {
                    try {
                        normalized = (0, toolspec_1.parseFallbackResponse)(response.text, request.tools);
                    }
                    catch (err) {
                        throw new types_1.RouteError('invalid_output', err instanceof Error ? err.message : String(err), adapter.id);
                    }
                }
                if (normalized.kind === 'text')
                    normalized.text = (0, util_1.truncate)(normalized.text || '', request.maxOutputChars || 5000);
                if (limit?.validate && !limit.validate(normalized)) {
                    throw new types_1.RouteError('invalid_output', 'resposta não atende ao formato pedido', adapter.id);
                }
                const latency = Date.now() - started;
                const outChars = normalized.text?.length ?? JSON.stringify(normalized.toolCall ?? {}).length;
                this.recordUsage(adapter, request, latency, true, outChars);
                this.updateMetric(adapter, request.taskClass, true, latency);
                this.store.audit('route.success', { route: adapter.id, taskClass: request.taskClass, latency });
                return { ...normalized, routeId: adapter.id, attempts };
            }
            catch (err) {
                const message = err instanceof types_1.RouteError ? `${err.kind}: ${err.message}` : err instanceof Error ? err.message : String(err);
                const latency = Date.now() - started;
                this.recordUsage(adapter, request, latency, false, 0, message);
                this.updateMetric(adapter, request.taskClass, false, latency, message);
                this.store.audit('route.failure', { route: adapter.id, taskClass: request.taskClass, error: message });
                errors.push(`${adapter.id}: ${(0, redact_1.redact)(message)}`);
            }
        }
        throw new types_1.RouteError('provider', `todas as rotas falharam: ${errors.join(' | ')}`);
    }
    async probe() {
        const lines = [];
        for (const adapter of this.adapters) {
            if (!this.isEnabled(adapter)) {
                lines.push(`${adapter.id}: desligada`);
                continue;
            }
            if (!adapter.configured(this.secrets)) {
                lines.push(`${adapter.id}: sem configuração/chave`);
                continue;
            }
            const request = { taskClass: 'classificar', messages: [{ role: 'user', content: 'Responda apenas: ok' }] };
            const started = Date.now();
            try {
                const response = await adapter.chat(request, this.secrets);
                const latency = Date.now() - started;
                this.recordUsage(adapter, request, latency, true, response.text?.length ?? 0);
                this.updateMetric(adapter, 'classificar', true, latency);
                lines.push(`${adapter.id}: ok (${latency}ms)`);
            }
            catch (err) {
                const latency = Date.now() - started;
                const message = err instanceof types_1.RouteError ? `${err.kind}: ${err.message}` : err instanceof Error ? err.message : String(err);
                this.recordUsage(adapter, request, latency, false, 0, message);
                this.updateMetric(adapter, 'classificar', false, latency, message);
                lines.push(`${adapter.id}: falha — ${(0, redact_1.redact)(message)}`);
            }
        }
        return lines.join('\n');
    }
}
exports.Router = Router;
const envSecrets = (vaultGet) => ({
    get(name) {
        return process.env[name] || vaultGet?.(name);
    },
});
exports.envSecrets = envSecrets;
