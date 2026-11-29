"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GitHubRepoAdmin = exports.scanBareRepoSecrets = void 0;
const node_child_process_1 = require("node:child_process");
const client_1 = require("./client");
const project_1 = require("../core/project");
const redact_1 = require("../core/redact");
const util_1 = require("../core/util");
const validRepoName = (name) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name) || name.includes('..'))
        throw new Error('nome de repositório inválido');
    return name;
};
const validFullName = (repo) => {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo))
        throw new Error('repositório inválido; use dono/nome');
    return repo;
};
const HISTORY_SECRET_PATTERN = '(ghp_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)';
const scanBareRepoSecrets = (mirror, maxFiles = 500) => {
    const revsResult = (0, node_child_process_1.spawnSync)('git', ['--git-dir', mirror, 'rev-list', '--all'], { encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024 });
    const revs = !revsResult.error && revsResult.status === 0
        ? String(revsResult.stdout || '').split(/\r?\n/).filter(Boolean)
        : [];
    if (revs.length) {
        const hits = new Set();
        for (let start = 0; start < revs.length && hits.size < 20; start += 50) {
            const batch = revs.slice(start, start + 50);
            const grep = (0, node_child_process_1.spawnSync)('git', ['--git-dir', mirror, 'grep', '-I', '-E', HISTORY_SECRET_PATTERN, ...batch], { encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024 });
            if (grep.error)
                break;
            if ((grep.status ?? 1) > 1)
                continue;
            for (const line of String(grep.stdout || '').split(/\r?\n/).filter(Boolean)) {
                const parts = line.split(':');
                if (parts.length >= 3)
                    hits.add(parts[1]);
                if (hits.size >= 20)
                    break;
            }
        }
        return Array.from(hits);
    }
    const listed = (0, node_child_process_1.spawnSync)('git', ['--git-dir', mirror, 'ls-tree', '-r', '-l', 'HEAD'], { encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024 });
    if (listed.error || listed.status !== 0)
        return [];
    const hits = [];
    for (const line of String(listed.stdout || '').split(/\r?\n/).filter(Boolean).slice(0, maxFiles)) {
        const match = line.match(/^\d+ \w+ [0-9a-f]+\s+(\d+|-)\t(.+)$/i);
        if (!match)
            continue;
        const size = match[1] === '-' ? 0 : Number(match[1]);
        const file = match[2];
        if (size > 256 * 1024)
            continue;
        const shown = (0, node_child_process_1.spawnSync)('git', ['--git-dir', mirror, 'show', `HEAD:${file}`], { encoding: 'utf8', timeout: 8000, maxBuffer: 300 * 1024 });
        if (shown.error || shown.status !== 0)
            continue;
        if (project_1.HIGH_RISK_SECRET.test(String(shown.stdout || '')))
            hits.push(file);
        if (hits.length >= 20)
            break;
    }
    return hits;
};
exports.scanBareRepoSecrets = scanBareRepoSecrets;
class GitHubRepoAdmin {
    github;
    journalWrite;
    constructor(github, journalWrite) {
        this.github = github;
        this.journalWrite = journalWrite;
    }
    write(kind, repo, fields, taskId, perform) {
        return this.journalWrite ? this.journalWrite({ kind, repo: repo.toLowerCase(), ...fields }, taskId, perform) : perform();
    }
    async createPrivateRepo(nameInput, description, confirm, dryRun = false, taskId) {
        const name = validRepoName(nameInput);
        if ((0, redact_1.redact)(description) !== description)
            throw new Error('descrição bloqueada: possível segredo');
        const viewer = await this.github.viewer();
        const owner = String(viewer.login || '');
        if (!owner)
            throw new Error('não foi possível identificar o usuário do token');
        const fullName = `${owner}/${name}`;
        const existing = await this.github.repo(fullName).catch((err) => /404/.test(err instanceof Error ? err.message : String(err)) ? undefined : Promise.reject(err));
        if (existing) {
            if (existing.private === true)
                return `idempotente: repositório privado já existe: ${fullName}`;
            throw new Error(`repositório já existe e não é privado: ${fullName}; não alterei visibilidade automaticamente`);
        }
        const plan = [
            `PLANO: criar repositório privado ${fullName}`,
            `descrição: ${description || '(sem)'}`,
            'precheck: usuário autenticado e nome disponível',
            'verificação: ler repositório depois e exigir private=true',
        ].join('\n');
        if (dryRun)
            return `${plan}\ndry-run: nenhuma escrita feita`;
        const ok = await confirm(plan);
        if (!ok)
            throw new Error('ação não confirmada');
        return this.write('repo-create', fullName, { description }, taskId, async () => {
            await this.github.createUserRepo(name, description, true);
            const created = await this.github.repo(fullName);
            if (created.private !== true)
                throw new Error('verificação falhou: repositório criado não está privado');
            return `verificado: repositório privado criado: ${fullName}\nurl: ${created.html_url || `https://github.com/${fullName}`}`;
        });
    }
    async renameRepo(repoInput, nextNameInput, confirm, dryRun = false, taskId) {
        const repo = validFullName(repoInput);
        const nextName = validRepoName(nextNameInput);
        const current = await this.github.repo(repo);
        if (current.permissions && current.permissions.admin !== true)
            throw new Error('token sem permissão admin no repositório; renomeação bloqueada');
        const owner = repo.split('/')[0];
        if (String(current.name || repo.split('/')[1]) === nextName)
            return `idempotente: repositório já se chama ${nextName}; nenhuma escrita feita`;
        const nextFullName = `${owner}/${nextName}`;
        const plan = [
            `PLANO: renomear repositório ${repo} para ${nextFullName}`,
            'impacto: URLs antigas costumam redirecionar, mas clones, links, Pages, Actions e integrações externas podem quebrar',
            'precheck: repositório lido e token com permissão admin',
            `verificação: ler ${nextFullName} depois e exigir name=${nextName}`,
        ].join('\n');
        if (dryRun)
            return `${plan}\ndry-run: nenhuma escrita feita`;
        const ok = await confirm(plan);
        if (!ok)
            throw new Error('ação não confirmada');
        return this.write('repo-rename', repo, { nextName }, taskId, async () => {
            await this.github.updateRepo(repo, { name: nextName });
            const after = await this.github.repo(nextFullName);
            if (String(after.name || '') !== nextName)
                throw new Error(`verificação divergiu: name lido=${after.name}; esperado=${nextName}`);
            return `verificado: repositório renomeado para ${nextFullName}`;
        });
    }
    async setArchived(repoInput, archived, confirm, dryRun = false, taskId) {
        const repo = validFullName(repoInput);
        const current = await this.github.repo(repo);
        if (current.permissions && current.permissions.admin !== true)
            throw new Error('token sem permissão admin no repositório; arquivamento bloqueado');
        if (Boolean(current.archived) === archived)
            return `idempotente: ${repo} já está ${archived ? 'arquivado' : 'desarquivado'}; nenhuma escrita feita`;
        const plan = [
            `PLANO: ${archived ? 'arquivar' : 'desarquivar'} repositório ${repo}`,
            archived
                ? 'impacto: repositório ficará somente leitura; issues, PRs, pushes e edições ficarão bloqueados até desarquivar'
                : 'impacto: repositório volta a aceitar escritas conforme permissões e proteções',
            'precheck: repositório lido e token com permissão admin',
            `verificação: ler repositório depois e exigir archived=${archived}`,
        ].join('\n');
        if (dryRun)
            return `${plan}\ndry-run: nenhuma escrita feita`;
        const ok = await confirm(plan);
        if (!ok)
            throw new Error('ação não confirmada');
        return this.write('repo-archive', repo, { archived }, taskId, async () => {
            await this.github.updateRepo(repo, { archived });
            const after = await this.github.repo(repo);
            if (Boolean(after.archived) !== archived)
                throw new Error(`verificação divergiu: archived lido=${after.archived}; esperado=${archived}`);
            return `verificado: ${repo} agora está ${archived ? 'arquivado' : 'desarquivado'}`;
        });
    }
    async deleteRepoGuarded(repoInput, apply) {
        const repo = validFullName(repoInput);
        if (repo.split('/').some((part) => part === '.' || part === '..'))
            throw new Error('repositório inválido; use dono/nome');
        const isMissing = (error) => error instanceof client_1.GitHubHttpError && error.status === 404;
        const current = await this.github.repo(repo).catch((error) => {
            if (isMissing(error))
                return undefined;
            throw error;
        });
        if (!current)
            return `repositório ausente ou inacessível: ${repo} (HTTP 404); nenhuma exclusão executada`;
        if (current.permissions?.admin !== true)
            throw new Error('permissão admin não confirmada; exclusão bloqueada');
        const fullName = String(current.full_name || '');
        if (!Number.isSafeInteger(current.id) || fullName.toLowerCase() !== repo.toLowerCase()) {
            throw new Error('identidade do repositório não confirmada; exclusão bloqueada');
        }
        const plan = [
            `PLANO IRREVERSÍVEL: apagar repositório ${fullName}`,
            'impacto: o repositório inteiro e seu histórico, issues, PRs, releases e integrações deixam de estar disponíveis no GitHub',
            'exigências: backup local validado, credencial de exclusão separada e nome completo digitado no terminal',
            'verificação: ler o repositório depois com a credencial original e exigir HTTP 404',
        ].join('\n');
        if (!apply)
            return `${plan}\ndry-run: nenhuma escrita remota nem backup executado`;
        const backup = await apply.backup(fullName);
        if (!backup.mirror || !backup.metadata)
            throw new Error('backup incompleto; exclusão bloqueada');
        const backupInfo = `backup prévio: ${backup.mirror}\nmetadados: ${backup.metadata}`;
        if (!(await apply.confirm(`${plan}\n${backupInfo}`, fullName)))
            throw new Error('ação não confirmada');
        const latest = await this.github.repo(fullName);
        if (latest.id !== current.id || latest.full_name !== fullName || latest.permissions?.admin !== true ||
            latest.pushed_at !== current.pushed_at || latest.updated_at !== current.updated_at) {
            throw new Error('repositório ou permissões mudaram depois da pré-checagem; exclusão bloqueada');
        }
        return this.write('repo-delete', fullName, { id: current.id }, apply.taskId, async () => {
            await apply.deleteRepo(fullName);
            try {
                await this.github.repo(fullName);
            }
            catch (error) {
                if (isMissing(error))
                    return `verificado: ${fullName} apagado (HTTP 404)\n${backupInfo}`;
                throw error;
            }
            throw new Error(`verificação falhou: ${fullName} ainda existe após o DELETE`);
        });
    }
    async deleteRefGuarded(repoInput, kind, nameInput, confirm, dryRun = false, backupRunner, taskId) {
        const repo = validFullName(repoInput);
        const name = String(nameInput || '').trim();
        if (!name || name.length > 160 || /[\s~^:?*[\\]/.test(name) || name.includes('..') || name.startsWith('/') || name.endsWith('/') || name.endsWith('.') || name.includes('@{')) {
            throw new Error(`${kind === 'branch' ? 'branch' : 'tag'} inválida`);
        }
        const current = await this.github.repo(repo);
        if (current.permissions && current.permissions.admin !== true && current.permissions.push !== true)
            throw new Error('token sem permissão de escrita no repositório; exclusão bloqueada');
        if (kind === 'branch' && name === current.default_branch)
            throw new Error('branch padrão não pode ser apagada pelo Ultravil');
        const ref = `${kind === 'branch' ? 'heads' : 'tags'}/${name}`;
        const missing = (err) => /404/.test(err instanceof Error ? err.message : String(err));
        if (kind === 'branch') {
            const branch = await this.github.branch(repo, name).catch((err) => missing(err) ? undefined : Promise.reject(err));
            if (!branch)
                return `idempotente: branch ${name} já não existe em ${repo}`;
            if (branch.protected)
                throw new Error(`branch protegida não pode ser apagada: ${name}`);
        }
        const existing = await this.github.gitRef(repo, ref).catch((err) => missing(err) ? undefined : Promise.reject(err));
        if (!existing)
            return `idempotente: ${kind} ${name} já não existe em ${repo}`;
        let backupInfo = '';
        if (!dryRun) {
            if (!backupRunner)
                throw new Error(`backup automático obrigatório antes de apagar ${kind} não está configurado`);
            const backup = await backupRunner(repo);
            backupInfo = `backup prévio: ${backup.mirror}\nmetadata: ${backup.metadata}`;
        }
        const sha = String(existing.object?.sha || existing.sha || '');
        const plan = [
            `PLANO IRREVERSÍVEL: apagar ${kind} ${name} de ${repo}`,
            `sha atual: ${sha || 'desconhecido'}`,
            kind === 'branch' ? 'impacto: commits inalcançáveis podem ser perdidos pelo GC do GitHub; PRs abertos dessa branch podem quebrar' : 'impacto: releases ou links que apontam para a tag podem quebrar',
            backupInfo || 'backup prévio: obrigatório na execução',
            'verificação: ler ref depois e exigir 404',
        ].join('\n');
        if (dryRun)
            return `${plan}\ndry-run: nenhuma escrita remota nem backup executado`;
        const ok = await confirm(plan);
        if (!ok)
            throw new Error('ação não confirmada');
        return this.write('ref-delete', repo, { ref, sha }, taskId, async () => {
            await this.github.deleteRef(repo, ref);
            const after = await this.github.gitRef(repo, ref).catch((err) => missing(err) ? undefined : Promise.reject(err));
            if (after)
                throw new Error(`verificação falhou: ${kind} ${name} ainda existe depois do DELETE`);
            return (0, util_1.truncate)(`verificado: ${kind} ${name} apagada de ${repo}\n${backupInfo}`, 1400);
        });
    }
    async setVisibility(repoInput, target, confirm, dryRun = false, backupRunner, taskId) {
        const repo = validFullName(repoInput);
        const current = await this.github.repo(repo);
        if (current.archived)
            throw new Error(`repositório arquivado: ${repo}`);
        if (current.permissions && current.permissions.admin !== true)
            throw new Error('token sem permissão admin no repositório; visibilidade bloqueada');
        const isPrivate = Boolean(current.private);
        if ((target === 'private') === isPrivate)
            return `idempotente: ${repo} já está ${target === 'private' ? 'privado' : 'público'}; nenhuma escrita feita`;
        let backupInfo = '';
        let secretHits = [];
        if (!dryRun && target === 'public') {
            if (!backupRunner)
                throw new Error('backup automático obrigatório antes de tornar público não está configurado');
            const backup = await backupRunner(repo);
            backupInfo = `backup prévio: ${backup.mirror}\nmetadata: ${backup.metadata}`;
            secretHits = (0, exports.scanBareRepoSecrets)(backup.mirror);
            if (secretHits.length)
                throw new Error(`bloqueado: possíveis segredos no histórico antes de tornar público: ${secretHits.slice(0, 8).join(', ')}`);
        }
        const plan = [
            `PLANO: tornar ${repo} ${target === 'public' ? 'PÚBLICO' : 'privado'}`,
            `estado atual: ${isPrivate ? 'privado' : 'público'}`,
            target === 'public' ? 'impacto irreversível na prática: qualquer pessoa poderá ler código/histórico a partir da publicação' : 'impacto: acesso público será removido; clones externos existentes não são apagados',
            backupInfo || 'backup prévio: obrigatório na execução para público',
            target === 'public' ? `scanner de segredos no histórico espelhado: ${dryRun ? 'será executado antes da escrita real' : 'limpo'}` : 'scanner de segredos: não exigido para privar, mas confirmação continua',
            'verificação: ler repositório depois e comparar private esperado',
        ].filter(Boolean).join('\n');
        if (dryRun)
            return `${plan}\ndry-run: nenhuma escrita remota nem backup executado`;
        const ok = await confirm(plan);
        if (!ok)
            throw new Error('ação não confirmada');
        return this.write('repo-visibility', repo, { target }, taskId, async () => {
            await this.github.updateRepo(repo, { private: target === 'private' });
            const after = await this.github.repo(repo);
            const expected = target === 'private';
            if (Boolean(after.private) !== expected)
                throw new Error(`verificação divergiu: private lido=${after.private}; esperado=${expected}`);
            return (0, util_1.truncate)(`verificado: ${repo} agora está ${target === 'public' ? 'público' : 'privado'}\n${backupInfo}`, 1400);
        });
    }
}
exports.GitHubRepoAdmin = GitHubRepoAdmin;
