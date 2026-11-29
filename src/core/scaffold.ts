import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureDir } from './util';

export interface ScaffoldTemplate {
  name: string;
  description: string;
  files: Record<string, string>;
}

const BUILTINS: ScaffoldTemplate[] = [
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

export const listScaffolds = (): string => BUILTINS.map((x) => `${x.name} — ${x.description}`).join('\n');

export const createScaffold = (workspace: string, name: string, target: string): string[] => {
  const tpl = BUILTINS.find((x) => x.name === name);
  if (!tpl) throw new Error(`template não encontrado: ${name}\n${listScaffolds()}`);
  if (!/^[\w.-]+$/.test(target)) throw new Error('nome da pasta de destino inválido');
  const root = path.join(workspace, target);
  if (fs.existsSync(root) && fs.readdirSync(root).length) throw new Error(`destino não está vazio: ${target}`);
  const written: string[] = [];
  for (const [rel, content] of Object.entries(tpl.files)) {
    if (rel.includes('..') || path.isAbsolute(rel)) throw new Error(`arquivo inválido no template: ${rel}`);
    const file = path.join(root, rel);
    ensureDir(path.dirname(file));
    fs.writeFileSync(file, content.replace(/\n/g, os.EOL), 'utf8');
    written.push(rel);
  }
  return written;
};
