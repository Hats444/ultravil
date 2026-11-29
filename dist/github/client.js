"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatRuns = exports.formatIssues = exports.formatPrs = exports.formatRepos = exports.GitHubClient = exports.repoPath = exports.GitHubHttpError = void 0;
const redact_1 = require("../core/redact");
class GitHubHttpError extends Error {
    status;
    constructor(status, message) {
        super(`GitHub HTTP ${status}: ${message}`);
        this.status = status;
    }
}
exports.GitHubHttpError = GitHubHttpError;
const clean = (text) => (0, redact_1.redact)(text).replace(/github_pat_[A-Za-z0-9_]+|ghp_[A-Za-z0-9_]+|gho_[A-Za-z0-9_]+/g, '[GITHUB_TOKEN]');
const repoPath = (fullName) => {
    if (!/^[\w.-]+\/[\w.-]+$/.test(fullName))
        throw new Error('uso de repositório inválido; esperado dono/nome');
    return `/repos/${fullName.split('/').map(encodeURIComponent).join('/')}`;
};
exports.repoPath = repoPath;
class GitHubClient {
    secrets;
    apiBase;
    constructor(secrets, apiBase = 'https://api.github.com') {
        this.secrets = secrets;
        this.apiBase = apiBase;
    }
    token() {
        return this.secrets('GITHUB_TOKEN') || this.secrets('GH_TOKEN');
    }
    configured() {
        return Boolean(this.token());
    }
    async api(path, init = {}) {
        const token = this.token();
        if (!token)
            throw new Error('GitHub não conectado; defina GITHUB_TOKEN no ambiente ou use /cofre definir GITHUB_TOKEN');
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
        let data = text;
        try {
            data = text ? JSON.parse(text) : {};
        }
        catch { /* texto simples */ }
        if (!res.ok) {
            const msg = typeof data?.message === 'string' ? data.message : text;
            throw new GitHubHttpError(res.status, clean(msg || res.statusText));
        }
        return data;
    }
    viewer() { return this.api('/user'); }
    rateLimit() { return this.api('/rate_limit'); }
    repos(limit = 30) { return this.api(`/user/repos?per_page=${Math.min(100, Math.max(1, limit))}&sort=updated`); }
    repo(fullName) { return this.api(repoPath(fullName)); }
    createUserRepo(name, description = '', isPrivate = true) {
        return this.api('/user/repos', { method: 'POST', body: JSON.stringify({ name, description, private: isPrivate, auto_init: false }) });
    }
    updateRepo(fullName, fields) {
        return this.api(repoPath(fullName), { method: 'PATCH', body: JSON.stringify(fields) });
    }
    deleteRepo(fullName) {
        return this.api(repoPath(fullName), { method: 'DELETE' });
    }
    pulls(fullName, limit = 20) { return this.api(`${repoPath(fullName)}/pulls?state=open&per_page=${Math.min(100, Math.max(1, limit))}`); }
    issues(fullName, limit = 20) { return this.api(`${repoPath(fullName)}/issues?state=open&per_page=${Math.min(100, Math.max(1, limit))}`); }
    workflowRuns(fullName, limit = 10) {
        return this.api(`${repoPath(fullName)}/actions/runs?per_page=${Math.min(100, Math.max(1, limit))}`).then((x) => x.workflow_runs || []);
    }
    releases(fullName, limit = 15) {
        return this.api(`${repoPath(fullName)}/releases?per_page=${Math.min(100, Math.max(1, limit))}`);
    }
    createRelease(fullName, tag, name, body) {
        return this.api(`${repoPath(fullName)}/releases`, { method: 'POST', body: JSON.stringify({ tag_name: tag, name, body }) });
    }
    rulesets(fullName, id) {
        return this.api(`${repoPath(fullName)}/rulesets${id === undefined ? '?per_page=100' : `/${id}`}`);
    }
    createRuleset(fullName, name, branch) {
        return this.api(`${repoPath(fullName)}/rulesets`, {
            method: 'POST',
            body: JSON.stringify({
                name, target: 'branch', enforcement: 'active',
                conditions: { ref_name: { include: [`refs/heads/${branch}`], exclude: [] } },
                rules: [{ type: 'deletion' }, { type: 'non_fast_forward' }],
            }),
        });
    }
    branchProtection(fullName, branch) {
        return this.api(`${repoPath(fullName)}/branches/${encodeURIComponent(branch)}/protection`);
    }
    workflow(fullName, workflow) {
        return this.api(`${repoPath(fullName)}/actions/workflows/${encodeURIComponent(workflow)}`);
    }
    dispatchWorkflow(fullName, workflow, ref) {
        return this.api(`${repoPath(fullName)}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, { method: 'POST', body: JSON.stringify({ ref }) });
    }
    branch(fullName, branch) {
        return this.api(`${repoPath(fullName)}/branches/${encodeURIComponent(branch)}`);
    }
    gitRef(fullName, ref) {
        return this.api(`${repoPath(fullName)}/git/ref/${ref.split('/').map(encodeURIComponent).join('/')}`);
    }
    createRef(fullName, ref, sha) {
        return this.api(`${repoPath(fullName)}/git/refs`, { method: 'POST', body: JSON.stringify({ ref, sha }) });
    }
    deleteRef(fullName, ref) {
        return this.api(`${repoPath(fullName)}/git/ref/${ref.split('/').map(encodeURIComponent).join('/')}`, { method: 'DELETE' });
    }
    issue(fullName, number) {
        return this.api(`${repoPath(fullName)}/issues/${number}`);
    }
    createIssue(fullName, title, body) {
        return this.api(`${repoPath(fullName)}/issues`, { method: 'POST', body: JSON.stringify({ title, body }) });
    }
    comment(fullName, id) {
        return this.api(`${repoPath(fullName)}/issues/comments/${id}`);
    }
    commentIssue(fullName, number, body) {
        return this.api(`${repoPath(fullName)}/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
    }
    content(fullName, file, ref) {
        const encoded = file.split('/').map(encodeURIComponent).join('/');
        const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
        return this.api(`${repoPath(fullName)}/contents/${encoded}${query}`);
    }
    upsertContent(fullName, file, content, message, branch, sha) {
        const encoded = file.split('/').map(encodeURIComponent).join('/');
        return this.api(`${repoPath(fullName)}/contents/${encoded}`, {
            method: 'PUT',
            body: JSON.stringify({ message, content: Buffer.from(content, 'utf8').toString('base64'), branch, ...(sha ? { sha } : {}) }),
        });
    }
    pull(fullName, number) {
        return this.api(`${repoPath(fullName)}/pulls/${number}`);
    }
    createPull(fullName, head, base, title, body) {
        return this.api(`${repoPath(fullName)}/pulls`, { method: 'POST', body: JSON.stringify({ head, base, title, body }) });
    }
    updateIssue(fullName, number, fields) {
        return this.api(`${repoPath(fullName)}/issues/${number}`, { method: 'PATCH', body: JSON.stringify(fields) });
    }
    updatePull(fullName, number, fields) {
        return this.api(`${repoPath(fullName)}/pulls/${number}`, { method: 'PATCH', body: JSON.stringify(fields) });
    }
    reviews(fullName, number, limit = 30) {
        return this.api(`${repoPath(fullName)}/pulls/${number}/reviews?per_page=${Math.min(100, Math.max(1, limit))}`);
    }
    createReview(fullName, number, body, event) {
        return this.api(`${repoPath(fullName)}/pulls/${number}/reviews`, { method: 'POST', body: JSON.stringify({ body, event }) });
    }
    mergePull(fullName, number, method, commitTitle) {
        return this.api(`${repoPath(fullName)}/pulls/${number}/merge`, {
            method: 'PUT',
            body: JSON.stringify({ merge_method: method, ...(commitTitle ? { commit_title: commitTitle } : {}) }),
        });
    }
}
exports.GitHubClient = GitHubClient;
const formatRepos = (rows) => rows.length
    ? rows.map((r) => `${r.full_name}  ${r.private ? 'privado' : 'público'}  ${r.default_branch || '-'}  ${r.updated_at || ''}`).join('\n')
    : 'nenhum repositório encontrado';
exports.formatRepos = formatRepos;
const formatPrs = (rows) => rows.length
    ? rows.map((r) => `#${r.number} ${r.title}  ${r.head?.ref || '?'} → ${r.base?.ref || '?'}  ${r.user?.login || ''}`).join('\n')
    : 'nenhum PR aberto';
exports.formatPrs = formatPrs;
const formatIssues = (rows) => rows.filter((r) => !r.pull_request).length
    ? rows.filter((r) => !r.pull_request).map((r) => `#${r.number} ${r.title}  ${r.user?.login || ''}`).join('\n')
    : 'nenhuma issue aberta';
exports.formatIssues = formatIssues;
const formatRuns = (rows) => rows.length
    ? rows.map((r) => `${r.name || r.display_title}  ${r.status}/${r.conclusion || '-'}  ${r.head_branch || '-'}  ${r.created_at || ''}`).join('\n')
    : 'nenhuma execução encontrada';
exports.formatRuns = formatRuns;
