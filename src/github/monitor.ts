import { GitHubClient } from './client';

export interface PrMonitorEvent {
  key: string;
  message: string;
  final: boolean;
}

type Listener = (event: PrMonitorEvent) => void;

const keyOf = (repo: string, number: number): string => `${repo}#${number}`;

export class PrMonitor {
  private targets = new Map<string, { repo: string; number: number; signature?: string }>();
  private timer?: NodeJS.Timeout;
  private polling = false;

  constructor(private github: GitHubClient, private listener: Listener, private intervalMs = 15000) {}

  add(repo: string, number: number): string {
    if (!Number.isInteger(number) || number <= 0) throw new Error('número de PR inválido');
    const key = keyOf(repo, number);
    this.targets.set(key, { repo, number, ...this.targets.get(key) });
    this.start();
    return key;
  }

  remove(key: string): boolean {
    const ok = this.targets.delete(key);
    if (!this.targets.size) this.stop();
    return ok;
  }

  list(): string[] {
    return [...this.targets.keys()];
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.pollOnce(), Math.max(3000, this.intervalMs));
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async pollOnce(): Promise<PrMonitorEvent[]> {
    if (this.polling) return [];
    this.polling = true;
    const events: PrMonitorEvent[] = [];
    try {
      for (const [key, target] of [...this.targets]) {
        try {
          const pr = await this.github.pull(target.repo, target.number);
          const runs = await this.github.workflowRuns(target.repo, 10).catch(() => []);
          const run = runs.find((r: any) => r.head_branch === pr.head?.ref) || runs[0];
          const prPart = `PR ${pr.state}${pr.merged ? '/merged' : ''}${pr.draft ? '/draft' : ''}`;
          const ciPart = run ? `CI ${run.status}/${run.conclusion || '-'}` : 'CI sem execução';
          const signature = `${prPart}|${ciPart}|${run?.id || 0}`;
          const final = pr.state !== 'open' || pr.merged === true || (run?.status === 'completed' && Boolean(run?.conclusion));
          if (target.signature && target.signature !== signature) {
            const event = { key, message: `${key}: ${prPart}; ${ciPart}`, final };
            events.push(event);
            this.listener(event);
          }
          target.signature = signature;
          if (pr.state !== 'open' || pr.merged === true) this.targets.delete(key);
        } catch (err) {
          const event = { key, message: `${key}: erro ao monitorar — ${err instanceof Error ? err.message : String(err)}`, final: false };
          events.push(event);
          this.listener(event);
        }
      }
    } finally {
      this.polling = false;
    }
    if (!this.targets.size) this.stop();
    return events;
  }
}
