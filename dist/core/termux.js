"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.batterySummary = exports.toast = exports.speechToText = exports.speak = exports.memoryInfo = exports.batteryStatus = exports.share = exports.notify = exports.clipboardGet = exports.clipboardSet = exports.termuxAvailable = void 0;
const node_child_process_1 = require("node:child_process");
const util_1 = require("./util");
const redact_1 = require("./redact");
const has = (cmd) => {
    const r = (0, node_child_process_1.spawnSync)(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8', timeout: 3000 });
    return !r.error && r.status === 0;
};
const run = (cmd, args, input) => {
    if (!has(cmd))
        throw new Error(`${cmd} indisponível; instale Termux:API no Android`);
    const r = (0, node_child_process_1.spawnSync)(cmd, args, { input, encoding: 'utf8', timeout: 10000, maxBuffer: 256 * 1024 });
    if (r.error)
        throw r.error;
    if (r.status !== 0)
        throw new Error((0, util_1.truncate)((0, redact_1.redact)(`${r.stdout || ''}${r.stderr || ''}`), 500));
    return (0, util_1.truncate)((0, redact_1.redact)(r.stdout || 'ok'), 1000);
};
const termuxAvailable = () => has('termux-notification') || has('termux-clipboard-set');
exports.termuxAvailable = termuxAvailable;
const clipboardSet = (text) => { run('termux-clipboard-set', [], text); return 'copiado para a área de transferência'; };
exports.clipboardSet = clipboardSet;
const clipboardGet = () => run('termux-clipboard-get', []);
exports.clipboardGet = clipboardGet;
const notify = (title, content) => { run('termux-notification', ['--title', title, '--content', content]); return 'notificação enviada'; };
exports.notify = notify;
const share = (text, title = 'Ultravil') => { run('termux-share', ['--title', title], text); return 'compartilhamento aberto'; };
exports.share = share;
const batteryStatus = () => run('termux-battery-status', []);
exports.batteryStatus = batteryStatus;
const memoryInfo = () => {
    if (process.platform !== 'linux')
        return `memória do processo: ${Math.round(process.memoryUsage().rss / 1024 / 1024)} MiB`;
    try {
        const r = (0, node_child_process_1.spawnSync)('sh', ['-c', 'grep -E "MemTotal|MemAvailable" /proc/meminfo'], { encoding: 'utf8', timeout: 3000 });
        return (0, util_1.truncate)((0, redact_1.redact)(r.stdout || 'memória indisponível'), 400);
    }
    catch {
        return 'memória indisponível';
    }
};
exports.memoryInfo = memoryInfo;
const speak = (text) => { run('termux-tts-speak', [], text); return 'voz reproduzida'; };
exports.speak = speak;
const speechToText = () => run('termux-speech-to-text', []);
exports.speechToText = speechToText;
const toast = (text) => { run('termux-toast', [text]); return 'toast enviado'; };
exports.toast = toast;
const batterySummary = () => {
    try {
        const raw = (0, exports.batteryStatus)();
        const data = JSON.parse(raw);
        const percentage = typeof data.percentage === 'number' ? data.percentage : undefined;
        const plugged = typeof data.plugged === 'string' ? data.plugged !== 'UNPLUGGED' : Boolean(data.plugged);
        return { percentage, plugged, low: percentage !== undefined && percentage <= 15 && !plugged, raw };
    }
    catch (err) {
        return { low: false, raw: err instanceof Error ? err.message : String(err) };
    }
};
exports.batterySummary = batterySummary;
