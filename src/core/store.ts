import path from 'node:path';
import fs from 'node:fs';
import { Database, Row } from './db';
import { Mode } from './config';
import { redact, redactObject } from './redact';
import { newId, nowIso, oneLine, sha256, truncate } from './util';
import { deleteMemoryFts, ftsAvailable, ftsQuery, syncMemoryFts } from './fts';

export type TaskStatus = 'pending' | 'running' | 'waiting_confirmation' | 'completed' | 'failed' | 'cancelled';

export class Store {
  constructor(public db: Database, public workspace: string) {}

  private memoryProject(): string {
    const resolved = path.resolve(this.workspace);
    return `${path.basename(resolved)}:${sha256(resolved)}`;
  }

  audit(event: string, data: unknown): void {
    this.db.run('INSERT INTO audit(id,ts,event,data_redacted) VALUES(?,?,?,?)', [
      newId('aud'), nowIso(), event, truncate(redact(JSON.stringify(redactObject(data) ?? {})), 3000),
    ]);
  }

  startSession(mode: Mode, pid: number): string {
    const id = newId('sess');
    this.db.run('INSERT INTO sessions(id,workspace,pid,mode,status,started_at) VALUES(?,?,?,?,?,?)', [
      id, this.workspace, pid, mode, 'active', nowIso(),
    ]);
    this.audit('session.started', { id, pid });
    return id;
  }

  endSession(id: string, status: 'ended' | 'interrupted' = 'ended'): void {
    this.db.run('UPDATE sessions SET status=?, ended_at=? WHERE id=?', [status, nowIso(), id]);
    if (status === 'ended') this.audit('session.ended', { id });
  }

  createTask(title: string, mode: Mode, status: TaskStatus = 'pending'): string {
    const id = newId('task');
    const now = nowIso();
    this.db.run('INSERT INTO tasks(id,title,status,mode,workspace,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', [
      id, oneLine(redact(title), 240), status, mode, this.workspace, now, now,
    ]);
    this.audit('task.created', { id, title });
    return id;
  }

  updateTask(id: string, status: TaskStatus, error?: string, currentStep?: number): void {
    const old = this.db.get('SELECT * FROM tasks WHERE id=?', [id]);
    if (!old) throw new Error(`tarefa não encontrada: ${id}`);
    this.db.run('UPDATE tasks SET status=?, error=?, current_step=?, updated_at=? WHERE id=?', [
      status, error ? truncate(redact(error), 1000) : null, currentStep ?? Number(old.current_step ?? 0), nowIso(), id,
    ]);
    this.audit('task.updated', { id, status, error });
  }

  task(id: string): Row | undefined {
    return this.db.get('SELECT * FROM tasks WHERE id=?', [id]);
  }

  tasks(limit = 20): Row[] {
    return this.db.all('SELECT id,title,status,mode,current_step,error,created_at,updated_at FROM tasks ORDER BY updated_at DESC LIMIT ?', [limit]);
  }

  runningSteps(taskId: string): Row[] {
    return this.db.all("SELECT * FROM steps WHERE task_id=? AND status='running' ORDER BY seq", [taskId]);
  }

  steps(taskId: string): Row[] {
    return this.db.all('SELECT * FROM steps WHERE task_id=? ORDER BY seq', [taskId]);
  }

  nextSeq(taskId: string): number {
    const row = this.db.get('SELECT COALESCE(MAX(seq),0)+1 AS n FROM steps WHERE task_id=?', [taskId]);
    return Number(row?.n ?? 1);
  }

  planStep(taskId: string, tool: string, input: unknown, seq?: number): string {
    const id = newId('step');
    const n = seq ?? this.nextSeq(taskId);
    this.db.run('INSERT INTO steps(id,task_id,seq,tool,input_json,status) VALUES(?,?,?,?,?,?)', [
      id, taskId, n, tool, truncate(redact(JSON.stringify(redactObject(input) ?? {})), 3000), 'planned',
    ]);
    return id;
  }

  startStep(stepId: string): void {
    this.db.run("UPDATE steps SET status='running', started_at=? WHERE id=?", [nowIso(), stepId]);
    this.db.run('UPDATE tasks SET current_step=(SELECT seq FROM steps WHERE id=?), updated_at=? WHERE id=(SELECT task_id FROM steps WHERE id=?)', [stepId, nowIso(), stepId]);
  }

  finishStep(stepId: string, result: unknown): void {
    this.db.run("UPDATE steps SET status='completed', result_redacted=?, finished_at=? WHERE id=?", [
      truncate(redact(typeof result === 'string' ? result : JSON.stringify(redactObject(result) ?? {})), 800), nowIso(), stepId,
    ]);
  }

  failStep(stepId: string, error: unknown): void {
    this.db.run("UPDATE steps SET status='failed', error_redacted=?, finished_at=? WHERE id=?", [
      truncate(redact(error instanceof Error ? error.message : String(error)), 1000), nowIso(), stepId,
    ]);
  }

  executeStep<T>(taskId: string, tool: string, input: unknown, fn: (stepId: string) => T | Promise<T>): Promise<T> {
    const stepId = this.planStep(taskId, tool, input);
    this.startStep(stepId);
    const finish = async (): Promise<T> => {
      try {
        const result = await fn(stepId);
        this.finishStep(stepId, result instanceof Buffer ? `<buffer ${result.length} bytes>` : result);
        this.audit('step.completed', { taskId, tool });
        return result;
      } catch (err) {
        this.failStep(stepId, err);
        this.audit('step.failed', { taskId, tool, error: err instanceof Error ? err.message : String(err) });
        throw err;
      }
    };
    return finish();
  }

  recordContentWrite(stepId: string, file: string, before: string | null, after: string, fingerprint: string, checkpoint: string): void {
    this.db.run('INSERT INTO content_writes(step_id,path,parent_realpath,sha_before,sha_after,fingerprint,checkpoint_id) VALUES(?,?,?,?,?,?,?)', [
      stepId, file, fs.realpathSync(path.dirname(file)), before, after, fingerprint, checkpoint,
    ]);
  }

  completedContentWrites(taskId: string): Set<string> {
    return new Set(this.db.all("SELECT fingerprint FROM content_writes JOIN steps ON step_id=id WHERE task_id=? AND status='completed'", [taskId]).map((row) => String(row.fingerprint)));
  }

  contentWriteConflict(taskId: string): boolean {
    return Boolean(this.db.get("SELECT id FROM steps JOIN content_writes ON id=step_id WHERE task_id=? AND status='failed' AND error_redacted LIKE 'conflito de retomada:%'", [taskId]));
  }

  addMemory(fact: string, opts: { project?: string; scope?: string; kind?: string; source?: string; confidence?: string } = {}): string {
    const clean = truncate(redact(fact).trim(), 1500);
    if (!clean) throw new Error('memória vazia');
    const id = newId('mem');
    const now = nowIso();
    const project = opts.project ?? (opts.scope === 'global' ? 'global' : this.memoryProject());
    this.db.run('INSERT INTO memories(id,project,scope,kind,fact,source,confidence,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', [
      id, project, opts.scope ?? 'project', opts.kind ?? 'fact', clean, opts.source ?? 'user', opts.confidence ?? 'medium', now, now,
    ]);
    syncMemoryFts(this.db, id, clean);
    this.audit('memory.created', { id, project });
    return id;
  }

  memories(project?: string, limit = 30): Row[] {
    if (project) return this.db.all('SELECT * FROM memories WHERE project=? ORDER BY updated_at DESC LIMIT ?', [project, limit]);
    return this.db.all('SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?', [limit]);
  }

  searchMemories(query: string, project = this.memoryProject(), limit = 8): Row[] {
    const boost = (row: Row, base: number): number => base
      + (project && row.project === project ? 3 : 0)
      + (row.scope === 'global' ? 1 : 0)
      + (row.confidence === 'high' ? 1 : 0);
    if (ftsAvailable(this.db)) {
      const match = ftsQuery(query, 6);
      if (match) {
        try {
          const rows = this.db.all('SELECT m.*, bm25(memory_fts) AS rank FROM memory_fts JOIN memories m ON m.id=memory_fts.id WHERE memory_fts MATCH ? AND (m.project=? OR m.scope=?) LIMIT 100', [match, project, 'global']);
          const scored = rows.map((row) => ({ row, score: boost(row, -Number(row.rank || 0)) }));
          scored.sort((a, b) => b.score - a.score || String(b.row.updated_at).localeCompare(String(a.row.updated_at)));
          if (scored.length) return scored.slice(0, limit).map((x) => x.row);
        } catch { /* fallback LIKE/ranking */ }
      }
    }
    const terms = query.toLowerCase().split(/\W+/).filter((x) => x.length >= 3).slice(0, 6);
    const rows = this.db.all('SELECT * FROM memories WHERE project=? OR scope=? ORDER BY updated_at DESC LIMIT 200', [project, 'global']);
    const scored = rows.map((row) => {
      const fact = String(row.fact || '').toLowerCase();
      let score = 0;
      for (const term of terms) if (fact.includes(term)) score += 2;
      return { row, score: boost(row, score), hit: score > 0 };
    }).filter((x) => x.hit);
    scored.sort((a, b) => b.score - a.score || String(b.row.updated_at).localeCompare(String(a.row.updated_at)));
    return scored.slice(0, limit).map((x) => x.row);
  }

  addMessage(role: 'system' | 'user' | 'assistant' | 'tool', content: string, opts: { sessionId?: string; taskId?: string } = {}): string {
    const id = newId('msg');
    this.db.run('INSERT INTO messages(id,session_id,task_id,role,content_redacted,created_at) VALUES(?,?,?,?,?,?)', [
      id, opts.sessionId ?? null, opts.taskId ?? null, role, truncate(redact(content), 3000), nowIso(),
    ]);
    return id;
  }

  recentMessages(sessionId?: string, limit = 12): Row[] {
    const rows = sessionId
      ? this.db.all('SELECT * FROM messages WHERE session_id=? ORDER BY created_at DESC LIMIT ?', [sessionId, limit])
      : this.db.all('SELECT * FROM messages ORDER BY created_at DESC LIMIT ?', [limit]);
    return rows.reverse();
  }

  memoryExists(fact: string, project?: string): boolean {
    const clean = truncate(redact(fact).trim(), 1500);
    const row = this.db.get('SELECT id FROM memories WHERE fact=? AND project=? LIMIT 1', [clean, project ?? this.memoryProject()]);
    return Boolean(row);
  }

  updateMemory(id: string, fact: string): boolean {
    const clean = truncate(redact(fact).trim(), 1500);
    if (!clean) throw new Error('memória vazia');
    const r = this.db.run('UPDATE memories SET fact=?, updated_at=? WHERE id=?', [clean, nowIso(), id]);
    if (r.changes > 0) syncMemoryFts(this.db, id, clean);
    this.audit('memory.updated', { id, found: r.changes > 0 });
    return r.changes > 0;
  }

  auditRows(limit = 30): Row[] {
    return this.db.all('SELECT * FROM audit ORDER BY ts DESC LIMIT ?', [limit]);
  }

  exportMemories(): Row[] {
    return this.db.all('SELECT id,project,scope,kind,fact,source,confidence,created_at,updated_at FROM memories ORDER BY project,scope,updated_at');
  }

  forgetMemory(id: string): boolean {
    const r = this.db.run('DELETE FROM memories WHERE id=?', [id]);
    if (r.changes > 0) deleteMemoryFts(this.db, id);
    this.audit('memory.deleted', { id, found: r.changes > 0 });
    return r.changes > 0;
  }

  private archiveMemoryRow(row: Row, reason: string): string {
    const archiveId = newId('memarc');
    this.db.run('INSERT INTO memory_archive(archive_id,memory_id,project,scope,kind,fact,source,confidence,memory_created_at,memory_updated_at,archived_at,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', [
      archiveId, String(row.id), String(row.project), String(row.scope), String(row.kind), String(row.fact), String(row.source), String(row.confidence), String(row.created_at), String(row.updated_at), nowIso(), reason,
    ]);
    return archiveId;
  }

  compactMemories(project?: string, pruneLowConfidenceDays = 0, apply = false): { duplicates: Row[]; expired: Row[]; archived: number } {
    const rows = project ? this.db.all('SELECT * FROM memories WHERE project=? ORDER BY updated_at DESC', [project]) : this.db.all('SELECT * FROM memories ORDER BY updated_at DESC');
    const normFact = (fact: string): string => fact.toLowerCase().replace(/\s+/g, ' ').trim();
    const confidenceRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
    const groups = new Map<string, Row[]>();
    for (const row of rows) {
      const key = `${row.project}|${row.scope}|${row.kind}|${normFact(String(row.fact || ''))}`;
      groups.set(key, [...(groups.get(key) || []), row]);
    }
    const duplicateIds = new Set<string>();
    const duplicates: Row[] = [];
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const sorted = [...group].sort((a, b) =>
        (confidenceRank[String(b.confidence)] || 0) - (confidenceRank[String(a.confidence)] || 0)
        || String(b.updated_at).localeCompare(String(a.updated_at)),
      );
      for (const loser of sorted.slice(1)) {
        duplicateIds.add(String(loser.id));
        duplicates.push(loser);
      }
    }
    const expired: Row[] = [];
    if (pruneLowConfidenceDays > 0) {
      const cutoff = Date.now() - pruneLowConfidenceDays * 24 * 60 * 60 * 1000;
      for (const row of rows) {
        if (duplicateIds.has(String(row.id))) continue;
        if (String(row.confidence) !== 'low') continue;
        const updated = Date.parse(String(row.updated_at || ''));
        if (Number.isFinite(updated) && updated < cutoff) expired.push(row);
      }
    }
    let archived = 0;
    if (apply) {
      this.db.transaction(() => {
        for (const row of [...duplicates, ...expired]) {
          const id = String(row.id);
          this.archiveMemoryRow(row, duplicateIds.has(id) ? 'compactacao-duplicada' : `compactacao-low-${pruneLowConfidenceDays}d`);
          this.db.run('DELETE FROM memories WHERE id=?', [id]);
          deleteMemoryFts(this.db, id);
          archived++;
        }
      });
      this.audit('memory.compacted', { archived, duplicates: duplicates.length, expired: expired.length, pruneLowConfidenceDays });
    }
    return { duplicates, expired, archived };
  }

  archivedMemories(limit = 30): Row[] {
    return this.db.all('SELECT * FROM memory_archive ORDER BY archived_at DESC LIMIT ?', [limit]);
  }

  restoreArchivedMemory(archiveId: string): string {
    const row = this.db.get('SELECT * FROM memory_archive WHERE archive_id=?', [archiveId]);
    if (!row) throw new Error('memória arquivada não encontrada');
    const existing = this.db.get('SELECT id FROM memories WHERE id=?', [String(row.memory_id)]);
    if (existing) throw new Error('memória original já existe ativa; não vou duplicar');
    this.db.run('INSERT INTO memories(id,project,scope,kind,fact,source,confidence,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', [
      String(row.memory_id), String(row.project), String(row.scope), String(row.kind), String(row.fact), String(row.source), String(row.confidence), String(row.memory_created_at), String(row.memory_updated_at),
    ]);
    syncMemoryFts(this.db, String(row.memory_id), String(row.fact));
    this.audit('memory.restored', { archiveId, memoryId: row.memory_id });
    return String(row.memory_id);
  }

  setSetting(key: string, value: string): void {
    if (/token|secret|senha|password|apikey/i.test(key)) throw new Error('segredos devem ficar no cofre, não em settings');
    this.db.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, truncate(redact(value), 1000)]);
  }

  getSetting(key: string): string | undefined {
    const row = this.db.get('SELECT value FROM settings WHERE key=?', [key]);
    return row?.value as string | undefined;
  }

  saveGithubBackup(repo: string, filePath: string, branch: string, shaBefore: string, content: string): string {
    if (redact(content) !== content) throw new Error('backup GitHub recusado: conteúdo parece conter segredo');
    const id = newId('ghbak');
    this.db.run('INSERT INTO github_backups(id,repo,path,branch,sha_before,content_base64,created_at) VALUES(?,?,?,?,?,?,?)', [
      id, repo, filePath, branch, shaBefore || null, Buffer.from(content, 'utf8').toString('base64'), nowIso(),
    ]);
    this.audit('github.backup.created', { id, repo, path: filePath, branch, shaBefore });
    return id;
  }

  githubBackup(id: string): { id: string; repo: string; path: string; branch: string; shaBefore: string; content: string } | undefined {
    const row = this.db.get('SELECT * FROM github_backups WHERE id=?', [id]);
    if (!row) return undefined;
    return {
      id: String(row.id), repo: String(row.repo), path: String(row.path), branch: String(row.branch), shaBefore: String(row.sha_before || ''),
      content: Buffer.from(String(row.content_base64), 'base64').toString('utf8'),
    };
  }

  githubBackups(repo?: string, limit = 20): Row[] {
    if (repo) return this.db.all('SELECT id,repo,path,branch,sha_before,created_at FROM github_backups WHERE repo=? ORDER BY created_at DESC LIMIT ?', [repo, limit]);
    return this.db.all('SELECT id,repo,path,branch,sha_before,created_at FROM github_backups ORDER BY created_at DESC LIMIT ?', [limit]);
  }

  uncertainGithubEffect(taskId: string): string | undefined {
    const row = this.db.get('SELECT effect_key FROM github_effects WHERE task_id=? AND receipt IS NULL LIMIT 1', [taskId]);
    return row ? String(row.effect_key) : undefined;
  }

  completedGithubEffects(taskId: string): string[] {
    return this.db.all('SELECT receipt FROM github_effects WHERE task_id=? AND receipt IS NOT NULL ORDER BY rowid DESC LIMIT 8', [taskId])
      .reverse().map((row) => String(row.receipt));
  }

  recoverInterrupted(): number {
    this.db.run("UPDATE sessions SET status='interrupted', ended_at=? WHERE status='active'", [nowIso()]);
    const rows = this.db.all("SELECT steps.id, content_writes.* FROM steps LEFT JOIN content_writes ON step_id=steps.id WHERE status='running'");
    for (const row of rows) {
      const stepId = String(row.id);
      if (row.step_id) {
        let current: string | null | undefined;
        try {
          const file = String(row.path);
          if (fs.realpathSync(path.dirname(file)) === row.parent_realpath) {
            const stat = fs.lstatSync(file, { throwIfNoEntry: false });
            if (!stat) current = null;
            else if (stat.isFile()) current = sha256(fs.readFileSync(file));
          }
        } catch { /* Não é seguro presumir que a edição não ocorreu. */ }
        if (current === row.sha_after) {
          this.finishStep(stepId, `edição já aplicada antes da interrupção (hash verificado); não repetir\ncheckpoint: ${row.checkpoint_id}\nvalidação pós-edição não confirmada; rode /validar`);
          this.audit('step.write_recovered', { stepId });
          continue;
        }
        if (current !== row.sha_before) {
          this.failStep(stepId, `conflito de retomada: arquivo difere das duas versões esperadas; confira checkpoint ${row.checkpoint_id}`);
          continue;
        }
      }
      this.failStep(stepId, 'interrompido antes de concluir; passo marcado para revisão/retomada');
    }
    const tasks = this.db.all("SELECT id FROM tasks WHERE status='running'");
    for (const row of tasks) this.updateTask(String(row.id), 'failed', 'processo interrompido; revise os passos e retome manualmente');
    return rows.length;
  }
}
