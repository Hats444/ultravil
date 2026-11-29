import { redact } from '../core/redact';

export type SecretGetter = (name: string) => string | undefined;

export class GitHubHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(`GitHub HTTP ${status}: ${message}`);
  }
}

const clean = (text: string): string => redact(text).replace(/github_pat_[A-Za-z0-9_]+|ghp_[A-Za-z0-9_]+|gho_[A-Za-z0-9_]+/g, '[GITHUB_TOKEN]');
const repoPath = (fullName: string): string => {
  if (!/^[\w.-]+\/[\w.-]+$/.test(fullName)) throw new Error('uso de repositório inválido; esperado dono/nome');
  return `/repos/${fullName.split('/').map(encodeURIComponent).join('/')}`;
};
export { repoPath };

export class GitHubClient {
  constructor(private secrets: SecretGetter, private apiBase = 'https://api.github.com') {}

  token(): string | undefined {
    return this.secrets('GITHUB_TOKEN') || this.secrets('GH_TOKEN');
  }

  configured(): boolean {
    return Boolean(this.token());
  }

  async api(path: string, init: RequestInit = {}): Promise<any> {
    const token = this.token();
    if (!token) throw new Error('GitHub não conectado; defina GITHUB_TOKEN no ambiente ou use /cofre definir GITHUB_TOKEN');
    const url = path.startsWith('http') ? path : `${this.apiBase}${path}`;
    const res = await fetch(url, {
      ...init,
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'Ultravil/0.1',
        authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
    });
    const text = await res.text();
    let data: any = text;
    try { data = text ? JSON.parse(text) : {}; } catch { /* texto simples */ }
    if (!res.ok) {
      const msg = typeof data?.message === 'string' ? data.message : text;
      throw new GitHubHttpError(res.status, clean(msg || res.statusText));
    }
    return data;
  }

  viewer(): Promise<any> { return this.api('/user'); }
  rateLimit(): Promise<any> { return this.api('/rate_limit'); }
  repos(limit = 30): Promise<any[]> { return this.api(`/user/repos?per_page=${Math.min(100, Math.max(1, limit))}&sort=updated`); }
  repo(fullName: string): Promise<any> { return this.api(repoPath(fullName)); }

  createUserRepo(name: string, description = '', isPrivate = true): Promise<any> {
    return this.api('/user/repos', { method: 'POST', body: JSON.stringify({ name, description, private: isPrivate, auto_init: false }) });
  }

  updateRepo(fullName: string, fields: Record<string, unknown>): Promise<any> {
    return this.api(repoPath(fullName), { method: 'PATCH', body: JSON.stringify(fields) });
  }
  deleteRepo(fullName: string): Promise<unknown> {
    return this.api(repoPath(fullName), { method: 'DELETE' });
  }
  pulls(fullName: string, limit = 20): Promise<any[]> { return this.api(`${repoPath(fullName)}/pulls?state=open&per_page=${Math.min(100, Math.max(1, limit))}`); }
  issues(fullName: string, limit = 20): Promise<any[]> { return this.api(`${repoPath(fullName)}/issues?state=open&per_page=${Math.min(100, Math.max(1, limit))}`); }
  workflowRuns(fullName: string, limit = 10): Promise<any[]> {
    return this.api(`${repoPath(fullName)}/actions/runs?per_page=${Math.min(100, Math.max(1, limit))}`).then((x) => x.workflow_runs || []);
  }

  releases(fullName: string, limit = 15): Promise<any[]> {
    return this.api(`${repoPath(fullName)}/releases?per_page=${Math.min(100, Math.max(1, limit))}`);
  }

  createRelease(fullName: string, tag: string, name: string, body: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/releases`, { method: 'POST', body: JSON.stringify({ tag_name: tag, name, body }) });
  }

  rulesets(fullName: string, id?: number): Promise<any> {
    return this.api(`${repoPath(fullName)}/rulesets${id === undefined ? '?per_page=100' : `/${id}`}`);
  }

  createRuleset(fullName: string, name: string, branch: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/rulesets`, {
      method: 'POST',
      body: JSON.stringify({
        name, target: 'branch', enforcement: 'active',
        conditions: { ref_name: { include: [`refs/heads/${branch}`], exclude: [] } },
        rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
      }),
    });
  }

  branchProtection(fullName: string, branch: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/branches/${encodeURIComponent(branch)}/protection`);
  }

  workflow(fullName: string, workflow: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/actions/workflows/${encodeURIComponent(workflow)}`);
  }

  dispatchWorkflow(fullName: string, workflow: string, ref: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, { method: 'POST', body: JSON.stringify({ ref }) });
  }

  branch(fullName: string, branch: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/branches/${encodeURIComponent(branch)}`);
  }

  gitRef(fullName: string, ref: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/git/ref/${ref.split('/').map(encodeURIComponent).join('/')}`);
  }

  createRef(fullName: string, ref: string, sha: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/git/refs`, { method: 'POST', body: JSON.stringify({ ref, sha }) });
  }

  deleteRef(fullName: string, ref: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/git/ref/${ref.split('/').map(encodeURIComponent).join('/')}`, { method: 'DELETE' });
  }

  issue(fullName: string, number: number): Promise<any> {
    return this.api(`${repoPath(fullName)}/issues/${number}`);
  }

  createIssue(fullName: string, title: string, body: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/issues`, { method: 'POST', body: JSON.stringify({ title, body }) });
  }

  comment(fullName: string, id: number): Promise<any> {
    return this.api(`${repoPath(fullName)}/issues/comments/${id}`);
  }

  commentIssue(fullName: string, number: number, body: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
  }

  content(fullName: string, file: string, ref?: string): Promise<any> {
    const encoded = file.split('/').map(encodeURIComponent).join('/');
    const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    return this.api(`${repoPath(fullName)}/contents/${encoded}${query}`);
  }

  upsertContent(fullName: string, file: string, content: string, message: string, branch: string, sha?: string): Promise<any> {
    const encoded = file.split('/').map(encodeURIComponent).join('/');
    return this.api(`${repoPath(fullName)}/contents/${encoded}`, {
      method: 'PUT',
      body: JSON.stringify({ message, content: Buffer.from(content, 'utf8').toString('base64'), branch, ...(sha ? { sha } : {}) }),
    });
  }

  pull(fullName: string, number: number): Promise<any> {
    return this.api(`${repoPath(fullName)}/pulls/${number}`);
  }

  createPull(fullName: string, head: string, base: string, title: string, body: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/pulls`, { method: 'POST', body: JSON.stringify({ head, base, title, body }) });
  }

  updateIssue(fullName: string, number: number, fields: Record<string, unknown>): Promise<any> {
    return this.api(`${repoPath(fullName)}/issues/${number}`, { method: 'PATCH', body: JSON.stringify(fields) });
  }

  updatePull(fullName: string, number: number, fields: Record<string, unknown>): Promise<any> {
    return this.api(`${repoPath(fullName)}/pulls/${number}`, { method: 'PATCH', body: JSON.stringify(fields) });
  }

  reviews(fullName: string, number: number, limit = 30): Promise<any[]> {
    return this.api(`${repoPath(fullName)}/pulls/${number}/reviews?per_page=${Math.min(100, Math.max(1, limit))}`);
  }

  createReview(fullName: string, number: number, body: string, event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'): Promise<any> {
    return this.api(`${repoPath(fullName)}/pulls/${number}/reviews`, { method: 'POST', body: JSON.stringify({ body, event }) });
  }

  mergePull(fullName: string, number: number, method: 'merge' | 'squash' | 'rebase', commitTitle?: string): Promise<any> {
    return this.api(`${repoPath(fullName)}/pulls/${number}/merge`, {
      method: 'PUT',
      body: JSON.stringify({ merge_method: method, ...(commitTitle ? { commit_title: commitTitle } : {}) }),
    });
  }
}

export const formatRepos = (rows: any[]): string => rows.length
  ? rows.map((r) => `${r.full_name}  ${r.private ? 'privado' : 'público'}  ${r.default_branch || '-'}  ${r.updated_at || ''}`).join('\n')
  : 'nenhum repositório encontrado';

export const formatPrs = (rows: any[]): string => rows.length
  ? rows.map((r) => `#${r.number} ${r.title}  ${r.head?.ref || '?'} → ${r.base?.ref || '?'}  ${r.user?.login || ''}`).join('\n')
  : 'nenhum PR aberto';

export const formatIssues = (rows: any[]): string => rows.filter((r) => !r.pull_request).length
  ? rows.filter((r) => !r.pull_request).map((r) => `#${r.number} ${r.title}  ${r.user?.login || ''}`).join('\n')
  : 'nenhuma issue aberta';

export const formatRuns = (rows: any[]): string => rows.length
  ? rows.map((r) => `${r.name || r.display_title}  ${r.status}/${r.conclusion || '-'}  ${r.head_branch || '-'}  ${r.created_at || ''}`).join('\n')
  : 'nenhuma execução encontrada';
