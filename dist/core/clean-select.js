"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.scanWithCleanSelect = exports.requestedCleanSelect = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_child_process_1 = require("node:child_process");
const redact_1 = require("./redact");
const util_1 = require("./util");
const directory = process.env.ULTRAVIL_CLEAN_SELECT_DIR;
const requestedCleanSelect = (input) => /^(?:use|rode|execute) (?:o )?clean[ -]select[.!]?$/i.test(input.trim());
exports.requestedCleanSelect = requestedCleanSelect;
const scanWithCleanSelect = (home, maxChars) => {
    if (!directory || !node_path_1.default.isAbsolute(directory)) {
        throw new Error('Clean Select não configurado: exporte ULTRAVIL_CLEAN_SELECT_DIR com o caminho absoluto do clone Hats444/clean-select');
    }
    const [major, minor] = process.versions.node.split('.').map(Number);
    if (major < 22 || (major === 22 && minor < 18))
        throw new Error('Clean Select requer Node.js >= 22.18; o restante do Ultravil aceita Node.js >= 20');
    const entry = node_path_1.default.join(directory, 'src', 'main.ts');
    if (!node_fs_1.default.existsSync(entry))
        throw new Error('Clean Select não encontrado: verifique ULTRAVIL_CLEAN_SELECT_DIR/src/main.ts');
    const scanHome = node_fs_1.default.mkdtempSync(node_path_1.default.join(home, 'clean-select-'));
    try {
        const env = Object.fromEntries(['PATH', 'HOME', 'PREFIX', 'TMPDIR', 'LANG'].map((key) => [key, process.env[key]]));
        const result = (0, node_child_process_1.spawnSync)(process.execPath, [entry, '--scan'], {
            cwd: directory,
            env: { ...env, CLEAN_SELECT_HOME: scanHome },
            encoding: 'utf8',
            timeout: 120000,
            maxBuffer: 512 * 1024,
        });
        const errorCode = result.error?.code;
        if (errorCode === 'ETIMEDOUT')
            throw new Error('Clean Select excedeu 120 segundos de varredura');
        const output = (0, util_1.truncate)((0, redact_1.redact)(`${result.stdout || ''}${result.stderr || ''}`).trim(), maxChars);
        if (result.error || result.status !== 0)
            throw new Error(`Clean Select falhou: ${errorCode || result.status || result.signal}${output ? `\n${output}` : ''}`);
        return `Clean Select: somente relatório (--scan).\n${output}`.trimEnd();
    }
    finally {
        node_fs_1.default.rmSync(scanHome, { recursive: true, force: true });
    }
};
exports.scanWithCleanSelect = scanWithCleanSelect;
