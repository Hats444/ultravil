"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Checkpoints = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const redact_1 = require("./redact");
const util_1 = require("./util");
const node_child_process_1 = require("node:child_process");
const state_cipher_1 = require("./state-cipher");
class Checkpoints {
    db;
    backupDir;
    passphrase;
    constructor(db, backupDir, passphrase) {
        this.db = db;
        this.backupDir = backupDir;
        this.passphrase = passphrase;
    }
    protect(absPath, taskId) {
        const id = (0, util_1.newId)('ckpt');
        const existed = node_fs_1.default.existsSync(absPath);
        const relKey = Buffer.from(absPath).toString('base64url');
        const target = node_path_1.default.join(this.backupDir, id, relKey);
        let before;
        if (existed) {
            (0, util_1.ensureDir)(node_path_1.default.dirname(target));
            const data = node_fs_1.default.readFileSync(absPath);
            const file = this.passphrase === undefined ? data : new state_cipher_1.StateCipher(this.passphrase, `checkpoint:${id}`).seal(data);
            node_fs_1.default.writeFileSync(target, file, { mode: 0o600, flag: 'wx' });
            before = (0, util_1.sha256)(data);
        }
        this.db.run('INSERT INTO checkpoints(id,task_id,path,backup_path,existed,sha256_before,created_at) VALUES(?,?,?,?,?,?,?)', [
            id, taskId ?? null, absPath, existed ? target : null, existed ? 1 : 0, before ?? null, (0, util_1.nowIso)(),
        ]);
        return id;
    }
    get(id) {
        return this.db.get('SELECT * FROM checkpoints WHERE id=?', [id]);
    }
    latest(limit = 10) {
        return this.db.all('SELECT * FROM checkpoints ORDER BY created_at DESC LIMIT ?', [limit]);
    }
    latestForPath(absPath) {
        return this.db.get('SELECT * FROM checkpoints WHERE path=? ORDER BY created_at DESC LIMIT 1', [absPath]);
    }
    readBackup(id, file, expectedHash) {
        const data = node_fs_1.default.readFileSync(file);
        let plain = data;
        if ((0, state_cipher_1.isSealedState)(data)) {
            if (this.passphrase === undefined)
                throw new Error('checkpoint criptografado; forneça ULTRAVIL_STATE_PASSWORD');
            plain = state_cipher_1.StateCipher.forFile(this.passphrase, `checkpoint:${id}`, data).open(data);
        }
        if (typeof expectedHash === 'string' && (0, util_1.sha256)(plain) !== expectedHash)
            throw new Error('checkpoint não corresponde ao hash armazenado');
        return plain;
    }
    restore(id) {
        const row = this.get(id);
        if (!row)
            throw new Error(`checkpoint não encontrado: ${id}`);
        if (row.restored_at)
            throw new Error(`checkpoint já restaurado em ${row.restored_at}`);
        const absPath = String(row.path);
        if (Number(row.existed) === 1) {
            if (!row.backup_path || !node_fs_1.default.existsSync(String(row.backup_path)))
                throw new Error('backup do checkpoint não existe mais');
            (0, util_1.ensureDir)(node_path_1.default.dirname(absPath));
            node_fs_1.default.writeFileSync(absPath, this.readBackup(id, String(row.backup_path), row.sha256_before));
        }
        else if (node_fs_1.default.existsSync(absPath)) {
            node_fs_1.default.unlinkSync(absPath);
        }
        this.db.run('UPDATE checkpoints SET restored_at=? WHERE id=?', [(0, util_1.nowIso)(), id]);
        return `checkpoint restaurado: ${id}`;
    }
    diff(id, maxChars = 5000) {
        const row = this.get(id);
        if (!row)
            throw new Error(`checkpoint não encontrado: ${id}`);
        const absPath = String(row.path);
        if (Number(row.existed) === 0) {
            if (!node_fs_1.default.existsSync(absPath))
                return 'sem diff: arquivo criado pelo checkpoint já foi removido';
            return (0, util_1.truncate)(`arquivo novo desde o checkpoint:\n${absPath}`, maxChars);
        }
        if (!row.backup_path || !node_fs_1.default.existsSync(String(row.backup_path)))
            throw new Error('backup do checkpoint não existe mais');
        if (!node_fs_1.default.existsSync(absPath))
            return `arquivo ausente agora; backup existe em ${row.backup_path}`;
        const r = (0, node_child_process_1.spawnSync)('git', ['diff', '--no-index', '--minimal', '--', '-', absPath], { encoding: 'utf8', input: this.readBackup(id, String(row.backup_path), row.sha256_before) });
        const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
        if (!out)
            return 'sem diff: conteúdo igual ao checkpoint';
        return (0, util_1.truncate)((0, redact_1.redact)(out), maxChars);
    }
}
exports.Checkpoints = Checkpoints;
