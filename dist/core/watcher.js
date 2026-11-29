"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProjectWatcher = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
class ProjectWatcher {
    indexer;
    opts;
    watcher;
    timer;
    debounce;
    running = false;
    scanning = false;
    mode = 'off';
    constructor(indexer, opts = {}) {
        this.indexer = indexer;
        this.opts = opts;
    }
    start() {
        if (this.running)
            return this.mode === 'off' ? 'polling' : this.mode;
        this.running = true;
        try {
            this.indexer.scan(false);
        }
        catch (err) {
            this.opts.onError?.(err);
        }
        try {
            this.watcher = node_fs_1.default.watch(this.indexer.workspace, { recursive: true }, () => this.schedule());
            this.watcher.on('error', () => this.startPolling());
            this.mode = 'watch';
        }
        catch {
            this.startPolling();
        }
        return this.mode === 'off' ? 'polling' : this.mode;
    }
    startPolling() {
        if (!this.running)
            return;
        try {
            this.watcher?.close();
        }
        catch { /* noop */ }
        this.watcher = undefined;
        if (this.timer)
            return;
        this.mode = 'polling';
        this.timer = setInterval(() => this.scanNow(), Math.max(250, this.opts.intervalMs || 2500));
        this.timer.unref?.();
    }
    schedule() {
        if (!this.running || this.mode !== 'watch')
            return;
        if (this.debounce)
            clearTimeout(this.debounce);
        this.debounce = setTimeout(() => this.scanNow(), Math.max(100, this.opts.debounceMs || 350));
        this.debounce.unref?.();
    }
    forcePolling() {
        this.startPolling();
    }
    scanNow() {
        if (!this.running || this.scanning)
            return undefined;
        this.scanning = true;
        try {
            const stats = this.indexer.scan(true);
            if (stats.indexed || stats.removed)
                this.opts.onScan?.(stats, this.mode === 'off' ? 'polling' : this.mode);
            return stats;
        }
        catch (err) {
            this.opts.onError?.(err);
            return undefined;
        }
        finally {
            this.scanning = false;
        }
    }
    stop() {
        this.running = false;
        if (this.debounce)
            clearTimeout(this.debounce);
        if (this.timer)
            clearInterval(this.timer);
        try {
            this.watcher?.close();
        }
        catch { /* noop */ }
        this.watcher = undefined;
        this.timer = undefined;
        this.debounce = undefined;
        this.mode = 'off';
    }
}
exports.ProjectWatcher = ProjectWatcher;
