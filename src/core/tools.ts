import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { UltravilConfig } from './config';
import { Store } from './store';
import { Checkpoints } from './checkpoints';
import { decide, inspectShell, Risk } from './policy';
import { ensureDir, isInside, resolvePath, truncate, formatBytes, sha256 } from './util';
import { redact } from './redact';
import { ProjectIndexer } from './indexer';
import { publicationGate, quickValidateAfterEdit, scanTrackedSecrets, validateProject } from './project';

export type ConfirmFn = (message: string) => Promise<boolean>;

const SECRET_FILE = /(^|\/)(\.env(\..*)?|vault\.json|id_rsa|id_ed25519|id_dsa|credentials|secrets?\.json|[^/]*\.pem|[^/]*\.key|\.git\/config)$/i;
const isSecretFile = (file: string): boolean => SECRET_FILE.test(file.replace(/\\/g, '/'));
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.cache', '.ultravil', '__pycache__']);

export const contentWriteFingerprint = (workspace: string, tool: string, args: Record<string, unknown>): string | undefined => {
  const file = resolvePath(workspace, String(args.path || ''));
  if (tool === 'write_file' || tool === 'append_file') return sha256(JSON.stringify([tool, file, String(args.content ?? '')]));
  if (tool === 'edit_file') return sha256(JSON.stringify([tool, file, String(args.oldText ?? ''), String(args.newText ?? ''), args.replaceAll === true]));
  if (tool === 'edit_line') return sha256(JSON.stringify([tool, file, args.lineNumber, String(args.newLine ?? '')]));
};

const childEnv = (): NodeJS.ProcessEnv => {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/token|secret|senha|password|passwd|apikey|api_key|authorization|master/i.test(k)) continue;
    if (v !== undefined) out[k] = v;
  }
  out.NO_COLOR = '1';
  return out;
};

export class Tools {
  constructor(
    private cfg: UltravilConfig,
    private store: Store,
    private checkpoints: Checkpoints,
    private confirm: ConfirmFn,
    private indexer?: ProjectIndexer,
    private autoValidate = false,
  ) {}

  private afterEdit(result: string, file: string): string {
    if (!this.autoValidate) return `${result}\n${quickValidateAfterEdit(this.cfg.workspace, file)}`;
    const validation = validateProject(this.cfg.workspace, ['lint', 'test'], childEnv(), 20_000);
    if (!validation.ran.length) return `validação automática: sem runner\n${result}\n${quickValidateAfterEdit(this.cfg.workspace, file)}`;
    const status = validation.ok ? 'passou' : 'falhou';
    return `validação automática: ${status}\n${result}\n${validation.output}`;
  }

  private replaceContent(taskId: string, stepId: string, file: string, previous: Buffer | null, next: Buffer | string, fingerprint: string): string {
    const checkpoint = this.checkpoints.protect(file, taskId);
    const before = previous === null ? null : sha256(previous);
    this.store.recordContentWrite(stepId, file, before, sha256(next), fingerprint, checkpoint);
    const tmp = `${file}.tmp-${process.pid}-${randomUUID()}`;
    const mode = previous === null ? 0o666 : fs.statSync(file).mode & 0o777;
    fs.writeFileSync(tmp, next, { flag: 'wx', mode });
    try {
      if (!previous ? fs.existsSync(file) : sha256(fs.readFileSync(file)) !== before) throw new Error('conflito externo: arquivo mudou antes da troca');
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    this.refreshIndexAfterWrite(file);
    return checkpoint;
  }

  private assertNoExternalConflict(abs: string, inputPath: string): void {
    if (!this.indexer) return;
    const { rel, row } = this.indexer.entryForAbs(abs);
    if (this.indexer.hasPendingEvent(rel)) {
      throw new Error(`conflito possível: ${inputPath} mudou por fora desde o último índice; leia a versão nova ou use /eventos limpar antes de sobrescrever`);
    }
    if (row?.sha256 && fs.existsSync(abs)) {
      const currentHash = sha256(fs.readFileSync(abs));
      if (currentHash !== String(row.sha256)) {
        throw new Error(`conflito externo: ${inputPath} difere do índice do Ultravil; rode /watch once ou revise /eventos antes de sobrescrever`);
      }
    }
  }

  private refreshIndexAfterWrite(abs: string): void {
    if (!this.indexer) return;
    const { rel } = this.indexer.entryForAbs(abs);
    this.indexer.scan(false);
    this.indexer.consumePathEvents(rel);
  }

  private resolve(inputPath: string): { abs: string; outside: boolean } {
    if (!inputPath || inputPath.includes('\0')) throw new Error('caminho inválido');
    const abs = resolvePath(this.cfg.workspace, inputPath);
    const inside = isInside(this.cfg.workspace, abs);
    return { abs, outside: !inside };
  }

  private assertFilePath(inputPath: string, forWrite = false): string {
    const { abs, outside } = this.resolve(inputPath);
    if (isSecretFile(abs)) throw new Error('arquivo protegido por política de segredos; conteúdo não será lido nem gravado');
    if (outside && !this.cfg.allowOutsideWorkspace) throw new Error(`caminho fora do workspace bloqueado: ${inputPath}`);
    let probe = abs;
    let stat = fs.lstatSync(probe, { throwIfNoEntry: false });
    if (forWrite && stat?.isSymbolicLink()) throw new Error('escrita em symlink bloqueada');
    while (!stat) {
      probe = path.dirname(probe);
      stat = fs.lstatSync(probe, { throwIfNoEntry: false });
    }
    const destination = path.resolve(fs.realpathSync(probe), path.relative(probe, abs));
    if (isSecretFile(destination)) throw new Error('arquivo protegido por política de segredos; conteúdo não será lido nem gravado');
    if (!this.cfg.allowOutsideWorkspace && !isInside(fs.realpathSync(this.cfg.workspace), destination)) {
      throw new Error('symlink aponta para fora do workspace');
    }
    return abs;
  }

  private async authorize(risk: Risk, description: string): Promise<void> {
    const decision = decide(this.cfg.mode, risk, description);
    if (!decision.allowed) throw new Error(decision.reason);
    if (!decision.needsConfirmation) return;
    const ok = await this.confirm(`${decision.reason}\nConfirmar?`);
    if (!ok) throw new Error('ação não confirmada');
  }

  async readFile(taskId: string, inputPath: string, opts: { offset?: number; limit?: number } = {}): Promise<string> {
    return this.store.executeStep(taskId, 'read_file', { inputPath, ...opts }, async () => {
      await this.authorize('leitura', `ler ${inputPath}`);
      const abs = this.assertFilePath(inputPath);
      if (!fs.existsSync(abs)) throw new Error(`arquivo não existe: ${inputPath}`);
      if (!fs.statSync(abs).isFile()) throw new Error(`não é arquivo: ${inputPath}`);
      const raw = fs.readFileSync(abs, 'utf8');
      const lines = raw.split(/\r?\n/);
      const offset = Math.max(0, (opts.offset ?? 1) - 1);
      const limit = Math.max(1, opts.limit ?? 240);
      const selected = lines.slice(offset, offset + limit).map((line, i) => `${String(offset + i + 1).padStart(5)}|${line}`).join('\n');
      return truncate(selected, this.cfg.maxReadChars);
    });
  }

  async listDir(taskId: string, inputPath = '.'): Promise<string> {
    return this.store.executeStep(taskId, 'list_dir', { inputPath }, async () => {
      await this.authorize('leitura', `listar ${inputPath}`);
      const abs = this.assertFilePath(inputPath);
      if (!fs.existsSync(abs)) throw new Error(`pasta não existe: ${inputPath}`);
      if (!fs.statSync(abs).isDirectory()) throw new Error(`não é pasta: ${inputPath}`);
      const rows = fs.readdirSync(abs, { withFileTypes: true }).slice(0, 500).map((e) => {
        const p = path.join(abs, e.name);
        let size = '';
        try { if (e.isFile()) size = ` ${formatBytes(fs.statSync(p).size)}`; } catch { /* noop */ }
        return `${e.isDirectory() ? 'd' : e.isFile() ? 'f' : 'x'} ${e.name}${size}`;
      });
      return rows.length ? rows.join('\n') : '(pasta vazia)';
    });
  }

  async searchFiles(taskId: string, term: string, inputPath = '.'): Promise<string> {
    return this.store.executeStep(taskId, 'search_files', { term, inputPath }, async () => {
      await this.authorize('leitura', `buscar ${term} em ${inputPath}`);
      if (!term) throw new Error('termo de busca vazio');
      const root = this.assertFilePath(inputPath);
      const needle = term.toLowerCase();
      const hits: string[] = [];
      let scanned = 0;
      const walk = (dir: string): void => {
        if (hits.length >= 100 || scanned > 5000) return;
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (hits.length >= 100 || scanned > 5000) return;
          if (SKIP_DIRS.has(e.name)) continue;
          const p = path.join(dir, e.name);
          try {
            if (e.isDirectory()) walk(p);
            else if (e.isFile()) {
              scanned++;
              if (isSecretFile(p)) continue;
              const st = fs.statSync(p);
              if (st.size > 512 * 1024) continue;
              const data = fs.readFileSync(p, 'utf8');
              if (data.includes('\0')) continue;
              const lines = data.split(/\r?\n/);
              for (let i = 0; i < lines.length; i++) {
                if (lines[i].toLowerCase().includes(needle)) {
                  hits.push(`${path.relative(this.cfg.workspace, p)}:${i + 1}: ${lines[i].trim().slice(0, 180)}`);
                  break;
                }
              }
            }
          } catch { /* arquivos ilegíveis são ignorados */ }
        }
      };
      if (fs.statSync(root).isDirectory()) walk(root);
      else {
        const data = fs.readFileSync(root, 'utf8');
        data.split(/\r?\n/).forEach((line, i) => {
          if (line.toLowerCase().includes(needle) && hits.length < 100) hits.push(`${path.relative(this.cfg.workspace, root)}:${i + 1}: ${line.trim().slice(0, 180)}`);
        });
      }
      return hits.length ? hits.join('\n') : 'sem resultados';
    });
  }

  async writeFile(taskId: string, inputPath: string, content: string): Promise<string> {
    return this.store.executeStep(taskId, 'write_file', { inputPath, bytes: content.length }, async (stepId) => {
      await this.authorize('escrita', `escrever arquivo ${inputPath} (${content.length} caracteres)`);
      const abs = this.assertFilePath(inputPath, true);
      this.assertNoExternalConflict(abs, inputPath);
      ensureDir(path.dirname(abs));
      const previous = fs.existsSync(abs) ? fs.readFileSync(abs) : null;
      const checkpoint = this.replaceContent(taskId, stepId, abs, previous, content, contentWriteFingerprint(this.cfg.workspace, 'write_file', { path: inputPath, content })!);
      return this.afterEdit(`arquivo escrito: ${inputPath}\ncheckpoint: ${checkpoint}`, abs);
    });
  }

  async appendFile(taskId: string, inputPath: string, content: string): Promise<string> {
    return this.store.executeStep(taskId, 'append_file', { inputPath, bytes: content.length }, async (stepId) => {
      await this.authorize('escrita', `anexar em ${inputPath} (${content.length} caracteres)`);
      const abs = this.assertFilePath(inputPath, true);
      this.assertNoExternalConflict(abs, inputPath);
      ensureDir(path.dirname(abs));
      const previous = fs.existsSync(abs) ? fs.readFileSync(abs) : null;
      const next = previous ? Buffer.concat([previous, Buffer.from(content)]) : Buffer.from(content);
      const checkpoint = this.replaceContent(taskId, stepId, abs, previous, next, contentWriteFingerprint(this.cfg.workspace, 'append_file', { path: inputPath, content })!);
      return this.afterEdit(`conteúdo anexado: ${inputPath}\ncheckpoint: ${checkpoint}`, abs);
    });
  }

  async editFile(taskId: string, inputPath: string, oldText: string, newText: string, replaceAll = false): Promise<string> {
    return this.store.executeStep(taskId, 'edit_file', { inputPath, oldBytes: oldText.length, newBytes: newText.length, replaceAll }, async (stepId) => {
      await this.authorize('escrita', `editar ${inputPath}`);
      if (!oldText) throw new Error('texto antigo não pode ser vazio');
      const abs = this.assertFilePath(inputPath, true);
      if (!fs.existsSync(abs)) throw new Error(`arquivo não existe: ${inputPath}`);
      const previous = fs.readFileSync(abs);
      const current = previous.toString('utf8');
      this.assertNoExternalConflict(abs, inputPath);
      const count = current.split(oldText).length - 1;
      if (count === 0) throw new Error('texto antigo não encontrado');
      if (count > 1 && !replaceAll) throw new Error(`texto antigo aparece ${count} vezes; use replaceAll ou um trecho mais específico`);
      const next = replaceAll ? current.split(oldText).join(newText) : current.replace(oldText, newText);
      const checkpoint = this.replaceContent(taskId, stepId, abs, previous, next, contentWriteFingerprint(this.cfg.workspace, 'edit_file', { path: inputPath, oldText, newText, replaceAll })!);
      return this.afterEdit(`arquivo editado: ${inputPath} (${count} substituição${count > 1 ? 'ões' : ''})\ncheckpoint: ${checkpoint}`, abs);
    });
  }

  async editLine(taskId: string, inputPath: string, lineNumber: number, newLine: string): Promise<string> {
    return this.store.executeStep(taskId, 'edit_line', { inputPath, lineNumber, bytes: newLine.length }, async (stepId) => {
      await this.authorize('escrita', `editar linha ${lineNumber} de ${inputPath}`);
      if (!Number.isInteger(lineNumber) || lineNumber < 1) throw new Error('linha inválida');
      const abs = this.assertFilePath(inputPath, true);
      if (!fs.existsSync(abs)) throw new Error(`arquivo não existe: ${inputPath}`);
      this.assertNoExternalConflict(abs, inputPath);
      const previous = fs.readFileSync(abs);
      const lines = previous.toString('utf8').split(/\r?\n/);
      if (lineNumber > lines.length) throw new Error(`arquivo tem só ${lines.length} linhas`);
      lines[lineNumber - 1] = newLine;
      const checkpoint = this.replaceContent(taskId, stepId, abs, previous, lines.join('\n'), contentWriteFingerprint(this.cfg.workspace, 'edit_line', { path: inputPath, lineNumber, newLine })!);
      return this.afterEdit(`linha ${lineNumber} editada: ${inputPath}\ncheckpoint: ${checkpoint}`, abs);
    });
  }

  async mkdir(taskId: string, inputPath: string): Promise<string> {
    return this.store.executeStep(taskId, 'mkdir', { inputPath }, async () => {
      await this.authorize('escrita', `criar pasta ${inputPath}`);
      const abs = this.assertFilePath(inputPath, true);
      ensureDir(abs);
      return `pasta criada/garantida: ${inputPath}`;
    });
  }

  async statFile(taskId: string, inputPath: string): Promise<string> {
    return this.store.executeStep(taskId, 'stat_file', { inputPath }, async () => {
      await this.authorize('leitura', `ver estatísticas de ${inputPath}`);
      const abs = this.assertFilePath(inputPath);
      if (!fs.existsSync(abs)) throw new Error(`caminho não existe: ${inputPath}`);
      const st = fs.statSync(abs);
      return `${inputPath}\ntipo: ${st.isDirectory() ? 'pasta' : st.isFile() ? 'arquivo' : 'outro'}\ntamanho: ${formatBytes(st.size)}\nmodificado: ${st.mtime.toISOString()}`;
    });
  }

  async tree(taskId: string, inputPath = '.', depth = 3, limit = 160): Promise<string> {
    return this.store.executeStep(taskId, 'tree', { inputPath, depth, limit }, async () => {
      await this.authorize('leitura', `ver árvore de ${inputPath}`);
      const root = this.assertFilePath(inputPath);
      if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`pasta não existe: ${inputPath}`);
      const lines: string[] = [];
      const walk = (dir: string, prefix: string, level: number): void => {
        if (level > depth || lines.length >= limit) return;
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => !SKIP_DIRS.has(e.name)).slice(0, 80); } catch { return; }
        for (const entry of entries) {
          if (lines.length >= limit) return;
          const abs = path.join(dir, entry.name);
          lines.push(`${prefix}${entry.isDirectory() ? '▸' : '·'} ${entry.name}`);
          if (entry.isDirectory()) walk(abs, `${prefix}  `, level + 1);
        }
      };
      walk(root, '', 1);
      return lines.length ? truncate(lines.join('\n'), this.cfg.maxOutputChars) : '(vazio)';
    });
  }

  async findFiles(taskId: string, pattern: string, inputPath = '.'): Promise<string> {
    return this.store.executeStep(taskId, 'find_files', { pattern, inputPath }, async () => {
      await this.authorize('leitura', `procurar arquivos ${pattern}`);
      const root = this.assertFilePath(inputPath);
      const needle = pattern.replace(/^\*+/, '').toLowerCase();
      const hits: string[] = [];
      const walk = (dir: string): void => {
        if (hits.length >= 200) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (hits.length >= 200) return;
          if (SKIP_DIRS.has(entry.name)) continue;
          const abs = path.join(dir, entry.name);
          const rel = path.relative(this.cfg.workspace, abs).replace(/\\/g, '/');
          if (entry.isDirectory()) walk(abs);
          else if (!needle || rel.toLowerCase().includes(needle)) hits.push(rel);
        }
      };
      if (fs.statSync(root).isDirectory()) walk(root);
      else hits.push(path.relative(this.cfg.workspace, root));
      return hits.length ? hits.join('\n') : 'nenhum arquivo encontrado';
    });
  }

  async moveFile(taskId: string, fromPath: string, toPath: string): Promise<string> {
    return this.store.executeStep(taskId, 'move_file', { fromPath, toPath }, async () => {
      await this.authorize('sensivel', `mover ${fromPath} para ${toPath}`);
      const from = this.assertFilePath(fromPath, true);
      const to = this.assertFilePath(toPath, true);
      if (!fs.existsSync(from)) throw new Error(`origem não existe: ${fromPath}`);
      this.assertNoExternalConflict(from, fromPath);
      const checkpoint = this.checkpoints.protect(from, taskId);
      ensureDir(path.dirname(to));
      fs.renameSync(from, to);
      this.refreshIndexAfterWrite(to);
      return `movido: ${fromPath} → ${toPath}\ncheckpoint: ${checkpoint}`;
    });
  }

  async deleteFile(taskId: string, inputPath: string): Promise<string> {
    return this.store.executeStep(taskId, 'delete_file', { inputPath }, async () => {
      await this.authorize('destrutiva', `apagar ${inputPath}; checkpoint será criado antes`);
      const abs = this.assertFilePath(inputPath, true);
      if (!fs.existsSync(abs)) throw new Error(`arquivo não existe: ${inputPath}`);
      if (!fs.statSync(abs).isFile()) throw new Error('delete seguro só aceita arquivo, não pasta');
      this.assertNoExternalConflict(abs, inputPath);
      const checkpoint = this.checkpoints.protect(abs, taskId);
      fs.unlinkSync(abs);
      this.refreshIndexAfterWrite(abs);
      return `arquivo apagado: ${inputPath}\ncheckpoint: ${checkpoint}`;
    });
  }

  async codeSymbols(taskId: string, inputPath = '', query = ''): Promise<string> {
    return this.store.executeStep(taskId, 'code_symbols', { inputPath, query }, async () => {
      await this.authorize('leitura', 'consultar símbolos do índice');
      if (!this.indexer) throw new Error('índice não inicializado');
      const rows = this.indexer.symbolRows(query, 80).filter((row) => !inputPath || String(row.path) === inputPath.replace(/\\/g, '/'));
      return rows.length ? rows.map((row) => `${row.path}:${row.line} ${row.kind} ${row.symbol} — ${row.signature || ''}`).join('\n') : 'nenhum símbolo encontrado';
    });
  }

  async codeRefs(taskId: string, symbol: string): Promise<string> {
    return this.store.executeStep(taskId, 'code_refs', { symbol }, async () => {
      await this.authorize('leitura', `procurar referências de ${symbol}`);
      if (!symbol) throw new Error('símbolo vazio');
      return this.searchFiles(taskId, symbol, '.');
    });
  }

  async validateProject(taskId: string, kinds: Array<'lint' | 'test' | 'build'> = ['lint', 'test', 'build']): Promise<string> {
    return this.store.executeStep(taskId, 'project_validate', { kinds }, async () => {
      await this.authorize('leitura', `validar projeto (${kinds.join(',')})`);
      const result = validateProject(this.cfg.workspace, kinds, childEnv());
      return `${result.ok ? 'validação passou' : 'validação falhou'}\n${result.output}`;
    });
  }

  private gitRun(taskId: string, tool: string, args: string[], risk: Risk, description: string, timeoutMs = 20000): Promise<string> {
    return this.store.executeStep(taskId, tool, { args }, async () => {
      await this.authorize(risk, description);
      const r = spawnSync('git', args, { cwd: this.cfg.workspace, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 512 * 1024, env: childEnv() });
      const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
      const status = r.error ? `erro: ${r.error.message}` : `exit ${r.status ?? 'sinal/timeout'}`;
      if (r.error || r.status !== 0) throw new Error(truncate(redact(out || status), 1200));
      return truncate(redact(out || 'ok'), this.cfg.maxOutputChars);
    });
  }

  async ensureTaskBranch(taskId: string, slug: string): Promise<string> {
    const cleanSlug = slug.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 42) || 'tarefa';
    const branch = `ultravil/${cleanSlug}`;
    const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: this.cfg.workspace, encoding: 'utf8', timeout: 5000, env: childEnv() });
    if (inside.error || inside.status !== 0) return 'fora de repositório git; branch automática não aplicável';
    const currentR = spawnSync('git', ['branch', '--show-current'], { cwd: this.cfg.workspace, encoding: 'utf8', timeout: 5000, env: childEnv() });
    const current = (currentR.stdout || '').trim();
    if (current === branch || current.startsWith('ultravil/')) return `branch automática já ativa: ${current}`;
    const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: this.cfg.workspace, encoding: 'utf8', timeout: 5000, env: childEnv() });
    if ((dirty.stdout || '').trim()) {
      this.store.audit('git.auto_branch_skipped', { branch, reason: 'working tree suja' });
      return 'branch automática adiada: working tree tem alterações não commitadas';
    }
    const exists = spawnSync('git', ['rev-parse', '--verify', `refs/heads/${branch}`], { cwd: this.cfg.workspace, encoding: 'utf8', timeout: 5000, env: childEnv() });
    const args = exists.status === 0 ? ['checkout', branch] : ['checkout', '-b', branch];
    await this.gitRun(taskId, 'git_auto_branch', args, 'sensivel', `entrar na branch automática ${branch}`);
    this.store.audit('git.auto_branch', { branch, created: exists.status !== 0 });
    return `branch automática ativa: ${branch}`;
  }

  gitStatus(taskId: string): Promise<string> { return this.gitRun(taskId, 'git_status', ['status', '--short', '--branch'], 'leitura', 'ver git status'); }
  gitDiff(taskId: string, file?: string): Promise<string> { return this.gitRun(taskId, 'git_diff', ['diff', '--', ...(file ? [file] : [])], 'leitura', 'ver git diff'); }
  gitBranch(taskId: string, name: string): Promise<string> {
    if (!/^[\w./-]+$/.test(name) || name.includes('..')) throw new Error('nome de branch inválido');
    return this.gitRun(taskId, 'git_branch', ['checkout', '-b', name], 'sensivel', `criar/trocar para branch ${name}`);
  }
  gitRestore(taskId: string, file: string): Promise<string> {
    this.assertFilePath(file);
    return this.gitRun(taskId, 'git_restore', ['restore', '--', file], 'destrutiva', `restaurar ${file} do git; alterações locais serão perdidas`);
  }
  gitCommit(taskId: string, message: string, files: string[]): Promise<string> {
    if (!/^(feat|fix|docs|test|chore|refactor|perf|style|build|ci)(\([\w.-]+\))?!?: .+/.test(message)) throw new Error('mensagem deve seguir Conventional Commits, ex.: feat: descrição');
    if (!files.length) throw new Error('informe arquivos explícitos para commit; commit em massa fica bloqueado');
    for (const file of files) this.assertFilePath(file);
    const secretHits = scanTrackedSecrets(this.cfg.workspace);
    if (secretHits.length) throw new Error(`scanner de segredos bloqueou commit; revise: ${secretHits.join(', ')}`);
    return this.gitRun(taskId, 'git_commit', ['add', '--', ...files], 'escrita', `preparar ${files.length} arquivos para commit`)
      .then(() => this.gitRun(taskId, 'git_commit', ['commit', '-m', message], 'sensivel', `commit: ${message}`));
  }
  validatePublication(branch: string, sha?: string): { sha: string; output: string } {
    return publicationGate(this.cfg.workspace, branch, childEnv(), sha);
  }

  gitPush(taskId: string, remote = 'origin', branch = ''): Promise<string> {
    return this.store.executeStep(taskId, 'git_push', { remote, branch }, async () => {
      if (!/^[\w][\w.-]*$/.test(remote)) throw new Error('informe o nome de um remoto Git configurado');
      await this.authorize('sensivel', `rodar lint/teste do projeto e fazer push para ${remote}${branch ? `/${branch}` : ''}`);
      const secretHits = scanTrackedSecrets(this.cfg.workspace);
      if (secretHits.length) throw new Error(`scanner de segredos bloqueou push; revise: ${secretHits.join(', ')}`);
      const run = (args: string[], timeout = 5000) => spawnSync('git', args, {
        cwd: this.cfg.workspace, encoding: 'utf8', timeout, maxBuffer: 512 * 1024, env: childEnv(),
      });
      if (run(['remote', 'get-url', '--push', remote]).status !== 0) throw new Error('remoto Git não configurado');
      const mirror = run(['config', '--type=bool', '--get', `remote.${remote}.mirror`]);
      if (![0, 1].includes(mirror.status ?? -1) || mirror.stdout.trim() === 'true') throw new Error('push em modo espelho bloqueado');
      const target = branch || run(['branch', '--show-current']).stdout.trim();
      if (!target) throw new Error('selecione a branch local antes do push');
      const { sha, output } = this.validatePublication(target);
      const push = run(['push', '--no-follow-tags', '--recurse-submodules=no', remote, `${sha}:refs/heads/${target}`], 60000);
      const message = truncate(redact(`${push.stdout || ''}${push.stderr || ''}`.trim()), 1200);
      if (push.error || push.status !== 0) throw new Error(message || 'git push falhou');
      return truncate(`${output}\n${message || 'push concluído'}`, this.cfg.maxOutputChars);
    });
  }

  async shell(taskId: string, command: string): Promise<string> {
    return this.store.executeStep(taskId, 'shell', { command }, async () => {
      const inspected = inspectShell(command);
      if (!inspected.allowed) throw new Error(inspected.reason);
      await this.authorize(inspected.risk, `executar shell: ${command}`);
      const [exe, ...args] = inspected.tokens;
      const r = spawnSync(exe, args, {
        cwd: this.cfg.workspace,
        encoding: 'utf8',
        timeout: this.cfg.shellTimeoutMs,
        maxBuffer: 1024 * 1024,
        env: childEnv(),
      });
      const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
      const status = r.error ? `erro: ${r.error.message}` : `exit ${r.status ?? 'sinal/timeout'}`;
      return truncate(`${status}\n${redact(out) || '(sem saída)'}`, this.cfg.maxOutputChars);
    });
  }

  async diffCheckpoint(taskId: string, checkpointId: string): Promise<string> {
    return this.store.executeStep(taskId, 'diff_checkpoint', { checkpointId }, async () => {
      await this.authorize('leitura', `ver diff do checkpoint ${checkpointId}`);
      return this.checkpoints.diff(checkpointId, this.cfg.maxOutputChars);
    });
  }

  async undoCheckpoint(taskId: string, checkpointId: string): Promise<string> {
    return this.store.executeStep(taskId, 'undo_checkpoint', { checkpointId }, async () => {
      await this.authorize('sensivel', `restaurar checkpoint ${checkpointId}; isso pode sobrescrever alterações atuais`);
      return this.checkpoints.restore(checkpointId);
    });
  }
}
