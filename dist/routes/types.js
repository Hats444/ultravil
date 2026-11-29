"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cleanText = exports.looksLikeProviderError = exports.flattenMessages = exports.RouteError = void 0;
class RouteError extends Error {
    kind;
    routeId;
    constructor(kind, message, routeId) {
        super(message);
        this.kind = kind;
        this.routeId = routeId;
        this.name = 'RouteError';
    }
}
exports.RouteError = RouteError;
const flattenMessages = (messages) => messages.map((m) => {
    const role = m.role === 'system' ? 'SISTEMA' : m.role === 'user' ? 'USUARIO' : m.role === 'assistant' ? 'ASSISTENTE' : 'FERRAMENTA';
    return `[${role}]\n${m.content}`;
}).join('\n\n');
exports.flattenMessages = flattenMessages;
const looksLikeProviderError = (text) => /falha ao conectar|request failed with status|todos os m[eé]todos|internal server error|rate.?limit|muitas requisi|^\s*error\b|^\s*\{"?status"?\s*:\s*false|api key|apikey inv|assinatura expirou/i.test(text);
exports.looksLikeProviderError = looksLikeProviderError;
const cleanText = (text) => {
    const out = text.replace(/\r\n/g, '\n').trim();
    if (!out)
        throw new RouteError('invalid_output', 'resposta vazia');
    if (/^\s*<(!doctype|html)/i.test(out))
        throw new RouteError('invalid_output', 'provedor devolveu HTML em vez de texto');
    if ((0, exports.looksLikeProviderError)(out))
        throw new RouteError('provider', 'provedor devolveu texto de erro');
    return out;
};
exports.cleanText = cleanText;
