import fs from 'node:fs';
import { ProjectIndexer, IndexStats } from './indexer';

export interface WatcherOptions {
  intervalMs?: number;
  debounceMs?: number;
  onScan?: (stats: IndexStats, mode: 'watch' | 'polling') => void;
  onError?: (error: unknown) => void;
}

export class ProjectWatcher {
  private watcher?: fs.FSWatcher;
  private timer?: NodeJS.Timeout;
  private debounce?: NodeJS.Timeout;
  private running = false;
  private scanning = false;
  mode: 'watch' | 'polling' | 'off' = 'off';

  constructor(private indexer: ProjectIndexer, private opts: WatcherOptions = {}) {}

  start(): 'watch' | 'polling' {
    if (this.running) return this.mode === 'off' ? 'polling' : this.mode;
    this.running = true;
    try {
      this.indexer.scan(false);
    } catch (err) {
      this.opts.onError?.(err);
    }
    try {
      this.watcher = fs.watch(this.indexer.workspace, { recursive: true }, () => this.schedule());
      this.watcher.on('error', () => this.startPolling());
      this.mode = 'watch';
    } catch {
      this.startPolling();
    }
    return this.mode === 'off' ? 'polling' : this.mode;
  }

  private startPolling(): void {
    if (!this.running) return;
    try { this.watcher?.close(); } catch { /* noop */ }
    this.watcher = undefined;
    if (this.timer) return;
    this.mode = 'polling';
    this.timer = setInterval(() => this.scanNow(), Math.max(250, this.opts.intervalMs || 2500));
    this.timer.unref?.();
  }

  private schedule(): void {
    if (!this.running || this.mode !== 'watch') return;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.scanNow(), Math.max(100, this.opts.debounceMs || 350));
    this.debounce.unref?.();
  }

  forcePolling(): void {
    this.startPolling();
  }

  scanNow(): IndexStats | undefined {
    if (!this.running || this.scanning) return undefined;
    this.scanning = true;
    try {
      const stats = this.indexer.scan(true);
      if (stats.indexed || stats.removed) this.opts.onScan?.(stats, this.mode === 'off' ? 'polling' : this.mode);
      return stats;
    } catch (err) {
      this.opts.onError?.(err);
      return undefined;
    } finally {
      this.scanning = false;
    }
  }

  stop(): void {
    this.running = false;
    if (this.debounce) clearTimeout(this.debounce);
    if (this.timer) clearInterval(this.timer);
    try { this.watcher?.close(); } catch { /* noop */ }
    this.watcher = undefined;
    this.timer = undefined;
    this.debounce = undefined;
    this.mode = 'off';
  }
}
