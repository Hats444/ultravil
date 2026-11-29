"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.doctor = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const node_child_process_1 = require("node:child_process");
const util_1 = require("./util");
const tryCmd = (cmd, args) => {
    try {
        return (0, node_child_process_1.execFileSync)(cmd, args, { encoding: 'utf8', timeout: 3000 }).trim().split('\n')[0];
    }
    catch {
        return 'ausente';
    }
};
const doctor = (cfg, dbBackend) => {
    const checks = [];
    checks.push(`node: ${process.version}`);
    checks.push(`plataforma: ${process.platform}/${process.arch}`);
    checks.push(`sqlite: ${dbBackend}`);
    checks.push(`workspace: ${cfg.workspace} (${node_fs_1.default.existsSync(cfg.workspace) ? 'ok' : 'ausente'})`);
    checks.push(`home: ${cfg.home} (${node_fs_1.default.existsSync(cfg.home) ? 'ok' : 'ausente'})`);
    checks.push(`git: ${tryCmd('git', ['--version'])}`);
    checks.push(`ripgrep: ${tryCmd('rg', ['--version'])}`);
    checks.push(`memória livre aproximada: ${(0, util_1.formatBytes)(node_os_1.default.freemem())}`);
    checks.push(`db gravável: ${node_fs_1.default.existsSync(node_path_1.default.dirname(cfg.dbFile)) ? 'ok' : 'ausente'}`);
    checks.push(`modo: ${cfg.mode}`);
    checks.push('termux: ' + (process.env.PREFIX?.includes('com.termux') ? 'detectado' : 'não detectado'));
    return checks.join('\n');
};
exports.doctor = doctor;
