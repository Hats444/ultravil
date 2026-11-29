import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const nowIso = (): string => new Date().toISOString();

export const newId = (prefix: string): string => `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;

export const ensureDir = (dir: string): void => {
  fs.mkdirSync(dir, { recursive: true });
};

export const sha256 = (data: string | Buffer): string => crypto.createHash('sha256').update(data).digest('hex');

export const expandHome = (input: string): string => {
  if (input === '~') return os.homedir();
  if (input.startsWith('~/')) return path.join(os.homedir(), input.slice(2));
  return input;
};

export const resolvePath = (base: string, input: string): string => path.resolve(base, expandHome(input));

export const isInside = (base: string, target: string): boolean => {
  const rel = path.relative(path.resolve(base), path.resolve(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

export const truncate = (text: string, max = 4000): string => {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n… [truncado: ${text.length - max} caracteres omitidos]`;
};

export const oneLine = (text: string, max = 160): string => truncate(text.replace(/\s+/g, ' ').trim(), max).replace(/\n/g, ' ');

export const readJson = <T>(file: string, fallback: T): T => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
};

export const writeJsonAtomic = (file: string, value: unknown): void => {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
};

export const parseKeyValueFile = (file: string): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!fs.existsSync(file)) return out;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[k] = v;
  }
  return out;
};

export const formatBytes = (n: number): string => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${(n / 1024 / 1024).toFixed(1)} MiB`;
};

export const stripAnsi = (s: string): string => s.replace(/\u001b\[[0-9;]*m/g, '');

export const visibleWidth = (s: string): number => stripAnsi(s).length;

export const randomToken = (): string => crypto.randomBytes(12).toString('base64url');
