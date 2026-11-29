"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.randomToken = exports.visibleWidth = exports.stripAnsi = exports.formatBytes = exports.parseKeyValueFile = exports.writeJsonAtomic = exports.readJson = exports.oneLine = exports.truncate = exports.isInside = exports.resolvePath = exports.expandHome = exports.sha256 = exports.ensureDir = exports.newId = exports.nowIso = void 0;
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const nowIso = () => new Date().toISOString();
exports.nowIso = nowIso;
const newId = (prefix) => `${prefix}_${Date.now().toString(36)}_${node_crypto_1.default.randomBytes(4).toString('hex')}`;
exports.newId = newId;
const ensureDir = (dir) => {
    node_fs_1.default.mkdirSync(dir, { recursive: true });
};
exports.ensureDir = ensureDir;
const sha256 = (data) => node_crypto_1.default.createHash('sha256').update(data).digest('hex');
exports.sha256 = sha256;
const expandHome = (input) => {
    if (input === '~')
        return node_os_1.default.homedir();
    if (input.startsWith('~/'))
        return node_path_1.default.join(node_os_1.default.homedir(), input.slice(2));
    return input;
};
exports.expandHome = expandHome;
const resolvePath = (base, input) => node_path_1.default.resolve(base, (0, exports.expandHome)(input));
exports.resolvePath = resolvePath;
const isInside = (base, target) => {
    const rel = node_path_1.default.relative(node_path_1.default.resolve(base), node_path_1.default.resolve(target));
    return rel === '' || (!rel.startsWith('..') && !node_path_1.default.isAbsolute(rel));
};
exports.isInside = isInside;
const truncate = (text, max = 4000) => {
    if (text.length <= max)
        return text;
    return `${text.slice(0, max)}\n… [truncado: ${text.length - max} caracteres omitidos]`;
};
exports.truncate = truncate;
const oneLine = (text, max = 160) => (0, exports.truncate)(text.replace(/\s+/g, ' ').trim(), max).replace(/\n/g, ' ');
exports.oneLine = oneLine;
const readJson = (file, fallback) => {
    try {
        return JSON.parse(node_fs_1.default.readFileSync(file, 'utf8'));
    }
    catch {
        return fallback;
    }
};
exports.readJson = readJson;
const writeJsonAtomic = (file, value) => {
    (0, exports.ensureDir)(node_path_1.default.dirname(file));
    const tmp = `${file}.tmp-${process.pid}`;
    node_fs_1.default.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    node_fs_1.default.renameSync(tmp, file);
};
exports.writeJsonAtomic = writeJsonAtomic;
const parseKeyValueFile = (file) => {
    const out = {};
    if (!node_fs_1.default.existsSync(file))
        return out;
    for (const raw of node_fs_1.default.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#'))
            continue;
        const i = line.indexOf('=');
        if (i <= 0)
            continue;
        const k = line.slice(0, i).trim();
        let v = line.slice(i + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
            v = v.slice(1, -1);
        out[k] = v;
    }
    return out;
};
exports.parseKeyValueFile = parseKeyValueFile;
const formatBytes = (n) => {
    if (n < 1024)
        return `${n} B`;
    if (n < 1024 * 1024)
        return `${(n / 1024).toFixed(1)} KiB`;
    return `${(n / 1024 / 1024).toFixed(1)} MiB`;
};
exports.formatBytes = formatBytes;
const stripAnsi = (s) => s.replace(/\u001b\[[0-9;]*m/g, '');
exports.stripAnsi = stripAnsi;
const visibleWidth = (s) => (0, exports.stripAnsi)(s).length;
exports.visibleWidth = visibleWidth;
const randomToken = () => node_crypto_1.default.randomBytes(12).toString('base64url');
exports.randomToken = randomToken;
