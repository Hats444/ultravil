import fs from 'node:fs';
import path from 'node:path';
import { ensureDir, truncate } from './util';

export interface SkillInfo {
  name: string;
  scope: 'global' | 'project';
  file: string;
  preview: string;
}

const DEFAULT_SKILLS: Record<string, string> = {
  'criar-comando-bot.md': '# Criar comando de bot\nUse o padrão do hanork: comando pequeno, validação explícita, resposta curta, uma mensagem viva e sem dados sensíveis.\n',
  'padrao-vant-noir.md': '# Padrão vant noir\nVisual sóbrio, gótico/cyber, sem emojis, contraste alto, menus curtos e poucos elementos por tela.\n',
  'auditar-projeto.md': '# Auditar projeto\nLeia README, package/build config, estrutura, testes, segurança, segredos potenciais e dívidas. Entregue achados objetivos com arquivos.\n',
  'publicar-sem-dados-sensiveis.md': '# Publicar repositório sem dados sensíveis\nAntes de publicar, revise histórico/diff, .env, tokens, cookies, dumps, dados pessoais e documentação extra. Prefira um README único.\n',
  'escrever-prompt-devin.md': '# Escrever prompt para Devin\nInclua objetivo, restrições, arquivos relevantes, critérios de aceite, testes esperados e o que não fazer.\n',
  'release-changelog.md': '# Release e changelog\nUse Conventional Commits, agrupe breaking/feat/fix, versione explicitamente e valide build/testes antes da release.\n',
};

export class SkillStore {
  constructor(private home: string, private workspace: string) {}

  private dirs(): Array<{ dir: string; scope: 'global' | 'project' }> {
    return [
      { dir: path.join(this.home, 'skills'), scope: 'global' },
      { dir: path.join(this.workspace, '.ultravil', 'skills'), scope: 'project' },
    ];
  }

  installDefaults(): number {
    const dir = path.join(this.home, 'skills');
    ensureDir(dir);
    let created = 0;
    for (const [name, content] of Object.entries(DEFAULT_SKILLS)) {
      const file = path.join(dir, name);
      if (!fs.existsSync(file)) {
        fs.writeFileSync(file, content, 'utf8');
        created++;
      }
    }
    return created;
  }

  list(): SkillInfo[] {
    const out: SkillInfo[] = [];
    for (const { dir, scope } of this.dirs()) {
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir).filter((x) => /\.(md|txt)$/i.test(x)).sort()) {
        const file = path.join(dir, name);
        try {
          const text = fs.readFileSync(file, 'utf8');
          out.push({ name: name.replace(/\.(md|txt)$/i, ''), scope, file, preview: truncate(text.replace(/\s+/g, ' ').trim(), 100) });
        } catch { /* ignora skill ilegível */ }
      }
    }
    return out;
  }

  read(name: string): string {
    const clean = name.replace(/\.(md|txt)$/i, '');
    if (!/^[\w.-]+$/.test(clean)) throw new Error('nome de skill inválido');
    for (const skill of this.list()) {
      if (skill.name === clean) return fs.readFileSync(skill.file, 'utf8');
    }
    throw new Error(`skill não encontrada: ${clean}`);
  }

  matching(text: string, limit = 2): SkillInfo[] {
    const terms = text.toLowerCase().split(/\W+/).filter((x) => x.length >= 4);
    return this.list().map((skill) => {
      const hay = `${skill.name} ${skill.preview}`.toLowerCase();
      const score = terms.reduce((n, term) => n + (hay.includes(term) ? 1 : 0), 0);
      return { skill, score };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.skill);
  }

  contextFor(text: string): string {
    const matches = this.matching(text, 2);
    if (!matches.length) return '';
    return matches.map((skill) => `[SKILL_USUARIO ${skill.scope}:${skill.name}]\n${truncate(this.read(skill.name), 900)}\n[/SKILL_USUARIO]`).join('\n\n');
  }
}
