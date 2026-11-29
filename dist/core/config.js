"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.configExists = exports.describeConfig = exports.loadConfig = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const util_1 = require("./util");
const validMode = (v) => (v === 'plan' || v === 'ask' || v === 'auto' ? v : 'ask');
const bool = (v, fallback = false) => (v == null ? fallback : /^(1|true|sim|yes|on)$/i.test(v));
const num = (v, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : fallback;
};
const loadConfig = (cwd = process.cwd(), env = process.env) => {
    const workspace = node_path_1.default.resolve((0, util_1.expandHome)(env.ULTRAVIL_WORKSPACE || cwd));
    const envFile = node_path_1.default.join(workspace, '.env');
    const envValues = (0, util_1.parseKeyValueFile)(envFile);
    const pick = (key) => env[key] ?? envValues[key];
    const home = node_path_1.default.resolve((0, util_1.expandHome)(pick('ULTRAVIL_HOME') || node_path_1.default.join(node_os_1.default.homedir(), '.ultravil')));
    const localConf = (0, util_1.parseKeyValueFile)(node_path_1.default.join(workspace, '.ultravil.conf'));
    const globalConf = (0, util_1.parseKeyValueFile)(node_path_1.default.join(home, 'ultravil.conf'));
    const conf = { ...globalConf, ...localConf };
    const get = (key) => env[key] ?? conf[key] ?? envValues[key];
    const cfg = {
        workspace,
        home,
        dbFile: node_path_1.default.join(home, 'ultravil.db'),
        backupDir: node_path_1.default.join(home, 'backups'),
        configFile: node_path_1.default.join(home, 'ultravil.conf'),
        mode: validMode(get('ULTRAVIL_MODE')),
        allowOutsideWorkspace: bool(get('ULTRAVIL_ALLOW_OUTSIDE'), false),
        maxOutputChars: num(get('ULTRAVIL_MAX_OUTPUT_CHARS'), 5000),
        maxReadChars: num(get('ULTRAVIL_MAX_READ_CHARS'), 12000),
        shellTimeoutMs: num(get('ULTRAVIL_SHELL_TIMEOUT_MS'), 20000),
        color: !env.NO_COLOR && env.ULTRAVIL_NO_COLOR !== '1',
    };
    (0, util_1.ensureDir)(cfg.home);
    (0, util_1.ensureDir)(cfg.backupDir);
    return cfg;
};
exports.loadConfig = loadConfig;
const describeConfig = (cfg) => [
    `workspace: ${cfg.workspace}`,
    `home: ${cfg.home}`,
    `db: ${cfg.dbFile}`,
    `modo: ${cfg.mode}`,
    `fora_do_workspace: ${cfg.allowOutsideWorkspace ? 'permitido' : 'bloqueado'}`,
].join('\n');
exports.describeConfig = describeConfig;
const configExists = (cfg) => node_fs_1.default.existsSync(cfg.configFile);
exports.configExists = configExists;
