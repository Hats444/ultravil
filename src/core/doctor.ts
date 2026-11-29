import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { UltravilConfig } from './config';
import { formatBytes } from './util';

const tryCmd = (cmd: string, args: string[]): string => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout: 3000 }).trim().split('\n')[0];
  } catch {
    return 'ausente';
  }
};

export const doctor = (cfg: UltravilConfig, dbBackend: string): string => {
  const checks: string[] = [];
  checks.push(`node: ${process.version}`);
  checks.push(`plataforma: ${process.platform}/${process.arch}`);
  checks.push(`sqlite: ${dbBackend}`);
  checks.push(`workspace: ${cfg.workspace} (${fs.existsSync(cfg.workspace) ? 'ok' : 'ausente'})`);
  checks.push(`home: ${cfg.home} (${fs.existsSync(cfg.home) ? 'ok' : 'ausente'})`);
  checks.push(`git: ${tryCmd('git', ['--version'])}`);
  checks.push(`ripgrep: ${tryCmd('rg', ['--version'])}`);
  checks.push(`memória livre aproximada: ${formatBytes(os.freemem())}`);
  checks.push(`db gravável: ${fs.existsSync(path.dirname(cfg.dbFile)) ? 'ok' : 'ausente'}`);
  checks.push(`modo: ${cfg.mode}`);
  checks.push('termux: ' + (process.env.PREFIX?.includes('com.termux') ? 'detectado' : 'não detectado'));
  return checks.join('\n');
};
