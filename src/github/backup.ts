import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { GitHubClient } from './client';
import { redact, redactObject } from '../core/redact';
import { ensureDir, truncate } from '../core/util';
import { StateCipher } from '../core/state-cipher';

export interface RepoBackupResult {
  repo: string;
  mirror: string;
  metadata: string;
  ok: boolean;
  message: string;
}

const sanitizeRepo = (repo: string): string => {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('repositório inválido; use dono/nome');
  return repo;
};

const git = (args: string[], timeout = 120000): string => {
  const r = spawnSync('git', args, { encoding: 'utf8', timeout, maxBuffer: 512 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  if (r.error || r.status !== 0) throw new Error(truncate(redact(`${r.stdout || ''}${r.stderr || ''}${r.error?.message || ''}`), 900));
  return r.stdout;
};

export const backupGithubRepo = async (github: GitHubClient, backupRoot: string, repoInput: string, urlOverride?: string, strict = false, passphrase?: string): Promise<RepoBackupResult> => {
  const repo = sanitizeRepo(repoInput);
  const repoMeta = await github.repo(repo);
  const root = path.join(backupRoot, 'github');
  ensureDir(root);
  if (strict && (repoMeta.has_wiki !== false || repoMeta.has_discussions !== false || repoMeta.has_pages !== false)) {
    throw new Error('backup completo não verificável: wiki, Discussions e Pages precisam estar desativados; exclusão bloqueada');
  }
  const dir = strict ? fs.mkdtempSync(path.join(root, 'before-delete-')) : root;
  const safeName = repo.replace('/', '__');
  const mirror = path.join(dir, `${safeName}.git`);
  const url = urlOverride || `https://github.com/${repo}.git`;
  if (fs.existsSync(mirror)) git(['-C', mirror, 'fetch', '--all', '--prune']);
  else git(['clone', '--mirror', url, mirror]);
  if (strict) {
    git(['-C', mirror, 'fsck', '--full']);
    if (git(['-C', mirror, 'log', '--all', '--root', '-m', '-1', '--format=%H', '-G^version https://git-lfs.github.com/spec/v1$']).trim()) {
      throw new Error('backup completo não verificável: objetos Git LFS não são exportados; exclusão bloqueada');
    }
  }

  const paged = async (basePath: string, pages = 3, key?: string): Promise<any[]> => {
    const out: any[] = [];
    for (let page = 1; page <= (strict ? 1000 : pages); page++) {
      const sep = basePath.includes('?') ? '&' : '?';
      const response = await github.api(`${basePath}${sep}per_page=100&page=${page}`);
      const rows = key ? response?.[key] : response;
      if (!Array.isArray(rows)) {
        if (strict) throw new Error(`resposta incompleta no backup: ${basePath}`);
        break;
      }
      out.push(...rows);
      if (rows.length < 100) return out;
    }
    if (strict) throw new Error(`paginação incompleta no backup: ${basePath}`);
    return out;
  };
  const read = (promise: Promise<any>): Promise<any> => strict
    ? promise
    : promise.catch((err) => ({ error: err instanceof Error ? err.message : String(err) }));
  if (strict) {
    const endpoints = [
      ['hooks', undefined], ['keys', undefined], ['deployments', undefined],
      ['actions/secrets', 'secrets'], ['actions/variables', 'variables'], ['actions/artifacts', 'artifacts'],
      ['actions/runs', 'workflow_runs'],
    ] as const;
    for (const [endpoint, key] of endpoints) {
      const response = await github.api(`/repos/${repo}/${endpoint}?per_page=1`);
      const rows = key ? response?.[key] : response;
      if (!Array.isArray(rows) || rows.length > 0 || (key && response.total_count !== 0)) {
        throw new Error(`backup completo não verificável: dados em ${endpoint} não são integralmente exportáveis; exclusão bloqueada`);
      }
    }
  }
  const [issues, pulls, issueComments, reviewComments, workflows, runs, releases] = await Promise.all([
    read(paged(`/repos/${repo}/issues?state=all`)),
    read(paged(`/repos/${repo}/pulls?state=all`)),
    read(paged(`/repos/${repo}/issues/comments`, 2)),
    read(paged(`/repos/${repo}/pulls/comments`, 2)),
    read(strict ? paged(`/repos/${repo}/actions/workflows`, 1, 'workflows') : github.api(`/repos/${repo}/actions/workflows?per_page=100`)),
    read(strict ? Promise.resolve([]) : github.api(`/repos/${repo}/actions/runs?per_page=30`)),
    read(paged(`/repos/${repo}/releases`, 1)),
  ]);
  if (strict && releases.some((release: any) => !Array.isArray(release.assets) || release.assets.length)) {
    throw new Error('backup completo não verificável: anexos de release não são exportados; exclusão bloqueada');
  }
  const pullRows = Array.isArray(pulls) ? pulls : [];
  const reviewEntry = async (pull: any) => {
    const number = Number((pull as any).number || 0);
    if (!number) {
      if (strict) throw new Error('backup incompleto: PR sem número');
      return undefined;
    }
    const reviews = await read(paged(`/repos/${repo}/pulls/${number}/reviews`, 2));
    return [String(number), reviews] as const;
  };
  const reviewEntries = await Promise.all(pullRows.slice(0, strict ? 0 : 30).map(reviewEntry));
  if (strict) {
    for (const pull of pullRows) reviewEntries.push(await reviewEntry(pull));
  }
  const prReviews = Object.fromEntries(reviewEntries.filter((entry) => entry !== undefined));
  if (strict && /(?:github\.com\/(?:user-attachments|[^/\s]+\/[^/\s]+\/assets)\/|user-images\.githubusercontent\.com\/)/i.test(
    JSON.stringify({ issues, pulls, issueComments, reviewComments, prReviews }),
  )) throw new Error('backup completo não verificável: anexos de issues ou PRs não são exportados; exclusão bloqueada');
  const metadataFile = path.join(dir, `${safeName}.metadata.json`);
  const metadata = redactObject({
    exported_at: new Date().toISOString(),
    repo: repoMeta,
    issues,
    pulls,
    issue_comments: issueComments,
    review_comments: reviewComments,
    pr_reviews: prReviews,
    releases,
    workflows,
    workflow_runs: runs,
    note: strict ? 'backup local para exclusão, com espelho Git validado e metadados paginados e redigidos' : 'backup local de metadados; secrets, webhooks e artefatos não são exportados nesta versão; reviews limitados aos primeiros 30 PRs exportados',
  });
  const rendered = Buffer.from(JSON.stringify(metadata, null, 2));
  const data = passphrase === undefined ? rendered : new StateCipher(passphrase, `github-metadata:${safeName}`).seal(rendered);
  const tmp = `${metadataFile}.tmp-${randomUUID()}`;
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
    fs.renameSync(tmp, metadataFile);
  } finally { fs.rmSync(tmp, { force: true }); }
  return { repo, mirror, metadata: metadataFile, ok: true, message: 'ok' };
};

export const backupGithubRepoForDeletion = (github: GitHubClient, backupRoot: string, repo: string, passphrase?: string): Promise<RepoBackupResult> =>
  backupGithubRepo(github, backupRoot, repo, undefined, true, passphrase);

export const backupAllGithubRepos = async (github: GitHubClient, backupRoot: string, limit = 100, passphrase?: string): Promise<RepoBackupResult[]> => {
  const repos = await github.repos(limit);
  const out: RepoBackupResult[] = [];
  for (const row of repos) {
    const repo = String(row.full_name || '');
    if (!repo) continue;
    try {
      out.push(await backupGithubRepo(github, backupRoot, repo, undefined, false, passphrase));
    } catch (err) {
      out.push({ repo, mirror: '', metadata: '', ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
};
