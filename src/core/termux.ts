import { spawnSync } from 'node:child_process';
import { truncate } from './util';
import { redact as redactSecrets } from './redact';

const has = (cmd: string): boolean => {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8', timeout: 3000 });
  return !r.error && r.status === 0;
};

const run = (cmd: string, args: string[], input?: string): string => {
  if (!has(cmd)) throw new Error(`${cmd} indisponível; instale Termux:API no Android`);
  const r = spawnSync(cmd, args, { input, encoding: 'utf8', timeout: 10000, maxBuffer: 256 * 1024 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(truncate(redactSecrets(`${r.stdout || ''}${r.stderr || ''}`), 500));
  return truncate(redactSecrets(r.stdout || 'ok'), 1000);
};

export const termuxAvailable = (): boolean => has('termux-notification') || has('termux-clipboard-set');
export const clipboardSet = (text: string): string => { run('termux-clipboard-set', [], text); return 'copiado para a área de transferência'; };
export const clipboardGet = (): string => run('termux-clipboard-get', []);
export const notify = (title: string, content: string): string => { run('termux-notification', ['--title', title, '--content', content]); return 'notificação enviada'; };
export const share = (text: string, title = 'Ultravil'): string => { run('termux-share', ['--title', title], text); return 'compartilhamento aberto'; };
export const batteryStatus = (): string => run('termux-battery-status', []);
export const memoryInfo = (): string => {
  if (process.platform !== 'linux') return `memória do processo: ${Math.round(process.memoryUsage().rss / 1024 / 1024)} MiB`;
  try {
    const r = spawnSync('sh', ['-c', 'grep -E "MemTotal|MemAvailable" /proc/meminfo'], { encoding: 'utf8', timeout: 3000 });
    return truncate(redactSecrets(r.stdout || 'memória indisponível'), 400);
  } catch { return 'memória indisponível'; }
};
export const speak = (text: string): string => { run('termux-tts-speak', [], text); return 'voz reproduzida'; };
export const speechToText = (): string => run('termux-speech-to-text', []);
export const toast = (text: string): string => { run('termux-toast', [text]); return 'toast enviado'; };

export const batterySummary = (): { percentage?: number; plugged?: boolean; low: boolean; raw: string } => {
  try {
    const raw = batteryStatus();
    const data = JSON.parse(raw);
    const percentage = typeof data.percentage === 'number' ? data.percentage : undefined;
    const plugged = typeof data.plugged === 'string' ? data.plugged !== 'UNPLUGGED' : Boolean(data.plugged);
    return { percentage, plugged, low: percentage !== undefined && percentage <= 15 && !plugged, raw };
  } catch (err) {
    return { low: false, raw: err instanceof Error ? err.message : String(err) };
  }
};
