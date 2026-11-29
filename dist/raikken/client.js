"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.raikkenUtilityRoutes = exports.formatRaikkenResult = exports.RaikkenApi = exports.RaikkenMedia = void 0;
const redact_1 = require("../core/redact");
const util_1 = require("../core/util");
const IMAGE_ENDPOINTS = {
    upscale: '/api/ai/image/upscale',
    removebg: '/api/ai/image/removebg',
    enhance: '/api/ai/image/enhance',
    colorize: '/api/ai/image/colorize',
    unwatermark: '/api/ai/image/unwatermark',
};
class RaikkenMedia {
    bytes;
    extension;
    constructor(bytes, extension) {
        this.bytes = bytes;
        this.extension = extension;
    }
}
exports.RaikkenMedia = RaikkenMedia;
const mediaExtensions = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
    'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg',
};
const simiPath = (id) => {
    if (!/^[a-z0-9][a-z0-9_-]{0,127}$/i.test(id))
        throw new Error('ID de Simi inválido');
    return `/api/simi/${id}`;
};
class RaikkenApi {
    secrets;
    base;
    constructor(secrets, base = 'https://api.raikken.com.br') {
        this.secrets = secrets;
        this.base = base;
    }
    key() {
        return this.secrets('RAIKKEN_API_KEY');
    }
    configured() {
        return Boolean(this.key());
    }
    async call(path, params = {}, method = 'GET') {
        const apikey = this.key();
        if (!apikey)
            throw new Error('configure RAIKKEN_API_KEY no .env ou cofre');
        const url = new URL(`${this.base.replace(/\/+$/, '')}${path}`);
        url.searchParams.set('apikey', apikey);
        const init = { method, redirect: 'error', signal: AbortSignal.timeout(45000),
            headers: { accept: 'application/json, image/*, audio/*', 'user-agent': 'Ultravil/0.1' } };
        if (method === 'GET' || method === 'DELETE') {
            for (const [k, v] of Object.entries(params))
                if (v !== undefined && v !== null && v !== '')
                    url.searchParams.set(k, String(v));
        }
        else {
            init.headers = { ...init.headers, 'content-type': 'application/json' };
            init.body = JSON.stringify(params);
        }
        let res;
        try {
            res = await fetch(url, init);
        }
        catch {
            throw new Error('falha de rede ou timeout ao consultar a Raikken');
        }
        const extension = mediaExtensions[(res.headers.get('content-type') || '').split(';')[0].toLowerCase()];
        if (res.ok && extension && res.body) {
            const reader = res.body.getReader();
            const chunks = [];
            let size = 0;
            try {
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done)
                        break;
                    size += value.byteLength;
                    if (size > 8 * 1024 * 1024) {
                        await reader.cancel();
                        throw new Error('mídia Raikken excede 8 MiB');
                    }
                    chunks.push(value);
                }
            }
            finally {
                reader.releaseLock();
            }
            return new RaikkenMedia(Buffer.concat(chunks, size), extension);
        }
        const text = await res.text();
        let data = text;
        try {
            data = text ? JSON.parse(text) : {};
        }
        catch { /* texto simples */ }
        if (!res.ok || data?.status === false || data?.success === false) {
            const msg = typeof data?.message === 'string' ? data.message : typeof data?.error === 'string' ? data.error : text || res.statusText;
            throw new Error(`Raikken HTTP ${res.status}: ${(0, util_1.truncate)((0, redact_1.redact)(msg.replaceAll(apikey, '[REDACTED_RAIKKEN_API_KEY]')), 350)}`);
        }
        return JSON.parse(JSON.stringify(data).replaceAll(JSON.stringify(apikey).slice(1, -1), '[REDACTED_RAIKKEN_API_KEY]'));
    }
    grammarly(text) {
        return this.call('/api/ai/grammarly', { text });
    }
    tts(text, voice) {
        return this.call('/api/ai/tts', { text, voice });
    }
    image(op, image, opts = {}) {
        let endpoint = IMAGE_ENDPOINTS[op];
        if (!endpoint)
            throw new Error(`operação de imagem desconhecida: ${op}; use ${Object.keys(IMAGE_ENDPOINTS).join('|')}`);
        let provider = opts.provider;
        if (op === 'upscale' && provider === 'iloveimg') {
            endpoint = `${endpoint}/iloveimg`;
            provider = undefined;
        }
        return this.call(endpoint, { image, provider, scale: opts.scale });
    }
    simiList() { return this.call('/api/simi/list'); }
    simiStats() { return this.call('/api/simi/stats'); }
    simiGet(id) { return this.call(simiPath(id)); }
    simiCreate(name, systemPrompt) {
        return this.call('/api/simi/create', { name, systemPrompt }, 'POST');
    }
    simiPatch(id, systemPrompt) {
        return this.call(simiPath(id), { systemPrompt }, 'PATCH');
    }
    simiDelete(id) { return this.call(simiPath(id), {}, 'DELETE'); }
    simiChat(id, message) {
        simiPath(id);
        return this.call('/api/simi/chat', { simiId: id, message, useCache: false, learn: false, useContext: false });
    }
    simiGreeting(id) { return this.call(`${simiPath(id)}/greeting`); }
    simiTeach(id, question, answer) {
        simiPath(id);
        return this.call('/api/simi/teach', { simiId: id, question, answer });
    }
    simiForget(id, question) {
        simiPath(id);
        return this.call('/api/simi/forget', { simiId: id, question });
    }
    simiState(id, section, clear = false) {
        return this.call(`${simiPath(id)}/${section}`, {}, clear ? 'DELETE' : 'GET');
    }
}
exports.RaikkenApi = RaikkenApi;
const pick = (data) => {
    if (typeof data === 'string')
        return data;
    const candidates = [data?.resultado, data?.result, data?.response, data?.resposta, data?.data, data];
    for (const item of candidates) {
        if (typeof item === 'string' && item)
            return item;
        if (item && typeof item === 'object') {
            if (typeof item.score === 'number')
                return item;
            for (const key of ['resposta', 'response', 'resultado', 'result', 'audio_url', 'image_url', 'url', 'audio', 'image', 'answer', 'text', 'message']) {
                if (Array.isArray(item[key]) && item[key].every((v) => typeof v === 'string'))
                    return item[key].join('\n');
                if (typeof item[key] === 'string' && item[key])
                    return item[key];
            }
        }
    }
    return data?.resultado ?? data;
};
const formatRaikkenResult = (data) => {
    const value = pick(data);
    if (typeof value === 'string')
        return (0, util_1.truncate)((0, redact_1.redact)(value), 3500);
    return (0, util_1.truncate)((0, redact_1.redact)(JSON.stringify(value, null, 2)), 3500);
};
exports.formatRaikkenResult = formatRaikkenResult;
const raikkenUtilityRoutes = () => [
    'IA utilitária Raikken:',
    '  /raikken grammarly <texto>              detecta se texto parece gerado por IA',
    '  /raikken tts [voz=nome] <texto>         converte texto em áudio',
    '  /raikken imagem upscale <url> [provider] [scale]',
    '  /raikken imagem removebg <url>',
    '  /raikken imagem enhance <url>',
    '  /raikken imagem colorize <url>',
    '  /raikken imagem unwatermark <url>',
    'Simi:',
    '  /raikken simi-list',
    '  /raikken simi-stats',
    '  /raikken simi-get <id>',
    '  /raikken simi-create <nome> <prompt-do-sistema>',
    '  /raikken simi-patch <id> <prompt-do-sistema>',
    '  /raikken simi-chat <id> <texto>',
    '  /raikken simi-greeting <id>',
    '  /raikken simi-teach <id> "<pergunta>" "<resposta>"',
    '  /raikken simi-forget <id> <pergunta>',
    '  /raikken simi-cache|simi-context <id>',
    '  /raikken simi-clear-cache|simi-clear-context|simi-delete <id>',
].join('\n');
exports.raikkenUtilityRoutes = raikkenUtilityRoutes;
