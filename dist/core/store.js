"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Store = void 0;
const node_path_1 = __importDefault(require("node:path"));
const node_fs_1 = __importDefault(require("node:fs"));
const redact_1 = require("./redact");
const util_1 = require("./util");
const fts_1 = require("./fts");
class Store {
    db;
    workspace;
    constructor(db, workspace) {
        this.db = db;
        this.workspace = workspace;
    }
    memoryProject() {
        const resolved = node_path_1.default.resolve(this.workspace);
        return `${node_path_1.default.basename(resolved)}:${(0, util_1.sha256)(resolved)}`;
    }
    audit(event, data) {
        this.db.run('INSERT INTO audit(id,ts,event,data_redacted) VALUES(?,?,?,?)', [
            (0, util_1.newId)('aud'), (0, util_1.nowIso)(), event, (0, util_1.truncate)((0, redact_1.redact)(JSON.stringify((0, redact_1.redactObject)(data) ?? {})), 3000),
        ]);
    }
    startSession(mode, pid) {
        const id = (0, util_1.newId)('sess');
        this.db.run('INSERT INTO sessions(id,workspace,pid,mode,status,started_at) VALUES(?,?,?,?,?,?)', [
            id, this.workspace, pid, mode, 'active', (0, util_1.nowIso)(),
        ]);
        this.audit('session.started', { id, pid });
        return id;
    }
    endSession(id, status = 'ended') {
        this.db.run('UPDATE sessions SET status=?, ended_at=? WHERE id=?', [status, (0, util_1.nowIso)(), id]);
        if (status === 'ended')
            this.audit('session.ended', { id });
    }
    createTask(title, mode, status = 'pending') {
        const id = (0, util_1.newId)('task');
        const now = (0, util_1.nowIso)();
        this.db.run('INSERT INTO tasks(id,title,status,mode,workspace,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', [
            id, (0, util_1.oneLine)((0, redact_1.redact)(title), 240), status, mode, this.workspace, now, now,
        ]);
        this.audit('task.created', { id, title });
        return id;
    }
    updateTask(id, status, error, currentStep) {
        const old = this.db.get('SELECT * FROM tasks WHERE id=?', [id]);
        if (!old)
            throw new Error(`tarefa não encontrada: ${id}`);
        this.db.run('UPDATE tasks SET status=?, error=?, current_step=?, updated_at=? WHERE id=?', [
            status, error ? (0, util_1.truncate)((0, redact_1.redact)(error), 1000) : null, currentStep ?? Number(old.current_step ?? 0), (0, util_1.nowIso)(), id,
        ]);
        this.audit('task.updated', { id, status, error });
    }
    task(id) {
        return this.db.get('SELECT * FROM tasks WHERE id=?', [id]);
    }
    tasks(limit = 20) {
        return this.db.all('SELECT id,title,status,mode,current_step,error,created_at,updated_at FROM tasks ORDER BY updated_at DESC LIMIT ?', [limit]);
    }
    runningSteps(taskId) {
        return this.db.all("SELECT * FROM steps WHERE task_id=? AND status='running' ORDER BY seq", [taskId]);
    }
    steps(taskId) {
        return this.db.all('SELECT * FROM steps WHERE task_id=? ORDER BY seq', [taskId]);
    }
    nextSeq(taskId) {
        const row = this.db.get('SELECT COALESCE(MAX(seq),0)+1 AS n FROM steps WHERE task_id=?', [taskId]);
        return Number(row?.n ?? 1);
    }
    planStep(taskId, tool, input, seq) {
        const id = (0, util_1.newId)('step');
        const n = seq ?? this.nextSeq(taskId);
        this.db.run('INSERT INTO steps(id,task_id,seq,tool,input_json,status) VALUES(?,?,?,?,?,?)', [
            id, taskId, n, tool, (0, util_1.truncate)((0, redact_1.redact)(JSON.stringify((0, redact_1.redactObject)(input) ?? {})), 3000), 'planned',
        ]);
        return id;
    }
    startStep(stepId) {
        this.db.run("UPDATE steps SET status='running', started_at=? WHERE id=?", [(0, util_1.nowIso)(), stepId]);
        this.db.run('UPDATE tasks SET current_step=(SELECT seq FROM steps WHERE id=?), updated_at=? WHERE id=(SELECT task_id FROM steps WHERE id=?)', [stepId, (0, util_1.nowIso)(), stepId]);
    }
    finishStep(stepId, result) {
        this.db.run("UPDATE steps SET status='completed', result_redacted=?, finished_at=? WHERE id=?", [
            (0, util_1.truncate)((0, redact_1.redact)(typeof result === 'string' ? result : JSON.stringify((0, redact_1.redactObject)(result) ?? {})), 800), (0, util_1.nowIso)(), stepId,
        ]);
    }
    failStep(stepId, error) {
        this.db.run("UPDATE steps SET status='failed', error_redacted=?, finished_at=? WHERE id=?", [
            (0, util_1.truncate)((0, redact_1.redact)(error instanceof Error ? error.message : String(error)), 1000), (0, util_1.nowIso)(), stepId,
        ]);
    }
    executeStep(taskId, tool, input, fn) {
        const stepId = this.planStep(taskId, tool, input);
        this.startStep(stepId);
        const finish = async () => {
            try {
                const result = await fn(stepId);
                this.finishStep(stepId, result instanceof Buffer ? `<buffer ${result.length} bytes>` : result);
                this.audit('step.completed', { taskId, tool });
                return result;
            }
            catch (err) {
                this.failStep(stepId, err);
                this.audit('step.failed', { taskId, tool, error: err instanceof Error ? err.message : String(err) });
                throw err;
            }
        };
        return finish();
    }
    recordContentWrite(stepId, file, before, after, fingerprint, checkpoint) {
        this.db.run('INSERT INTO content_writes(step_id,path,parent_realpath,sha_before,sha_after,fingerprint,checkpoint_id) VALUES(?,?,?,?,?,?,?)', [
            stepId, file, node_fs_1.default.realpathSync(node_path_1.default.dirname(file)), before, after, fingerprint, checkpoint,
        ]);
    }
    completedContentWrites(taskId) {
        return new Set(this.db.all("SELECT fingerprint FROM content_writes JOIN steps ON step_id=id WHERE task_id=? AND status='completed'", [taskId]).map((row) => String(row.fingerprint)));
    }
    contentWriteConflict(taskId) {
        return Boolean(this.db.get("SELECT id FROM steps JOIN content_writes ON id=step_id WHERE task_id=? AND status='failed' AND error_redacted LIKE 'conflito de retomada:%'", [taskId]));
    }
    addMemory(fact, opts = {}) {
        const clean = (0, util_1.truncate)((0, redact_1.redact)(fact).trim(), 1500);
        if (!clean)
            throw new Error('memória vazia');
        const id = (0, util_1.newId)('mem');
        const now = (0, util_1.nowIso)();
        const project = opts.project ?? (opts.scope === 'global' ? 'global' : this.memoryProject());
        this.db.run('INSERT INTO memories(id,project,scope,kind,fact,source,confidence,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', [
            id, project, opts.scope ?? 'project', opts.kind ?? 'fact', clean, opts.source ?? 'user', opts.confidence ?? 'medium', now, now,
        ]);
        (0, fts_1.syncMemoryFts)(this.db, id, clean);
        this.audit('memory.created', { id, project });
        return id;
    }
    memories(project, limit = 30) {
        if (project)
            return this.db.all('SELECT * FROM memories WHERE project=? ORDER BY updated_at DESC LIMIT ?', [project, limit]);
        return this.db.all('SELECT * FROM memories ORDER BY updated_at DESC LIMIT ?', [limit]);
    }
    searchMemories(query, project = this.memoryProject(), limit = 8) {
        const boost = (row, base) => base
            + (project && row.project === project ? 3 : 0)
            + (row.scope === 'global' ? 1 : 0)
            + (row.confidence === 'high' ? 1 : 0);
        if ((0, fts_1.ftsAvailable)(this.db)) {
            const match = (0, fts_1.ftsQuery)(query, 6);
            if (match) {
                try {
                    const rows = this.db.all('SELECT m.*, bm25(memory_fts) AS rank FROM memory_fts JOIN memories m ON m.id=memory_fts.id WHERE memory_fts MATCH ? AND (m.project=? OR m.scope=?) LIMIT 100', [match, project, 'global']);
                    const scored = rows.map((row) => ({ row, score: boost(row, -Number(row.rank || 0)) }));
                    scored.sort((a, b) => b.score - a.score || String(b.row.updated_at).localeCompare(String(a.row.updated_at)));
                    if (scored.length)
                        return scored.slice(0, limit).map((x) => x.row);
                }
                catch { /* fallback LIKE/ranking */ }
            }
        }
        const terms = query.toLowerCase().split(/\W+/).filter((x) => x.length >= 3).slice(0, 6);
        const rows = this.db.all('SELECT * FROM memories WHERE project=? OR scope=? ORDER BY updated_at DESC LIMIT 200', [project, 'global']);
        const scored = rows.map((row) => {
            const fact = String(row.fact || '').toLowerCase();
            let score = 0;
            for (const term of terms)
                if (fact.includes(term))
                    score += 2;
            return { row, score: boost(row, score), hit: score > 0 };
        }).filter((x) => x.hit);
        scored.sort((a, b) => b.score - a.score || String(b.row.updated_at).localeCompare(String(a.row.updated_at)));
        return scored.slice(0, limit).map((x) => x.row);
    }
    addMessage(role, content, opts = {}) {
        const id = (0, util_1.newId)('msg');
        this.db.run('INSERT INTO messages(id,session_id,task_id,role,content_redacted,created_at) VALUES(?,?,?,?,?,?)', [
            id, opts.sessionId ?? null, opts.taskId ?? null, role, (0, util_1.truncate)((0, redact_1.redact)(content), 3000), (0, util_1.nowIso)(),
        ]);
        return id;
    }
    recentMessages(sessionId, limit = 12) {
        const rows = sessionId
            ? this.db.all('SELECT * FROM messages WHERE session_id=? ORDER BY created_at DESC LIMIT ?', [sessionId, limit])
            : this.db.all('SELECT * FROM messages ORDER BY created_at DESC LIMIT ?', [limit]);
        return rows.reverse();
    }
    memoryExists(fact, project) {
        const clean = (0, util_1.truncate)((0, redact_1.redact)(fact).trim(), 1500);
        const row = this.db.get('SELECT id FROM memories WHERE fact=? AND project=? LIMIT 1', [clean, project ?? this.memoryProject()]);
        return Boolean(row);
    }
    updateMemory(id, fact) {
        const clean = (0, util_1.truncate)((0, redact_1.redact)(fact).trim(), 1500);
        if (!clean)
            throw new Error('memória vazia');
        const r = this.db.run('UPDATE memories SET fact=?, updated_at=? WHERE id=?', [clean, (0, util_1.nowIso)(), id]);
        if (r.changes > 0)
            (0, fts_1.syncMemoryFts)(this.db, id, clean);
        this.audit('memory.updated', { id, found: r.changes > 0 });
        return r.changes > 0;
    }
    auditRows(limit = 30) {
        return this.db.all('SELECT * FROM audit ORDER BY ts DESC LIMIT ?', [limit]);
    }
    exportMemories() {
        return this.db.all('SELECT id,project,scope,kind,fact,source,confidence,created_at,updated_at FROM memories ORDER BY project,scope,updated_at');
    }
    forgetMemory(id) {
        const r = this.db.run('DELETE FROM memories WHERE id=?', [id]);
        if (r.changes > 0)
            (0, fts_1.deleteMemoryFts)(this.db, id);
        this.audit('memory.deleted', { id, found: r.changes > 0 });
        return r.changes > 0;
    }
    archiveMemoryRow(row, reason) {
        const archiveId = (0, util_1.newId)('memarc');
        this.db.run('INSERT INTO memory_archive(archive_id,memory_id,project,scope,kind,fact,source,confidence,memory_created_at,memory_updated_at,archived_at,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', [
            archiveId, String(row.id), String(row.project), String(row.scope), String(row.kind), String(row.fact), String(row.source), String(row.confidence), String(row.created_at), String(row.updated_at), (0, util_1.nowIso)(), reason,
        ]);
        return archiveId;
    }
    compactMemories(project, pruneLowConfidenceDays = 0, apply = false) {
        const rows = project ? this.db.all('SELECT * FROM memories WHERE project=? ORDER BY updated_at DESC', [project]) : this.db.all('SELECT * FROM memories ORDER BY updated_at DESC');
        const normFact = (fact) => fact.toLowerCase().replace(/\s+/g, ' ').trim();
        const confidenceRank = { high: 3, medium: 2, low: 1 };
        const groups = new Map();
        for (const row of rows) {
            const key = `${row.project}|${row.scope}|${row.kind}|${normFact(String(row.fact || ''))}`;
            groups.set(key, [...(groups.get(key) || []), row]);
        }
        const duplicateIds = new Set();
        const duplicates = [];
        for (const group of groups.values()) {
            if (group.length < 2)
                continue;
            const sorted = [...group].sort((a, b) => (confidenceRank[String(b.confidence)] || 0) - (confidenceRank[String(a.confidence)] || 0)
                || String(b.updated_at).localeCompare(String(a.updated_at)));
            for (const loser of sorted.slice(1)) {
                duplicateIds.add(String(loser.id));
                duplicates.push(loser);
            }
        }
        const expired = [];
        if (pruneLowConfidenceDays > 0) {
            const cutoff = Date.now() - pruneLowConfidenceDays * 24 * 60 * 60 * 1000;
            for (const row of rows) {
                if (duplicateIds.has(String(row.id)))
                    continue;
                if (String(row.confidence) !== 'low')
                    continue;
                const updated = Date.parse(String(row.updated_at || ''));
                if (Number.isFinite(updated) && updated < cutoff)
                    expired.push(row);
            }
        }
        let archived = 0;
        if (apply) {
            this.db.transaction(() => {
                for (const row of [...duplicates, ...expired]) {
                    const id = String(row.id);
                    this.archiveMemoryRow(row, duplicateIds.has(id) ? 'compactacao-duplicada' : `compactacao-low-${pruneLowConfidenceDays}d`);
                    this.db.run('DELETE FROM memories WHERE id=?', [id]);
                    (0, fts_1.deleteMemoryFts)(this.db, id);
                    archived++;
                }
            });
            this.audit('memory.compacted', { archived, duplicates: duplicates.length, expired: expired.length, pruneLowConfidenceDays });
        }
        return { duplicates, expired, archived };
    }
    archivedMemories(limit = 30) {
        return this.db.all('SELECT * FROM memory_archive ORDER BY archived_at DESC LIMIT ?', [limit]);
    }
    restoreArchivedMemory(archiveId) {
        const row = this.db.get('SELECT * FROM memory_archive WHERE archive_id=?', [archiveId]);
        if (!row)
            throw new Error('memória arquivada não encontrada');
        const existing = this.db.get('SELECT id FROM memories WHERE id=?', [String(row.memory_id)]);
        if (existing)
            throw new Error('memória original já existe ativa; não vou duplicar');
        this.db.run('INSERT INTO memories(id,project,scope,kind,fact,source,confidence,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', [
            String(row.memory_id), String(row.project), String(row.scope), String(row.kind), String(row.fact), String(row.source), String(row.confidence), String(row.memory_created_at), String(row.memory_updated_at),
        ]);
        (0, fts_1.syncMemoryFts)(this.db, String(row.memory_id), String(row.fact));
        this.audit('memory.restored', { archiveId, memoryId: row.memory_id });
        return String(row.memory_id);
    }
    setSetting(key, value) {
        if (/token|secret|senha|password|apikey/i.test(key))
            throw new Error('segredos devem ficar no cofre, não em settings');
        this.db.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, (0, util_1.truncate)((0, redact_1.redact)(value), 1000)]);
    }
    getSetting(key) {
        const row = this.db.get('SELECT value FROM settings WHERE key=?', [key]);
        return row?.value;
    }
    saveGithubBackup(repo, filePath, branch, shaBefore, content) {
        if ((0, redact_1.redact)(content) !== content)
            throw new Error('backup GitHub recusado: conteúdo parece conter segredo');
        const id = (0, util_1.newId)('ghbak');
        this.db.run('INSERT INTO github_backups(id,repo,path,branch,sha_before,content_base64,created_at) VALUES(?,?,?,?,?,?,?)', [
            id, repo, filePath, branch, shaBefore || null, Buffer.from(content, 'utf8').toString('base64'), (0, util_1.nowIso)(),
        ]);
        this.audit('github.backup.created', { id, repo, path: filePath, branch, shaBefore });
        return id;
    }
    githubBackup(id) {
        const row = this.db.get('SELECT * FROM github_backups WHERE id=?', [id]);
        if (!row)
            return undefined;
        return {
            id: String(row.id), repo: String(row.repo), path: String(row.path), branch: String(row.branch), shaBefore: String(row.sha_before || ''),
            content: Buffer.from(String(row.content_base64), 'base64').toString('utf8'),
        };
    }
    githubBackups(repo, limit = 20) {
        if (repo)
            return this.db.all('SELECT id,repo,path,branch,sha_before,created_at FROM github_backups WHERE repo=? ORDER BY created_at DESC LIMIT ?', [repo, limit]);
        return this.db.all('SELECT id,repo,path,branch,sha_before,created_at FROM github_backups ORDER BY created_at DESC LIMIT ?', [limit]);
    }
    uncertainGithubEffect(taskId) {
        const row = this.db.get('SELECT effect_key FROM github_effects WHERE task_id=? AND receipt IS NULL LIMIT 1', [taskId]);
        return row ? String(row.effect_key) : undefined;
    }
    completedGithubEffects(taskId) {
        return this.db.all('SELECT receipt FROM github_effects WHERE task_id=? AND receipt IS NOT NULL ORDER BY rowid DESC LIMIT 8', [taskId])
            .reverse().map((row) => String(row.receipt));
    }
    recoverInterrupted() {
        this.db.run("UPDATE sessions SET status='interrupted', ended_at=? WHERE status='active'", [(0, util_1.nowIso)()]);
        const rows = this.db.all("SELECT steps.id, content_writes.* FROM steps LEFT JOIN content_writes ON step_id=steps.id WHERE status='running'");
        for (const row of rows) {
            const stepId = String(row.id);
            if (row.step_id) {
                let current;
                try {
                    const file = String(row.path);
                    if (node_fs_1.default.realpathSync(node_path_1.default.dirname(file)) === row.parent_realpath) {
                        const stat = node_fs_1.default.lstatSync(file, { throwIfNoEntry: false });
                        if (!stat)
                            current = null;
                        else if (stat.isFile())
                            current = (0, util_1.sha256)(node_fs_1.default.readFileSync(file));
                    }
                }
                catch { /* Não é seguro presumir que a edição não ocorreu. */ }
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
        for (const row of tasks)
            this.updateTask(String(row.id), 'failed', 'processo interrompido; revise os passos e retome manualmente');
        return rows.length;
    }
}
exports.Store = Store;
