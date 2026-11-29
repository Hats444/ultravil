"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TaskQueue = void 0;
const redact_1 = require("./redact");
const util_1 = require("./util");
class TaskQueue {
    db;
    constructor(db) {
        this.db = db;
    }
    enqueue(payload) {
        const id = (0, util_1.newId)('queue');
        const now = (0, util_1.nowIso)();
        this.db.run('INSERT INTO queue(id,payload_redacted,status,created_at,updated_at) VALUES(?,?,?,?,?)', [
            id, (0, util_1.truncate)((0, redact_1.redact)(payload), 2000), 'pending', now, now,
        ]);
        return id;
    }
    list(limit = 30) {
        return this.db.all('SELECT * FROM queue ORDER BY created_at DESC LIMIT ?', [limit]);
    }
    get(id) {
        return this.db.get('SELECT * FROM queue WHERE id=?', [id]);
    }
    set(id, status, result) {
        try {
            this.db.run('UPDATE queue SET status=?, result_redacted=?, updated_at=? WHERE id=?', [status, result ? (0, util_1.truncate)((0, redact_1.redact)(result), 1800) : null, (0, util_1.nowIso)(), id]);
        }
        catch {
            this.db.run('UPDATE queue SET status=?, updated_at=? WHERE id=?', [status, (0, util_1.nowIso)(), id]);
        }
    }
    pause(id) {
        const row = this.get(id);
        if (!row || !['pending', 'running'].includes(String(row.status)))
            return false;
        this.set(id, 'paused');
        return true;
    }
    resume(id) {
        const row = this.get(id);
        if (!row || String(row.status) !== 'paused')
            return false;
        this.set(id, 'pending');
        return true;
    }
    cancel(id) {
        const row = this.get(id);
        if (!row || ['completed', 'failed', 'cancelled'].includes(String(row.status)))
            return false;
        this.set(id, 'cancelled', 'cancelado pelo usuário');
        return true;
    }
    nextPending() {
        return this.db.get("SELECT * FROM queue WHERE status='pending' ORDER BY created_at LIMIT 1");
    }
    async runNext(runner) {
        const row = this.nextPending();
        if (!row)
            return undefined;
        const id = String(row.id);
        const payload = String(row.payload_redacted || '');
        this.set(id, 'running');
        try {
            const output = await runner(payload);
            this.set(id, 'completed', output);
            return { id, ok: true, output };
        }
        catch (err) {
            const output = err instanceof Error ? err.message : String(err);
            this.set(id, 'failed', output);
            return { id, ok: false, output };
        }
    }
    async runAll(runner, onItem, maxItems = 20) {
        let count = 0;
        while (count < maxItems) {
            const item = await this.runNext(runner);
            if (!item)
                break;
            count++;
            onItem?.(item);
        }
        return count;
    }
}
exports.TaskQueue = TaskQueue;
