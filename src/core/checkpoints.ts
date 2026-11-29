import fs from 'node:fs';
import path from 'node:path';
import { Database, Row } from './db';
import { redact } from './redact';
import { ensureDir, newId, nowIso, sha256, truncate } from './util';
import { spawnSync } from 'node:child_process';
import { isSealedState, StateCipher } from './state-cipher';

export class Checkpoints {
  constructor(private db: Database, private backupDir: string, private passphrase?: string) {}

  protect(absPath: string, taskId?: string): string {
    const id = newId('ckpt');
    const existed = fs.existsSync(absPath);
    const relKey = Buffer.from(absPath).toString('base64url');
    const target = path.join(this.backupDir, id, relKey);
    let before: string | undefined;
    if (existed) {
      ensureDir(path.dirname(target));
      const data = fs.readFileSync(absPath);
      const file = this.passphrase === undefined ? data : new StateCipher(this.passphrase, `checkpoint:${id}`).seal(data);
      fs.writeFileSync(target, file, { mode: 0o600, flag: 'wx' });
      before = sha256(data);
    }
    this.db.run('INSERT INTO checkpoints(id,task_id,path,backup_path,existed,sha256_before,created_at) VALUES(?,?,?,?,?,?,?)', [
      id, taskId ?? null, absPath, existed ? target : null, existed ? 1 : 0, before ?? null, nowIso(),
    ]);
    return id;
  }

  get(id: string): Row | undefined {
    return this.db.get('SELECT * FROM checkpoints WHERE id=?', [id]);
  }

  latest(limit = 10): Row[] {
    return this.db.all('SELECT * FROM checkpoints ORDER BY created_at DESC LIMIT ?', [limit]);
  }

  latestForPath(absPath: string): Row | undefined {
    return this.db.get('SELECT * FROM checkpoints WHERE path=? ORDER BY created_at DESC LIMIT 1', [absPath]);
  }

  private readBackup(id: string, file: string, expectedHash: unknown): Buffer {
    const data = fs.readFileSync(file);
    let plain: Buffer = data;
    if (isSealedState(data)) {
      if (this.passphrase === undefined) throw new Error('checkpoint criptografado; forneça ULTRAVIL_STATE_PASSWORD');
      plain = StateCipher.forFile(this.passphrase, `checkpoint:${id}`, data).open(data);
    }
    if (typeof expectedHash === 'string' && sha256(plain) !== expectedHash) throw new Error('checkpoint não corresponde ao hash armazenado');
    return plain;
  }

  restore(id: string): string {
    const row = this.get(id);
    if (!row) throw new Error(`checkpoint não encontrado: ${id}`);
    if (row.restored_at) throw new Error(`checkpoint já restaurado em ${row.restored_at}`);
    const absPath = String(row.path);
    if (Number(row.existed) === 1) {
      if (!row.backup_path || !fs.existsSync(String(row.backup_path))) throw new Error('backup do checkpoint não existe mais');
      ensureDir(path.dirname(absPath));
      fs.writeFileSync(absPath, this.readBackup(id, String(row.backup_path), row.sha256_before));
    } else if (fs.existsSync(absPath)) {
      fs.unlinkSync(absPath);
    }
    this.db.run('UPDATE checkpoints SET restored_at=? WHERE id=?', [nowIso(), id]);
    return `checkpoint restaurado: ${id}`;
  }

  diff(id: string, maxChars = 5000): string {
    const row = this.get(id);
    if (!row) throw new Error(`checkpoint não encontrado: ${id}`);
    const absPath = String(row.path);
    if (Number(row.existed) === 0) {
      if (!fs.existsSync(absPath)) return 'sem diff: arquivo criado pelo checkpoint já foi removido';
      return truncate(`arquivo novo desde o checkpoint:\n${absPath}`, maxChars);
    }
    if (!row.backup_path || !fs.existsSync(String(row.backup_path))) throw new Error('backup do checkpoint não existe mais');
    if (!fs.existsSync(absPath)) return `arquivo ausente agora; backup existe em ${row.backup_path}`;
    const r = spawnSync('git', ['diff', '--no-index', '--minimal', '--', '-', absPath], { encoding: 'utf8', input: this.readBackup(id, String(row.backup_path), row.sha256_before) });
    const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
    if (!out) return 'sem diff: conteúdo igual ao checkpoint';
    return truncate(redact(out), maxChars);
  }
}
