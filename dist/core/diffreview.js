"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.reverseHunks = exports.formatHunks = exports.parseGitDiff = exports.colorDiff = void 0;
const node_child_process_1 = require("node:child_process");
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_util_1 = require("node:util");
const redact_1 = require("./redact");
const util_1 = require("./util");
const colorDiff = (diff) => (0, node_util_1.stripVTControlCharacters)(diff).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').split('\n').map((line) => {
    const color = /^(?:diff --git |index |--- |\+\+\+ |@@)/.test(line) ? 36 : line.startsWith('+') ? 32 : line.startsWith('-') ? 31 : 0;
    return color ? `\x1b[${color}m${line}\x1b[0m` : line;
}).join('\n');
exports.colorDiff = colorDiff;
const parseGitDiff = (diff) => {
    const out = [];
    const lines = diff.split(/\r?\n/);
    let file = '';
    let header = [];
    let hunk = [];
    let hunkHeader = '';
    let index = 0;
    const flush = () => {
        if (!file || !hunkHeader || !hunk.length)
            return;
        index++;
        const patch = [...header, hunkHeader, ...hunk].join('\n') + '\n';
        out.push({ id: String(index), file, header: hunkHeader, patch, preview: (0, util_1.truncate)(hunk.filter((x) => x.startsWith('+') || x.startsWith('-')).join('\n'), 220) });
        hunk = [];
        hunkHeader = '';
    };
    for (const line of lines) {
        if (line.startsWith('diff --git ')) {
            flush();
            header = [line];
            file = '';
            continue;
        }
        if (!header.length)
            continue;
        if (line.startsWith('+++ b/')) {
            file = line.slice(6);
            header.push(line);
            continue;
        }
        if (!file) {
            header.push(line);
            continue;
        }
        if (line.startsWith('--- ')) {
            header.push(line);
            continue;
        }
        if (line.startsWith('@@')) {
            flush();
            hunkHeader = line;
            continue;
        }
        if (hunkHeader)
            hunk.push(line);
    }
    flush();
    return out;
};
exports.parseGitDiff = parseGitDiff;
const formatHunks = (hunks) => hunks.length
    ? hunks.map((h) => `${h.id}. ${h.file} ${h.header}\n${h.preview || '(sem linhas +/-/visíveis)'}`).join('\n\n')
    : 'nenhum hunk de diff encontrado';
exports.formatHunks = formatHunks;
const reverseHunks = (workspace, hunks, ids) => {
    const wanted = new Set(ids.map(String));
    const selected = hunks.filter((h) => wanted.has(h.id));
    if (!selected.length)
        throw new Error('nenhum hunk válido informado');
    const files = [...new Set(selected.map((h) => h.file))];
    const patch = selected.map((h) => h.patch).join('\n');
    const patchFile = node_path_1.default.join(workspace, `.ultravil-hunks-${process.pid}.patch`);
    node_fs_1.default.writeFileSync(patchFile, patch, 'utf8');
    try {
        const r = (0, node_child_process_1.spawnSync)('git', ['apply', '-R', patchFile], { cwd: workspace, encoding: 'utf8', timeout: 15000, maxBuffer: 256 * 1024 });
        const output = (0, util_1.truncate)((0, redact_1.redact)(`${r.stdout || ''}${r.stderr || ''}`.trim() || 'ok'), 1200);
        if (r.error || r.status !== 0)
            throw new Error(`falha ao rejeitar hunks: ${output}`);
        return { files, output };
    }
    finally {
        try {
            node_fs_1.default.unlinkSync(patchFile);
        }
        catch { /* melhor esforço */ }
    }
};
exports.reverseHunks = reverseHunks;
