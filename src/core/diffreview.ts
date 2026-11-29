import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { redact } from './redact';
import { truncate } from './util';

export interface DiffHunk {
  id: string;
  file: string;
  header: string;
  patch: string;
  preview: string;
}

export const colorDiff = (diff: string): string => stripVTControlCharacters(diff).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').split('\n').map((line) => {
  const color = /^(?:diff --git |index |--- |\+\+\+ |@@)/.test(line) ? 36 : line.startsWith('+') ? 32 : line.startsWith('-') ? 31 : 0;
  return color ? `\x1b[${color}m${line}\x1b[0m` : line;
}).join('\n');

export const parseGitDiff = (diff: string): DiffHunk[] => {
  const out: DiffHunk[] = [];
  const lines = diff.split(/\r?\n/);
  let file = '';
  let header: string[] = [];
  let hunk: string[] = [];
  let hunkHeader = '';
  let index = 0;
  const flush = (): void => {
    if (!file || !hunkHeader || !hunk.length) return;
    index++;
    const patch = [...header, hunkHeader, ...hunk].join('\n') + '\n';
    out.push({ id: String(index), file, header: hunkHeader, patch, preview: truncate(hunk.filter((x) => x.startsWith('+') || x.startsWith('-')).join('\n'), 220) });
    hunk = [];
    hunkHeader = '';
  };
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      flush();
      header = [line];
      file = '';
      continue;
    }
    if (!header.length) continue;
    if (line.startsWith('+++ b/')) {
      file = line.slice(6);
      header.push(line);
      continue;
    }
    if (!file) {
      header.push(line);
      continue;
    }
    if (line.startsWith('--- ')) {
      header.push(line);
      continue;
    }
    if (line.startsWith('@@')) {
      flush();
      hunkHeader = line;
      continue;
    }
    if (hunkHeader) hunk.push(line);
  }
  flush();
  return out;
};

export const formatHunks = (hunks: DiffHunk[]): string => hunks.length
  ? hunks.map((h) => `${h.id}. ${h.file} ${h.header}\n${h.preview || '(sem linhas +/-/visíveis)'}`).join('\n\n')
  : 'nenhum hunk de diff encontrado';

export const reverseHunks = (workspace: string, hunks: DiffHunk[], ids: string[]): { files: string[]; output: string } => {
  const wanted = new Set(ids.map(String));
  const selected = hunks.filter((h) => wanted.has(h.id));
  if (!selected.length) throw new Error('nenhum hunk válido informado');
  const files = [...new Set(selected.map((h) => h.file))];
  const patch = selected.map((h) => h.patch).join('\n');
  const patchFile = path.join(workspace, `.ultravil-hunks-${process.pid}.patch`);
  fs.writeFileSync(patchFile, patch, 'utf8');
  try {
    const r = spawnSync('git', ['apply', '-R', patchFile], { cwd: workspace, encoding: 'utf8', timeout: 15000, maxBuffer: 256 * 1024 });
    const output = truncate(redact(`${r.stdout || ''}${r.stderr || ''}`.trim() || 'ok'), 1200);
    if (r.error || r.status !== 0) throw new Error(`falha ao rejeitar hunks: ${output}`);
    return { files, output };
  } finally {
    try { fs.unlinkSync(patchFile); } catch { /* melhor esforço */ }
  }
};
