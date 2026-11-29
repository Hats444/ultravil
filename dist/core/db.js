"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.migrate = exports.encryptExistingDatabase = exports.openDatabase = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = require("node:crypto");
const util_1 = require("./util");
const state_cipher_1 = require("./state-cipher");
class NativeSqlite {
    backend = 'node:sqlite';
    db;
    constructor(file) {
        (0, util_1.ensureDir)(node_path_1.default.dirname(file));
        const mod = require('node:sqlite');
        this.db = new mod.DatabaseSync(file);
        this.db.exec('PRAGMA journal_mode=WAL');
        this.db.exec('PRAGMA foreign_keys=ON');
        this.db.exec('PRAGMA busy_timeout=5000');
    }
    exec(sql) {
        this.db.exec(sql);
    }
    run(sql, params = []) {
        const r = this.db.prepare(sql).run(...params);
        return { changes: Number(r.changes ?? 0), lastInsertRowid: Number(r.lastInsertRowid ?? 0) };
    }
    get(sql, params = []) {
        return this.db.prepare(sql).get(...params);
    }
    all(sql, params = []) {
        return this.db.prepare(sql).all(...params);
    }
    transaction(fn) {
        this.exec('BEGIN IMMEDIATE');
        try {
            const out = fn();
            this.exec('COMMIT');
            return out;
        }
        catch (err) {
            try {
                this.exec('ROLLBACK');
            }
            catch { /* noop */ }
            throw err;
        }
    }
    close() {
        this.db.close();
    }
}
class SqlJsDatabase {
    cipher;
    backend = 'sql.js-wasm';
    db;
    file;
    dirty = false;
    inTransaction = false;
    constructor(file, db, cipher) {
        this.cipher = cipher;
        this.file = file;
        this.db = db;
        this.exec('PRAGMA foreign_keys=ON');
        this.exec('PRAGMA busy_timeout=5000');
    }
    static async create(file, passphrase) {
        (0, util_1.ensureDir)(node_path_1.default.dirname(file));
        const initSqlJs = require('sql.js');
        const wasm = require.resolve('sql.js/dist/sql-wasm.wasm');
        const SQL = await initSqlJs({ locateFile: () => wasm });
        let bytes = node_fs_1.default.existsSync(file) ? node_fs_1.default.readFileSync(file) : undefined;
        let cipher;
        if (passphrase !== undefined) {
            if (bytes && !(0, state_cipher_1.isSealedState)(bytes))
                throw new Error('banco já existe sem criptografia; use ultravil estado cifrar ou um ULTRAVIL_HOME novo');
            cipher = bytes ? state_cipher_1.StateCipher.forFile(passphrase, 'sqlite', bytes) : new state_cipher_1.StateCipher(passphrase, 'sqlite');
            if (bytes)
                bytes = cipher.open(bytes);
        }
        return new SqlJsDatabase(file, new SQL.Database(bytes), cipher);
    }
    persist() {
        if (!this.dirty || this.inTransaction)
            return;
        const data = this.db.export();
        const tmp = `${this.file}.tmp-${process.pid}-${(0, node_crypto_1.randomUUID)()}`;
        try {
            node_fs_1.default.writeFileSync(tmp, this.cipher ? this.cipher.seal(data) : data, { flag: 'wx', mode: 0o600 });
            node_fs_1.default.renameSync(tmp, this.file);
        }
        finally {
            node_fs_1.default.rmSync(tmp, { force: true });
        }
        this.dirty = false;
    }
    exec(sql) {
        this.db.exec(sql);
        if (/^\s*(insert|update|delete|create|drop|alter|pragma\s+journal_mode)/i.test(sql))
            this.dirty = true;
        this.persist();
    }
    run(sql, params = []) {
        const before = this.scalar('SELECT total_changes()');
        this.db.run(sql, params);
        const id = this.scalar('SELECT last_insert_rowid()');
        const after = this.scalar('SELECT total_changes()');
        this.dirty = true;
        this.persist();
        return { changes: Math.max(0, after - before), lastInsertRowid: id };
    }
    scalar(sql, params = []) {
        const row = this.get(sql, params);
        return row ? Object.values(row)[0] : undefined;
    }
    get(sql, params = []) {
        const stmt = this.db.prepare(sql);
        try {
            stmt.bind(params);
            if (!stmt.step())
                return undefined;
            return stmt.getAsObject();
        }
        finally {
            stmt.free();
        }
    }
    all(sql, params = []) {
        const stmt = this.db.prepare(sql);
        const out = [];
        try {
            stmt.bind(params);
            while (stmt.step())
                out.push(stmt.getAsObject());
            return out;
        }
        finally {
            stmt.free();
        }
    }
    transaction(fn) {
        this.db.exec('BEGIN IMMEDIATE');
        const wasDirty = this.dirty;
        this.inTransaction = true;
        let out;
        try {
            out = fn();
            this.db.exec('COMMIT');
        }
        catch (err) {
            try {
                this.db.exec('ROLLBACK');
            }
            catch { /* noop */ }
            this.dirty = wasDirty;
            throw err;
        }
        finally {
            this.inTransaction = false;
        }
        this.dirty = true;
        this.persist();
        return out;
    }
    close() {
        this.persist();
        this.db.close();
    }
}
const openDatabase = async (file, passphrase) => {
    if (passphrase !== undefined)
        return SqlJsDatabase.create(file, passphrase);
    if (node_fs_1.default.existsSync(file)) {
        const head = Buffer.alloc(32);
        const fd = node_fs_1.default.openSync(file, 'r');
        try {
            node_fs_1.default.readSync(fd, head);
        }
        finally {
            node_fs_1.default.closeSync(fd);
        }
        if ((0, state_cipher_1.isSealedState)(head))
            throw new Error('banco criptografado; forneça ULTRAVIL_STATE_PASSWORD');
    }
    try {
        return new NativeSqlite(file);
    }
    catch {
        return SqlJsDatabase.create(file);
    }
};
exports.openDatabase = openDatabase;
const encryptExistingDatabase = async (file, passphrase) => {
    const cipher = new state_cipher_1.StateCipher(passphrase, 'sqlite');
    if (!node_fs_1.default.lstatSync(file).isFile())
        throw new Error('banco local inválido ou symlink');
    const assertNoJournal = () => {
        if (['-wal', '-shm', '-journal'].some((suffix) => node_fs_1.default.lstatSync(file + suffix, { throwIfNoEntry: false }))) {
            throw new Error('banco com journal SQLite ativo ou pendente; feche outros processos e abra/feche o banco sem senha antes de migrar');
        }
    };
    assertNoJournal();
    const bytes = node_fs_1.default.readFileSync(file);
    if ((0, state_cipher_1.isSealedState)(bytes))
        throw new Error('banco já criptografado');
    if (!bytes.subarray(0, 16).equals(Buffer.from('SQLite format 3\0')))
        throw new Error('arquivo não é um banco SQLite');
    const db = await SqlJsDatabase.create(file);
    try {
        if (db.get('PRAGMA integrity_check')?.integrity_check !== 'ok')
            throw new Error('banco SQLite não passou na verificação de integridade');
    }
    finally {
        db.close();
    }
    const sealed = cipher.seal(bytes);
    const backup = `${file}.before-encryption-${(0, node_crypto_1.randomUUID)()}.sealed`;
    const tmp = `${backup}.tmp`;
    const write = (target) => {
        const fd = node_fs_1.default.openSync(target, 'wx', 0o600);
        try {
            node_fs_1.default.writeFileSync(fd, sealed);
            node_fs_1.default.fsyncSync(fd);
        }
        finally {
            node_fs_1.default.closeSync(fd);
        }
    };
    try {
        assertNoJournal();
        if (!node_fs_1.default.readFileSync(file).equals(bytes))
            throw new Error('banco mudou durante a verificação; tente novamente com outros processos fechados');
        write(backup);
        write(tmp);
        node_fs_1.default.renameSync(tmp, file);
    }
    finally {
        node_fs_1.default.rmSync(tmp, { force: true });
    }
    return backup;
};
exports.encryptExistingDatabase = encryptExistingDatabase;
const migrate = (db) => {
    db.exec(`
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','running','waiting_confirmation','completed','failed','cancelled')),
  mode TEXT NOT NULL,
  workspace TEXT NOT NULL,
  current_step INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS steps (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  tool TEXT NOT NULL,
  input_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('planned','running','completed','failed','skipped')),
  result_redacted TEXT,
  error_redacted TEXT,
  started_at TEXT,
  finished_at TEXT,
  UNIQUE(task_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_steps_task ON steps(task_id, seq);
CREATE TABLE IF NOT EXISTS content_writes (
  step_id TEXT PRIMARY KEY REFERENCES steps(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  parent_realpath TEXT NOT NULL,
  sha_before TEXT,
  sha_after TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  checkpoint_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'project',
  kind TEXT NOT NULL DEFAULT 'fact',
  fact TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'user',
  confidence TEXT NOT NULL DEFAULT 'medium',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memories_project ON memories(project, updated_at);
CREATE TABLE IF NOT EXISTS memory_archive (
  archive_id TEXT PRIMARY KEY,
  memory_id TEXT NOT NULL,
  project TEXT NOT NULL,
  scope TEXT NOT NULL,
  kind TEXT NOT NULL,
  fact TEXT NOT NULL,
  source TEXT NOT NULL,
  confidence TEXT NOT NULL,
  memory_created_at TEXT NOT NULL,
  memory_updated_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  reason TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memory_archive ON memory_archive(archived_at DESC);
CREATE TABLE IF NOT EXISTS checkpoints (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  path TEXT NOT NULL,
  backup_path TEXT,
  existed INTEGER NOT NULL,
  sha256_before TEXT,
  created_at TEXT NOT NULL,
  restored_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_checkpoints_created ON checkpoints(created_at DESC);
CREATE TABLE IF NOT EXISTS audit (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  event TEXT NOT NULL,
  data_redacted TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit(ts DESC);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS queue (
  id TEXT PRIMARY KEY,
  payload_redacted TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  workspace TEXT NOT NULL,
  pid INTEGER NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','ended','interrupted')),
  started_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started_at DESC);
CREATE TABLE IF NOT EXISTS route_metrics (
  route_id TEXT NOT NULL,
  task_class TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 0,
  fail INTEGER NOT NULL DEFAULT 0,
  consecutive_fail INTEGER NOT NULL DEFAULT 0,
  p50_ms INTEGER,
  p95_ms INTEGER,
  cooldown_until TEXT,
  last_error_redacted TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(route_id, task_class)
);
CREATE TABLE IF NOT EXISTS cache_entries (
  key TEXT PRIMARY KEY,
  value_redacted TEXT NOT NULL,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS index_entries (
  path TEXT PRIMARY KEY,
  mtime_ms INTEGER NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT,
  summary TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS index_symbols (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  symbol TEXT NOT NULL,
  kind TEXT NOT NULL,
  line INTEGER NOT NULL,
  signature TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_index_symbols_path ON index_symbols(path, line);
CREATE INDEX IF NOT EXISTS idx_index_symbols_symbol ON index_symbols(symbol);
CREATE TABLE IF NOT EXISTS watch_events (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  event TEXT NOT NULL,
  sha256 TEXT,
  created_at TEXT NOT NULL,
  consumed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_watch_events_created ON watch_events(created_at DESC);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  task_id TEXT,
  role TEXT NOT NULL CHECK(role IN ('system','user','assistant','tool')),
  content_redacted TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);
CREATE TABLE IF NOT EXISTS route_settings (
  route_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  weights_json TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS route_usage (
  id TEXT PRIMARY KEY,
  route_id TEXT NOT NULL,
  task_class TEXT NOT NULL,
  input_chars INTEGER NOT NULL DEFAULT 0,
  output_chars INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  success INTEGER NOT NULL DEFAULT 0,
  error_redacted TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_route_usage_route ON route_usage(route_id, created_at DESC);
CREATE TABLE IF NOT EXISTS github_effects (
  effect_key TEXT PRIMARY KEY,
  task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  receipt TEXT
);
CREATE TABLE IF NOT EXISTS github_backups (
  id TEXT PRIMARY KEY,
  repo TEXT NOT NULL,
  path TEXT NOT NULL,
  branch TEXT NOT NULL,
  sha_before TEXT,
  content_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_github_backups_repo ON github_backups(repo, path, created_at DESC);
`);
    try {
        db.exec('ALTER TABLE queue ADD COLUMN result_redacted TEXT');
    }
    catch { /* coluna já existe */ }
    try {
        db.exec(`
CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(id UNINDEXED, fact, tokenize='unicode61');
CREATE VIRTUAL TABLE IF NOT EXISTS index_fts USING fts5(path UNINDEXED, text, tokenize='unicode61');
DELETE FROM memory_fts;
INSERT INTO memory_fts(id,fact) SELECT id,fact FROM memories;
DELETE FROM index_fts;
INSERT INTO index_fts(path,text)
SELECT e.path, e.path || ' ' || COALESCE(e.summary,'') || ' ' || COALESCE(GROUP_CONCAT(s.symbol || ' ' || COALESCE(s.signature,''), ' '), '')
FROM index_entries e LEFT JOIN index_symbols s ON s.path=e.path
GROUP BY e.path;
`);
        db.run('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)', ['fts5_available', '1']);
    }
    catch {
        try {
            db.run('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)', ['fts5_available', '0']);
        }
        catch { /* backend mínimo */ }
    }
    db.run('INSERT OR IGNORE INTO meta(key,value) VALUES(?,?)', ['schema_version', '1']);
};
exports.migrate = migrate;
