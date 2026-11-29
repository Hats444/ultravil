"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createScaffold = exports.listScaffolds = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const util_1 = require("./util");
const BUILTINS = [
    {
        name: 'node-cli',
        description: 'CLI Node.js mínimo em TypeScript',
        files: {
            'package.json': '{"type":"commonjs","scripts":{"build":"tsc -p tsconfig.json","test":"node --test tests/*.test.js"},"devDependencies":{"typescript":"^5.6.0","@types/node":"^20.0.0"}}\n',
            'tsconfig.json': '{"compilerOptions":{"target":"ES2022","module":"commonjs","outDir":"dist","strict":true,"esModuleInterop":true,"skipLibCheck":true},"include":["src"]}\n',
            'src/index.ts': 'export const main = (): void => { console.log("novo cli"); };\nif (require.main === module) main();\n',
            'tests/basic.test.js': 'const test = require("node:test");\nconst assert = require("node:assert/strict");\ntest("base", () => assert.ok(true));\n',
            'README.md': '# Novo CLI\n\nProjeto criado pelo Ultravil.\n',
        },
    },
    {
        name: 'bot-hanork',
        description: 'esqueleto de comando de bot no padrão hanork',
        files: {
            'README.md': '# Comando de bot\n\nUma mensagem viva por conversa; resposta curta; sem dados sensíveis.\n',
            'comando.js': 'module.exports = async function comando(ctx) {\n  if (!ctx || !ctx.texto) throw new Error("entrada inválida");\n  return { texto: "resposta curta", fixa: false };\n};\n',
        },
    },
    {
        name: 'vant-noir',
        description: 'página/terminal visual sóbrio gótico-cyber sem emojis',
        files: {
            'README.md': '# Vant noir\n\nVisual sóbrio, gótico/cyber, contraste alto, sem emojis.\n',
            'style.css': ':root{color-scheme:dark;background:#07070a;color:#d8d8df}body{margin:0;background:#07070a;color:#d8d8df;font-family:ui-monospace,monospace}main{max-width:44rem;margin:auto;padding:2rem;border:1px solid #34343f}\n',
        },
    },
];
const listScaffolds = () => BUILTINS.map((x) => `${x.name} — ${x.description}`).join('\n');
exports.listScaffolds = listScaffolds;
const createScaffold = (workspace, name, target) => {
    const tpl = BUILTINS.find((x) => x.name === name);
    if (!tpl)
        throw new Error(`template não encontrado: ${name}\n${(0, exports.listScaffolds)()}`);
    if (!/^[\w.-]+$/.test(target))
        throw new Error('nome da pasta de destino inválido');
    const root = node_path_1.default.join(workspace, target);
    if (node_fs_1.default.existsSync(root) && node_fs_1.default.readdirSync(root).length)
        throw new Error(`destino não está vazio: ${target}`);
    const written = [];
    for (const [rel, content] of Object.entries(tpl.files)) {
        if (rel.includes('..') || node_path_1.default.isAbsolute(rel))
            throw new Error(`arquivo inválido no template: ${rel}`);
        const file = node_path_1.default.join(root, rel);
        (0, util_1.ensureDir)(node_path_1.default.dirname(file));
        node_fs_1.default.writeFileSync(file, content.replace(/\n/g, node_os_1.default.EOL), 'utf8');
        written.push(rel);
    }
    return written;
};
exports.createScaffold = createScaffold;
