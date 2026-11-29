"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GitHubFeatures = void 0;
const node_child_process_1 = require("node:child_process");
const redact_1 = require("../core/redact");
const client_1 = require("./client");
const planWrite = async (opts, plan, target) => {
    if (opts.dryRun)
        return `${plan}\nDRY-RUN: nada foi escrito no GitHub.`;
    if (!await opts.confirm(plan, target))
        throw new Error('ação não confirmada; nada foi escrito no GitHub');
};
const notFound = (error) => error instanceof client_1.GitHubHttpError && error.status === 404;
const nameOf = (name) => {
    if (!/^[A-Z_][A-Z0-9_]{0,254}$/.test(name) || name.startsWith('GITHUB_'))
        throw new Error('nome inválido de secret do Actions');
    return name;
};
const gistPath = (id) => {
    if (!/^[0-9a-f]{1,64}$/i.test(id))
        throw new Error('ID de gist inválido');
    return `/gists/${id}`;
};
class GitHubFeatures {
    github;
    constructor(github) {
        this.github = github;
    }
    async gists() {
        const result = [];
        for (let page = 1;; page++) {
            const rows = await this.github.api(`/gists?per_page=100&page=${page}`);
            for (const g of rows)
                result.push({ id: g.id, description: g.description, public: g.public, url: g.html_url });
            if (rows.length < 100)
                return (0, redact_1.redact)(result);
        }
    }
    async createGist(description, file, content, opts) {
        if (!description.trim() || !/^[\w.-]{1,120}$/.test(file) || !content || [description, content].some((s) => (0, redact_1.redact)(s) !== s)) {
            throw new Error('gist exige descrição, nome de arquivo simples e conteúdo sem credenciais');
        }
        const dryRun = await planWrite(opts, 'PLANO: criar gist secreto (não listado); qualquer pessoa com o link pode ler.', 'gist');
        if (dryRun)
            return dryRun;
        const created = await this.github.api('/gists', {
            method: 'POST', body: JSON.stringify({ description, public: false, files: { [file]: { content } } }),
        });
        const verified = await this.github.api(gistPath(created.id));
        if (verified.id !== created.id || verified.public !== false || verified.description !== description
            || !Object.hasOwn(verified.files || {}, file))
            throw new Error('GitHub não confirmou o gist secreto esperado');
        return `Gist secreto criado: ${created.id}`;
    }
    async deleteGist(id, opts, expectedDescription) {
        const route = gistPath(id);
        const gist = await this.github.api(route);
        const viewer = await this.github.viewer();
        if (!Number.isSafeInteger(viewer.id) || gist.owner?.id !== viewer.id)
            throw new Error('o gist não pertence à conta autenticada');
        if (expectedDescription !== undefined && (gist.description !== expectedDescription || gist.public !== false)) {
            throw new Error('o gist não listado esperado não corresponde ao ID');
        }
        const dryRun = await planWrite(opts, `PLANO IRREVERSÍVEL: excluir gist ${id}; sem backup automático.`, id);
        if (dryRun)
            return dryRun;
        await this.github.api(route, { method: 'DELETE' });
        await this.verifyDeleted(route);
        return `Gist excluído: ${id}`;
    }
    async verifyDeleted(route) {
        try {
            await this.github.api(route);
        }
        catch (error) {
            if (notFound(error))
                return;
            throw error;
        }
        throw new Error('GitHub ainda retorna o recurso após exclusão');
    }
    async actionSecrets(repo) {
        const names = [];
        for (let page = 1;; page++) {
            const result = await this.github.api(`${(0, client_1.repoPath)(repo)}/actions/secrets?per_page=100&page=${page}`);
            names.push(...result.secrets.map((item) => nameOf(item.name)));
            if (result.secrets.length < 100)
                return names.join('\n') || 'nenhum secret do Actions';
        }
    }
    async setActionSecret(repo, name, envName, opts) {
        const route = `${(0, client_1.repoPath)(repo)}/actions/secrets/${nameOf(name)}`;
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envName))
            throw new Error('nome de variável de ambiente inválido');
        const token = this.github.token();
        if (!token)
            throw new Error('GitHub não conectado');
        const dryRun = await planWrite(opts, `PLANO: definir ou substituir secret ${name} do Actions em ${repo}; o valor não é exibido.`, repo);
        if (dryRun)
            return dryRun;
        const value = process.env[envName];
        if (!value)
            throw new Error('variável de ambiente ausente ou vazia');
        const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== envName.toUpperCase() && !/token|secret|senha|password|passwd|api_?key|authorization|master|^GH_(DEBUG|HOST|REPO|CONFIG_DIR)$|^GITHUB_DEBUG$/i.test(key)));
        const result = (0, node_child_process_1.spawnSync)('gh', ['secret', 'set', name, '--app', 'actions', '--repo', `github.com/${repo}`], {
            input: value, env: { ...env, GH_TOKEN: token, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1' },
            stdio: ['pipe', 'ignore', 'ignore'], timeout: 30000, windowsHide: true,
        });
        if (result.error?.code === 'ENOENT')
            throw new Error('instale gh para definir secrets do Actions');
        if (result.error || result.status !== 0)
            throw new Error('gh não confirmou a escrita do secret do Actions; verifique as permissões e os nomes no GitHub');
        const verified = await this.github.api(route);
        if (verified.name !== name)
            throw new Error('GitHub não confirmou o nome do secret escrito');
        return `Secret do Actions definido: ${name}`;
    }
    async deleteActionSecret(repo, name, opts) {
        const route = `${(0, client_1.repoPath)(repo)}/actions/secrets/${nameOf(name)}`;
        await this.github.api(route);
        const dryRun = await planWrite(opts, `PLANO IRREVERSÍVEL: remover secret ${name} do Actions em ${repo}; o valor não pode ser recuperado.`, repo);
        if (dryRun)
            return dryRun;
        await this.github.api(route, { method: 'DELETE' });
        await this.verifyDeleted(route);
        return `Secret do Actions excluído: ${name}`;
    }
    async pages(repo) {
        try {
            const pages = await this.github.api(`${(0, client_1.repoPath)(repo)}/pages`);
            return (0, redact_1.redact)(`GitHub Pages: ${pages.status ?? 'status indisponível'}\nURL: ${pages.html_url ?? '(sem URL)'}\nOrigem: ${pages.source?.branch ?? '(sem branch)'} ${pages.source?.path ?? ''}`);
        }
        catch (error) {
            if (notFound(error))
                return 'GitHub Pages não configurado ou indisponível (HTTP 404)';
            if (error instanceof client_1.GitHubHttpError && [403, 422].includes(error.status)
                && /upgrade to|make this repository public|pages (?:is )?not available/i.test(error.message)) {
                return `GitHub Pages indisponível (HTTP ${error.status}): ${error.message}`;
            }
            throw error;
        }
    }
    async enablePages(repo, branch, folder, opts) {
        const route = `${(0, client_1.repoPath)(repo)}/pages`;
        if (!branch || /[\s\x00-\x1f]/.test(branch) || !['/', '/docs'].includes(folder))
            throw new Error('origem de Pages inválida; use branch e / ou /docs');
        await this.github.branch(repo, branch);
        let existing;
        try {
            existing = await this.github.api(route);
        }
        catch (error) {
            if (!notFound(error))
                throw error;
        }
        if (existing)
            throw new Error('GitHub Pages já está habilitado; a origem não será alterada');
        const dryRun = await planWrite(opts, `PLANO: habilitar GitHub Pages em ${repo} a partir de ${branch}:${folder}; o site pode ser público.`, repo);
        if (dryRun)
            return dryRun;
        await this.github.api(route, { method: 'POST', body: JSON.stringify({ build_type: 'legacy', source: { branch, path: folder } }) });
        const verified = await this.github.api(route);
        if (verified.source?.branch !== branch || verified.source?.path !== folder)
            throw new Error('GitHub não confirmou a origem de Pages');
        return (0, redact_1.redact)(`GitHub Pages habilitado: ${verified.html_url ?? repo}`);
    }
    async buildPages(repo, opts) {
        const route = `${(0, client_1.repoPath)(repo)}/pages`;
        await this.github.api(route);
        const dryRun = await planWrite(opts, `PLANO: solicitar build de GitHub Pages em ${repo}.`, repo);
        if (dryRun)
            return dryRun;
        const result = await this.github.api(`${route}/builds`, { method: 'POST' });
        if (result.status !== 'queued' && result.status !== 'building')
            throw new Error('GitHub não confirmou o pedido de build de Pages');
        return `Build de GitHub Pages aceito: ${result.status}; isso não confirma publicação.`;
    }
}
exports.GitHubFeatures = GitHubFeatures;
