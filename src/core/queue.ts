import { Database, Row } from './db';
import { redact } from './redact';
import { newId, nowIso, truncate } from './util';

export type QueueStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';

export class TaskQueue {
  constructor(private db: Database) {}

  enqueue(payload: string): string {
    const id = newId('queue');
    const now = nowIso();
    this.db.run('INSERT INTO queue(id,payload_redacted,status,created_at,updated_at) VALUES(?,?,?,?,?)', [
      id, truncate(redact(payload), 2000), 'pending', now, now,
    ]);
    return id;
  }

  list(limit = 30): Row[] {
    return this.db.all('SELECT * FROM queue ORDER BY created_at DESC LIMIT ?', [limit]);
  }

  get(id: string): Row | undefined {
    return this.db.get('SELECT * FROM queue WHERE id=?', [id]);
  }

  private set(id: string, status: QueueStatus, result?: string): void {
    try {
      this.db.run('UPDATE queue SET status=?, result_redacted=?, updated_at=? WHERE id=?', [status, result ? truncate(redact(result), 1800) : null, nowIso(), id]);
    } catch {
      this.db.run('UPDATE queue SET status=?, updated_at=? WHERE id=?', [status, nowIso(), id]);
    }
  }

  pause(id: string): boolean {
    const row = this.get(id);
    if (!row || !['pending', 'running'].includes(String(row.status))) return false;
    this.set(id, 'paused');
    return true;
  }

  resume(id: string): boolean {
    const row = this.get(id);
    if (!row || String(row.status) !== 'paused') return false;
    this.set(id, 'pending');
    return true;
  }

  cancel(id: string): boolean {
    const row = this.get(id);
    if (!row || ['completed', 'failed', 'cancelled'].includes(String(row.status))) return false;
    this.set(id, 'cancelled', 'cancelado pelo usuário');
    return true;
  }

  nextPending(): Row | undefined {
    return this.db.get("SELECT * FROM queue WHERE status='pending' ORDER BY created_at LIMIT 1");
  }

  async runNext(runner: (payload: string) => Promise<string>): Promise<{ id: string; ok: boolean; output: string } | undefined> {
    const row = this.nextPending();
    if (!row) return undefined;
    const id = String(row.id);
    const payload = String(row.payload_redacted || '');
    this.set(id, 'running');
    try {
      const output = await runner(payload);
      this.set(id, 'completed', output);
      return { id, ok: true, output };
    } catch (err) {
      const output = err instanceof Error ? err.message : String(err);
      this.set(id, 'failed', output);
      return { id, ok: false, output };
    }
  }

  async runAll(runner: (payload: string) => Promise<string>, onItem?: (item: { id: string; ok: boolean; output: string }) => void, maxItems = 20): Promise<number> {
    let count = 0;
    while (count < maxItems) {
      const item = await this.runNext(runner);
      if (!item) break;
      count++;
      onItem?.(item);
    }
    return count;
  }
}
