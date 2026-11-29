import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureDir, expandHome, parseKeyValueFile } from './util';

export type Mode = 'plan' | 'ask' | 'auto';

export interface UltravilConfig {
  workspace: string;
  home: string;
  dbFile: string;
  backupDir: string;
  configFile: string;
  mode: Mode;
  allowOutsideWorkspace: boolean;
  maxOutputChars: number;
  maxReadChars: number;
  shellTimeoutMs: number;
  color: boolean;
}

const validMode = (v: string | undefined): Mode => (v === 'plan' || v === 'ask' || v === 'auto' ? v : 'ask');
const bool = (v: string | undefined, fallback = false): boolean => (v == null ? fallback : /^(1|true|sim|yes|on)$/i.test(v));
const num = (v: string | undefined, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const loadConfig = (cwd = process.cwd(), env: NodeJS.ProcessEnv = process.env): UltravilConfig => {
  const workspace = path.resolve(expandHome(env.ULTRAVIL_WORKSPACE || cwd));
  const envFile = path.join(workspace, '.env');
  const envValues = parseKeyValueFile(envFile);
  const pick = (key: string): string | undefined => env[key] ?? envValues[key];

  const home = path.resolve(expandHome(pick('ULTRAVIL_HOME') || path.join(os.homedir(), '.ultravil')));
  const localConf = parseKeyValueFile(path.join(workspace, '.ultravil.conf'));
  const globalConf = parseKeyValueFile(path.join(home, 'ultravil.conf'));
  const conf = { ...globalConf, ...localConf };
  const get = (key: string): string | undefined => env[key] ?? conf[key] ?? envValues[key];

  const cfg: UltravilConfig = {
    workspace,
    home,
    dbFile: path.join(home, 'ultravil.db'),
    backupDir: path.join(home, 'backups'),
    configFile: path.join(home, 'ultravil.conf'),
    mode: validMode(get('ULTRAVIL_MODE')),
    allowOutsideWorkspace: bool(get('ULTRAVIL_ALLOW_OUTSIDE'), false),
    maxOutputChars: num(get('ULTRAVIL_MAX_OUTPUT_CHARS'), 5000),
    maxReadChars: num(get('ULTRAVIL_MAX_READ_CHARS'), 12000),
    shellTimeoutMs: num(get('ULTRAVIL_SHELL_TIMEOUT_MS'), 20000),
    color: !env.NO_COLOR && env.ULTRAVIL_NO_COLOR !== '1',
  };
  ensureDir(cfg.home);
  ensureDir(cfg.backupDir);
  return cfg;
};

export const describeConfig = (cfg: UltravilConfig): string => [
  `workspace: ${cfg.workspace}`,
  `home: ${cfg.home}`,
  `db: ${cfg.dbFile}`,
  `modo: ${cfg.mode}`,
  `fora_do_workspace: ${cfg.allowOutsideWorkspace ? 'permitido' : 'bloqueado'}`,
].join('\n');

export const configExists = (cfg: UltravilConfig): boolean => fs.existsSync(cfg.configFile);
