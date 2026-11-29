import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { redact } from './redact';
import { truncate } from './util';

const directory = process.env.ULTRAVIL_CLEAN_SELECT_DIR;

export const requestedCleanSelect = (input: string): boolean =>
  /^(?:use|rode|execute) (?:o )?clean[ -]select[.!]?$/i.test(input.trim());

export const scanWithCleanSelect = (home: string, maxChars: number): string => {
  if (!directory || !path.isAbsolute(directory)) {
    throw new Error('Clean Select não configurado: exporte ULTRAVIL_CLEAN_SELECT_DIR com o caminho absoluto do clone Hats444/clean-select');
  }
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 18)) throw new Error('Clean Select requer Node.js >= 22.18; o restante do Ultravil aceita Node.js >= 20');
  const entry = path.join(directory, 'src', 'main.ts');
  if (!fs.existsSync(entry)) throw new Error('Clean Select não encontrado: verifique ULTRAVIL_CLEAN_SELECT_DIR/src/main.ts');

  const scanHome = fs.mkdtempSync(path.join(home, 'clean-select-'));
  try {
    const env = Object.fromEntries(['PATH', 'HOME', 'PREFIX', 'TMPDIR', 'LANG'].map((key) => [key, process.env[key]]));
    const result = spawnSync(process.execPath, [entry, '--scan'], {
      cwd: directory,
      env: { ...env, CLEAN_SELECT_HOME: scanHome },
      encoding: 'utf8',
      timeout: 120000,
      maxBuffer: 512 * 1024,
    });
    const errorCode = (result.error as NodeJS.ErrnoException | undefined)?.code;
    if (errorCode === 'ETIMEDOUT') throw new Error('Clean Select excedeu 120 segundos de varredura');
    const output = truncate(redact(`${result.stdout || ''}${result.stderr || ''}`).trim(), maxChars);
    if (result.error || result.status !== 0) throw new Error(`Clean Select falhou: ${errorCode || result.status || result.signal}${output ? `\n${output}` : ''}`);
    return `Clean Select: somente relatório (--scan).\n${output}`.trimEnd();
  } finally {
    fs.rmSync(scanHome, { recursive: true, force: true });
  }
};
