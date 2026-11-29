"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.redactObject = exports.redact = void 0;
const RULES = [
    [/\bghp_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
    [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
    [/\bgho_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
    [/\bghu_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
    [/\bghs_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
    [/\bghr_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
    [/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_API_KEY]'],
    [/\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g, '[REDACTED_SLACK_TOKEN]'],
    [/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_GOOGLE_KEY]'],
    [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
    [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
    [/\b(?:api[_-]?key|apikey|apitoken|token|secret|senha|password|passwd|authorization)\s*[:=]\s*["']?[^\s"']{4,}["']?/gi, (_m) => redactAssignment(_m)],
    [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, 'Bearer [REDACTED]'],
    [/([?&](?:apikey|api_key|apitoken|token|key|access_token)=)[^&\s]+/gi, '$1[REDACTED]'],
];
function redactAssignment(match) {
    const m = match.match(/^([^:=]+[:=]\s*)(["']?)(.*?)(["']?)$/);
    if (!m)
        return '[REDACTED_SECRET]';
    return `${m[1]}${m[2]}[REDACTED]${m[4]}`;
}
const redact = (input) => {
    let out = typeof input === 'string' ? input : JSON.stringify(input);
    if (out === undefined)
        return '';
    for (const [re, replacement] of RULES) {
        if (typeof replacement === 'string')
            out = out.replace(re, replacement);
        else
            out = out.replace(re, replacement);
    }
    return out;
};
exports.redact = redact;
const redactObject = (value) => {
    if (typeof value === 'string')
        return (0, exports.redact)(value);
    if (Array.isArray(value))
        return value.map((x) => (0, exports.redactObject)(x));
    if (value && typeof value === 'object') {
        const out = {};
        for (const [k, v] of Object.entries(value)) {
            if (/token|secret|senha|password|passwd|apikey|api_key|authorization/i.test(k))
                out[k] = '[REDACTED]';
            else
                out[k] = (0, exports.redactObject)(v);
        }
        return out;
    }
    return value;
};
exports.redactObject = redactObject;
