"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SkillStore = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const util_1 = require("./util");
const DEFAULT_SKILLS = {
    'criar-comando-bot.md': '# Criar comando de bot\nUse o padrão do hanork: comando pequeno, validação explícita, resposta curta, uma mensagem viva e sem dados sensíveis.\n',
    'padrao-vant-noir.md': '# Padrão vant noir\nVisual sóbrio, gótico/cyber, sem emojis, contraste alto, menus curtos e poucos elementos por tela.\n',
    'auditar-projeto.md': '# Auditar projeto\nLeia README, package/build config, estrutura, testes, segurança, segredos potenciais e dívidas. Entregue achados objetivos com arquivos.\n',
    'publicar-sem-dados-sensiveis.md': '# Publicar repositório sem dados sensíveis\nAntes de publicar, revise histórico/diff, .env, tokens, cookies, dumps, dados pessoais e documentação extra. Prefira um README único.\n',
    'escrever-prompt-devin.md': '# Escrever prompt para Devin\nInclua objetivo, restrições, arquivos relevantes, critérios de aceite, testes esperados e o que não fazer.\n',
    'release-changelog.md': '# Release e changelog\nUse Conventional Commits, agrupe breaking/feat/fix, versione explicitamente e valide build/testes antes da release.\n',
};
class SkillStore {
    home;
    workspace;
    constructor(home, workspace) {
        this.home = home;
        this.workspace = workspace;
    }
    dirs() {
        return [
            { dir: node_path_1.default.join(this.home, 'skills'), scope: 'global' },
            { dir: node_path_1.default.join(this.workspace, '.ultravil', 'skills'), scope: 'project' },
        ];
    }
    installDefaults() {
        const dir = node_path_1.default.join(this.home, 'skills');
        (0, util_1.ensureDir)(dir);
        let created = 0;
        for (const [name, content] of Object.entries(DEFAULT_SKILLS)) {
            const file = node_path_1.default.join(dir, name);
            if (!node_fs_1.default.existsSync(file)) {
                node_fs_1.default.writeFileSync(file, content, 'utf8');
                created++;
            }
        }
        return created;
    }
    list() {
        const out = [];
        for (const { dir, scope } of this.dirs()) {
            if (!node_fs_1.default.existsSync(dir))
                continue;
            for (const name of node_fs_1.default.readdirSync(dir).filter((x) => /\.(md|txt)$/i.test(x)).sort()) {
                const file = node_path_1.default.join(dir, name);
                try {
                    const text = node_fs_1.default.readFileSync(file, 'utf8');
                    out.push({ name: name.replace(/\.(md|txt)$/i, ''), scope, file, preview: (0, util_1.truncate)(text.replace(/\s+/g, ' ').trim(), 100) });
                }
                catch { /* ignora skill ilegível */ }
            }
        }
        return out;
    }
    read(name) {
        const clean = name.replace(/\.(md|txt)$/i, '');
        if (!/^[\w.-]+$/.test(clean))
            throw new Error('nome de skill inválido');
        for (const skill of this.list()) {
            if (skill.name === clean)
                return node_fs_1.default.readFileSync(skill.file, 'utf8');
        }
        throw new Error(`skill não encontrada: ${clean}`);
    }
    matching(text, limit = 2) {
        const terms = text.toLowerCase().split(/\W+/).filter((x) => x.length >= 4);
        return this.list().map((skill) => {
            const hay = `${skill.name} ${skill.preview}`.toLowerCase();
            const score = terms.reduce((n, term) => n + (hay.includes(term) ? 1 : 0), 0);
            return { skill, score };
        }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.skill);
    }
    contextFor(text) {
        const matches = this.matching(text, 2);
        if (!matches.length)
            return '';
        return matches.map((skill) => `[SKILL_USUARIO ${skill.scope}:${skill.name}]\n${(0, util_1.truncate)(this.read(skill.name), 900)}\n[/SKILL_USUARIO]`).join('\n\n');
    }
}
exports.SkillStore = SkillStore;
