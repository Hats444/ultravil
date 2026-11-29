import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { redact } from './redact';
import { truncate } from './util';

export interface ProjectCommand {
  kind: 'lint' | 'test' | 'build';
  command: string[];
  label: string;
}

export interface ProjectInfo {
  type: string;
  commands: ProjectCommand[];
}

const npmExe = (): string => process.platform === 'win32' ? 'npm.cmd' : 'npm';

const readPackage = (workspace: string): any => {
  try { return JSON.parse(fs.readFileSync(path.join(workspace, 'package.json'), 'utf8')); } catch { return undefined; }
};

export const detectProject = (workspace: string): ProjectInfo => {
  const commands: ProjectCommand[] = [];
  const pkg = readPackage(workspace);
  if (pkg?.scripts) {
    for (const kind of ['lint', 'test', 'build'] as const) {
      if (pkg.scripts[kind]) commands.push({ kind, command: process.platform === 'win32' ? ['cmd.exe', '/d', '/s', '/c', `npm run ${kind}`] : [npmExe(), 'run', kind], label: `npm run ${kind}` });
    }
    return { type: 'node', commands };
  }
  if (fs.existsSync(path.join(workspace, 'pyproject.toml')) || fs.existsSync(path.join(workspace, 'requirements.txt'))) {
    if (fs.existsSync(path.join(workspace, 'pytest.ini')) || fs.existsSync(path.join(workspace, 'tests'))) commands.push({ kind: 'test', command: ['python', '-m', 'pytest', '-q'], label: 'pytest' });
    return { type: 'python', commands };
  }
  if (fs.existsSync(path.join(workspace, 'Cargo.toml'))) {
    commands.push({ kind: 'lint', command: ['cargo', 'clippy', '--', '-D', 'warnings'], label: 'cargo clippy' });
    commands.push({ kind: 'test', command: ['cargo', 'test'], label: 'cargo test' });
    commands.push({ kind: 'build', command: ['cargo', 'check'], label: 'cargo check' });
    return { type: 'rust', commands };
  }
  if (fs.existsSync(path.join(workspace, 'go.mod'))) {
    commands.push({ kind: 'test', command: ['go', 'test', './...'], label: 'go test' });
    commands.push({ kind: 'build', command: ['go', 'build', './...'], label: 'go build' });
    return { type: 'go', commands };
  }
  if (fs.existsSync(path.join(workspace, 'Makefile'))) {
    commands.push({ kind: 'test', command: ['make', 'test'], label: 'make test' });
    return { type: 'make', commands };
  }
  return { type: 'desconhecido', commands };
};

export interface ValidationResult {
  ok: boolean;
  ran: string[];
  output: string;
}

export const runCommands = (workspace: string, commands: ProjectCommand[], timeoutMs = 30000, maxChars = 3500, env = process.env): ValidationResult => {
  const ran: string[] = [];
  const outputs: string[] = [];
  let ok = true;
  for (const item of commands) {
    ran.push(item.label);
    const started = Date.now();
    const r = spawnSync(item.command[0], item.command.slice(1), {
      cwd: workspace,
      encoding: 'utf8',
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
      maxBuffer: 512 * 1024,
      env: { ...env, NO_COLOR: '1', CI: '1' },
    });
    const text = `${r.stdout || ''}${r.stderr || ''}`.trim();
    const status = r.error ? `erro ${r.error.message}` : `exit ${r.status ?? 'sinal'}`;
    outputs.push(`$ ${item.label} — ${status} (${Date.now() - started}ms)\n${truncate(redact(text || '(sem saída)'), 1200)}`);
    if (r.error || r.status !== 0) {
      ok = false;
      break;
    }
  }
  return { ok, ran, output: truncate(outputs.join('\n\n') || 'nenhum comando disponível', maxChars) };
};

export const validateProject = (workspace: string, kinds: Array<'lint' | 'test' | 'build'> = ['lint', 'test', 'build'], env = process.env, timeoutMs?: number): ValidationResult => {
  const info = detectProject(workspace);
  const selected = kinds.map((kind) => info.commands.find((cmd) => cmd.kind === kind)).filter(Boolean) as ProjectCommand[];
  if (!selected.length) return { ok: true, ran: [], output: `projeto ${info.type}: nenhum comando de validação detectado` };
  return runCommands(workspace, selected, timeoutMs, undefined, env);
};

export const HIGH_RISK_SECRET = /(ghp_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

export const publicationGate = (workspace: string, branch: string, env: NodeJS.ProcessEnv, expectedSha?: string): { sha: string; output: string } => {
  const git = (args: string[], allowed = [0]): string => {
    const result = spawnSync('git', args, { cwd: workspace, env: { ...env, GIT_NO_REPLACE_OBJECTS: '1' }, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024 });
    if (result.error || !allowed.includes(result.status ?? -1)) throw new Error(`publicação bloqueada: não foi possível verificar ${args[0]}`);
    return result.stdout.trim();
  };
  const snapshot = (): string => {
    if (git(['rev-parse', '--show-prefix'])) throw new Error('publicação bloqueada: execute na raiz do repositório');
    if (git(['symbolic-ref', '--short', 'HEAD']) !== branch) throw new Error('publicação bloqueada: selecione a branch que será publicada');
    if (git(['status', '--porcelain', '--untracked-files=all'])) throw new Error('publicação bloqueada: a branch precisa estar com a árvore limpa');
    return git(['rev-parse', 'HEAD']);
  };
  const sha = snapshot();
  if (expectedSha !== undefined && sha !== expectedSha) throw new Error('publicação bloqueada: HEAD local não corresponde ao commit da branch remota do PR');
  if (git(['rev-parse', '--is-shallow-repository']) !== 'false') throw new Error('publicação bloqueada: clone raso não permite conferir o histórico completo');
  const revisions = git(['rev-list', '--max-count=2001', sha]).split('\n');
  if (revisions.length > 2000) throw new Error('publicação bloqueada: histórico excede o limite da checagem local (2000 commits)');
  if (git(['log', '-1', '--format=%H', sha, '--', ':(glob)**/.env', ':(glob)**/.env.*',
    ':(glob)**/*.pem', ':(glob)**/*.key', ':(glob)**/vault.json', ':(glob,exclude)**/.env.example'])) {
    throw new Error('publicação bloqueada: possível arquivo de credenciais no histórico');
  }
  for (let start = 0; start < revisions.length; start += 100) {
    const batch = revisions.slice(start, start + 100);
    if (git(['grep', '-l', '-I', '-E', HIGH_RISK_SECRET.source, ...batch, '--'], [0, 1])) {
      throw new Error('publicação bloqueada: possível segredo no conteúdo do histórico');
    }
  }
  const validation = validateProject(workspace, ['lint', 'test'], env);
  if (!validation.ok) throw new Error(`publicação bloqueada: validação falhou\n${validation.output}`);
  if (snapshot() !== sha) throw new Error('publicação bloqueada: HEAD mudou durante a validação');
  return { sha, output: validation.output };
};

export const scanTrackedSecrets = (workspace: string): string[] => {
  const ls = spawnSync('git', ['ls-files'], { cwd: workspace, encoding: 'utf8', timeout: 10000, maxBuffer: 1024 * 1024 });
  if (ls.error || ls.status !== 0) return [];
  const hits: string[] = [];
  for (const rel of ls.stdout.split(/\r?\n/).filter(Boolean).slice(0, 3000)) {
    if (/\.(png|jpg|jpeg|gif|webp|zip|gz|sqlite|db|bin|exe|dll)$/i.test(rel)) continue;
    try {
      const file = path.join(workspace, rel);
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > 512 * 1024) continue;
      const text = fs.readFileSync(file, 'utf8');
      if (HIGH_RISK_SECRET.test(text)) hits.push(rel);
      if (hits.length >= 20) break;
    } catch { /* arquivo pode ter sumido entre ls-files e leitura */ }
  }
  return hits;
};

export const quickValidateAfterEdit = (workspace: string, file: string): string => {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    const r = spawnSync(process.execPath, ['--check', file], { cwd: workspace, encoding: 'utf8', timeout: 8000 });
    if (r.error || r.status !== 0) return `validação rápida falhou: ${truncate(redact(`${r.stdout || ''}${r.stderr || ''}`), 800)}`;
    return 'validação rápida: sintaxe JS ok';
  }
  const pkg = readPackage(workspace);
  if ((ext === '.ts' || ext === '.tsx') && pkg?.scripts?.build) return 'validação rápida: TypeScript alterado; rode /validar build';
  return 'validação rápida: sem validador específico; rode /validar quando necessário';
};
