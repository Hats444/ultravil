"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseGithubMutation = exports.GitHubMutations = void 0;
const util_1 = require("../core/util");
const redact_1 = require("../core/redact");
const branchName = (value, field = 'branch') => {
    if (!value || value.length > 180 || /[\s~^:?*[\]\\]/.test(value) || value.includes('..') || value.startsWith('/') || value.endsWith('/') || value.endsWith('.lock')) {
        throw new Error(`${field} inválido para branch GitHub`);
    }
    return value;
};
const filePath = (value) => {
    if (!value || value.length > 400 || value.startsWith('/') || value.includes('\\') || value.split('/').some((x) => !x || x === '.' || x === '..')) {
        throw new Error('caminho de arquivo GitHub inválido');
    }
    return value;
};
const assertNoSecrets = (input) => {
    for (const [key, value] of Object.entries(input)) {
        if (typeof value !== 'string')
            continue;
        if ((0, redact_1.redact)(value) !== value)
            throw new Error(`conteúdo bloqueado: possível segredo em ${key}; remova antes de enviar ao GitHub`);
    }
};
const b64decode = (value) => Buffer.from(value.replace(/\s/g, ''), 'base64').toString('utf8');
class GitHubMutations {
    github;
    store;
    validatePublication;
    constructor(github, store, validatePublication) {
        this.github = github;
        this.store = store;
        this.validatePublication = validatePublication;
    }
    effectKey(identity, taskId) {
        const ordered = Object.fromEntries(Object.entries(identity).sort(([a], [b]) => a.localeCompare(b)));
        return (0, util_1.sha256)(JSON.stringify([taskId ?? null, ordered]));
    }
    priorEffect(key, taskId) {
        const uncertain = taskId && this.store?.uncertainGithubEffect(taskId);
        if (uncertain)
            throw new Error(`efeito GitHub incerto (${uncertain}); confira o estado remoto antes de continuar`);
        const prior = this.store?.db.get('SELECT receipt FROM github_effects WHERE effect_key=?', [key]);
        if (prior?.receipt === null)
            throw new Error(`efeito GitHub incerto (${key}); confira o estado remoto antes de continuar`);
        if (taskId && typeof prior?.receipt === 'string')
            return prior.receipt;
    }
    async journalEffect(key, taskId, perform) {
        const store = this.store;
        if (!store)
            return perform();
        const prior = this.priorEffect(key, taskId);
        if (prior !== undefined)
            return prior;
        const claim = store.db.run('INSERT INTO github_effects(effect_key,task_id,receipt) VALUES(?,?,NULL) ON CONFLICT(effect_key) DO UPDATE SET receipt=NULL WHERE receipt IS NOT NULL', [key, taskId ?? null]);
        if (!claim.changes)
            throw new Error(`efeito GitHub incerto (${key}); confira o estado remoto`);
        try {
            const result = await perform();
            store.db.run('UPDATE github_effects SET receipt=? WHERE effect_key=?', [(0, redact_1.redact)(result), key]);
            return result;
        }
        catch (err) {
            throw new Error(`efeito GitHub incerto (${key}); confira o estado remoto: ${(0, redact_1.redact)(err instanceof Error ? err.message : String(err))}`);
        }
    }
    recordExternalWrite(identity, taskId, perform) {
        return this.journalEffect(this.effectKey(identity, taskId), taskId, perform);
    }
    async guardedWrite(repo, identity, plan, opts, perform) {
        if (opts.dryRun)
            return `${plan}\nDRY-RUN: nada foi escrito no GitHub.`;
        const key = this.effectKey({ repo: repo.toLowerCase(), ...identity }, opts.taskId);
        const prior = this.priorEffect(key, opts.taskId);
        if (prior !== undefined)
            return prior;
        if (!await opts.confirm(plan))
            throw new Error('ação não confirmada; nada foi escrito no GitHub');
        return this.journalEffect(key, opts.taskId, perform);
    }
    async createRelease(repo, tag, title, body, opts) {
        branchName(tag, 'tag');
        if (tag.split('/').some((part) => !part || part.startsWith('.')) || !title.trim() || [tag, title, body].some((part) => (0, redact_1.redact)(part) !== part)) {
            throw new Error('release exige tag existente, título e texto sem credenciais');
        }
        await this.assertWritable(repo);
        await this.github.gitRef(repo, `tags/${tag}`);
        const plan = `PLANO: publicar release em ${repo}, tag ${tag}, título: ${(0, util_1.truncate)(title, 120)}.`;
        return this.guardedWrite(repo, { kind: 'release-create', tag, title, body }, plan, opts, async () => {
            const response = await this.github.createRelease(repo, tag, title, body);
            if (response.tag_name !== tag || !Number.isSafeInteger(response.id))
                throw new Error('GitHub não confirmou o release esperado');
            return `${plan}\nRelease criado: ${response.id} ${(0, redact_1.redact)(response.html_url || '')}`;
        });
    }
    async createRuleset(repo, name, ref, opts) {
        const branch = branchName(ref);
        if (!name.trim() || name.length > 100 || [branch, name].some((part) => (0, redact_1.redact)(part) !== part))
            throw new Error('nome de ruleset inválido');
        await this.assertWritable(repo, true);
        await this.github.branch(repo, branch);
        await this.github.rulesets(repo);
        const plan = `PLANO: ativar ruleset ${name} em ${repo}:${branch}; bloquear exclusão e force-push (sem bypass configurado).`;
        return this.guardedWrite(repo, { kind: 'ruleset-create', name, branch }, plan, opts, async () => {
            const response = await this.github.createRuleset(repo, name, branch);
            if (response.name !== name || !Number.isSafeInteger(response.id))
                throw new Error('GitHub não confirmou o ruleset esperado');
            const verified = await this.github.rulesets(repo, response.id);
            if (verified.id !== response.id || verified.name !== name)
                throw new Error('GitHub não confirmou o ruleset na leitura após criar');
            return `${plan}\nRuleset criado: ${response.id}`;
        });
    }
    async assertWritable(repo, admin = false) {
        const details = await this.github.repo(repo);
        if (details.archived || details.permissions?.push === false || (admin && details.permissions?.admin === false))
            throw new Error('repositório arquivado ou sem permissão necessária');
    }
    async dispatchWorkflow(repo, workflow, ref, opts) {
        if (!/^(?:\d+|[\w.-]+\.ya?ml)$/.test(workflow))
            throw new Error('use ID ou nome do arquivo YAML do workflow');
        const branch = branchName(ref);
        await this.assertWritable(repo);
        const target = await this.github.workflow(repo, workflow);
        if (target.state !== 'active' || !Number.isSafeInteger(target.id))
            throw new Error('workflow não está ativo ou não foi encontrado');
        await this.github.branch(repo, branch);
        const plan = `PLANO: disparar workflow ${target.id} (${workflow}) em ${repo}:${branch}, sem parâmetros. Pode executar jobs remotos.`;
        if (opts.dryRun)
            return `${plan}\nDRY-RUN: nenhum workflow disparado.`;
        return this.guardedWrite(repo, { kind: 'workflow-dispatch', workflow: target.id, branch }, plan, opts, async () => {
            await this.github.dispatchWorkflow(repo, String(target.id), branch);
            this.store?.audit('github.workflow_dispatched', { repo, workflow: target.id, branch });
            return `${plan}\nDispatch aceito pelo GitHub; acompanhe em /github actions ${repo}.`;
        });
    }
    async precheck(input) {
        const repo = await this.github.repo(input.repo);
        if (repo.archived)
            throw new Error(`repositório arquivado: ${input.repo}`);
        const out = {
            repo: input.repo,
            private: Boolean(repo.private),
            defaultBranch: repo.default_branch,
            pushPermission: repo.permissions?.push !== false,
        };
        if (input.kind === 'issue-create' && repo.has_issues === false)
            throw new Error(`issues desativadas em ${input.repo}`);
        if (input.kind === 'issue-comment' || input.kind === 'issue-edit' || input.kind === 'issue-close' || input.kind === 'issue-reopen') {
            const issue = await this.github.issue(input.repo, Number(input.issueNumber));
            out.issueState = issue.state;
            out.issueTitle = issue.title;
            if (input.kind === 'issue-close' && issue.state === 'closed')
                throw new Error(`issue #${input.issueNumber} já está fechada`);
            if (input.kind === 'issue-reopen' && issue.state === 'open')
                throw new Error(`issue #${input.issueNumber} já está aberta`);
        }
        if (input.kind === 'branch-create') {
            if (!out.pushPermission)
                throw new Error('token sem permissão de push no repositório');
            const base = input.base || String(repo.default_branch || 'main');
            const ref = await this.github.gitRef(input.repo, `heads/${base}`);
            out.base = base;
            out.baseSha = ref.object?.sha;
            const exists = await this.github.gitRef(input.repo, `heads/${input.branch}`).catch((err) => /404/.test(err instanceof Error ? err.message : String(err)) ? undefined : Promise.reject(err));
            if (exists)
                throw new Error(`branch já existe: ${input.branch}`);
        }
        if (input.kind === 'upsert-file') {
            if (!out.pushPermission)
                throw new Error('token sem permissão de push no repositório');
            const branch = branchName(String(input.branch || repo.default_branch || 'main'));
            const info = await this.github.branch(input.repo, branch);
            out.branch = branch;
            out.protected = Boolean(info.protected);
            out.isDefaultBranch = branch === repo.default_branch;
            if (out.protected && !input.allowProtectedBranch)
                throw new Error(`branch protegida: ${branch}; escrita bloqueada`);
            if (out.isDefaultBranch && !input.allowDefaultBranch)
                throw new Error(`escrita direta na branch padrão bloqueada: ${branch}; use uma branch de trabalho`);
            const existing = await this.github.content(input.repo, String(input.path), branch).catch((err) => /404/.test(err instanceof Error ? err.message : String(err)) ? undefined : Promise.reject(err));
            if (existing?.sha) {
                const previous = typeof existing.content === 'string' ? b64decode(existing.content) : '';
                if ((0, redact_1.redact)(previous) !== previous)
                    throw new Error('arquivo atual parece conter segredo; backup/escrita automática bloqueados');
                out.existingSha = existing.sha;
                out.existingBytes = Buffer.byteLength(previous, 'utf8');
                out.previousContent = previous;
            }
        }
        if (input.kind === 'pr-create') {
            if (!out.pushPermission)
                throw new Error('token sem permissão de push no repositório');
            const head = branchName(String(input.branch), 'head');
            out.headSha = (await this.github.branch(input.repo, head)).commit?.sha;
            out.head = head;
            out.base = input.base || repo.default_branch || 'main';
            const open = await this.github.pulls(input.repo, 100);
            const duplicate = open.find((pr) => pr.head?.ref === head && pr.base?.ref === out.base);
            if (duplicate)
                throw new Error(`já existe PR aberto de ${head} para ${String(out.base)}: #${duplicate.number}`);
        }
        if (input.kind === 'pr-edit' || input.kind === 'pr-close' || input.kind === 'pr-reopen' || input.kind === 'pr-review' || input.kind === 'pr-merge') {
            if (!out.pushPermission)
                throw new Error('token sem permissão de push no repositório');
            const pr = await this.github.pull(input.repo, Number(input.issueNumber));
            out.prState = pr.state;
            out.prTitle = pr.title;
            out.prHead = pr.head?.ref;
            out.prBase = pr.base?.ref;
            out.prDraft = Boolean(pr.draft);
            if (input.kind === 'pr-close' && pr.state === 'closed')
                throw new Error(`PR #${input.issueNumber} já está fechado`);
            if (input.kind === 'pr-reopen' && pr.state === 'open')
                throw new Error(`PR #${input.issueNumber} já está aberto`);
            if (input.kind === 'pr-reopen' && pr.merged)
                throw new Error(`PR #${input.issueNumber} já foi mergeado e não pode ser reaberto`);
            if ((input.kind === 'pr-review' || input.kind === 'pr-merge') && pr.state !== 'open')
                throw new Error(`PR #${input.issueNumber} não está aberto`);
            if ((input.kind === 'pr-review' || input.kind === 'pr-merge') && pr.draft)
                throw new Error(`PR #${input.issueNumber} é rascunho; operação bloqueada`);
            if (input.kind === 'pr-merge') {
                out.mergeable = pr.mergeable;
                out.mergeableState = pr.mergeable_state;
                if (pr.merged)
                    throw new Error(`PR #${input.issueNumber} já foi mergeado`);
                if (pr.mergeable !== true)
                    throw new Error(`PR #${input.issueNumber} não está mergeável agora (${pr.mergeable_state || 'estado indeterminado'}); escrita bloqueada`);
            }
        }
        return out;
    }
    validate(input) {
        const kinds = ['issue-create', 'issue-comment', 'branch-create', 'upsert-file', 'pr-create', 'issue-edit', 'issue-close', 'issue-reopen', 'pr-edit', 'pr-close', 'pr-reopen', 'pr-review', 'pr-merge', 'rollback-file'];
        if (!kinds.includes(input.kind))
            throw new Error(`tipo de mutação GitHub desconhecido: ${String(input.kind)}`);
        if (!/^[\w.-]+\/[\w.-]+$/.test(input.repo || ''))
            throw new Error('uso de repositório inválido; esperado dono/nome');
        assertNoSecrets(input);
        if (input.kind === 'issue-create' && !input.title?.trim())
            throw new Error('issue-create exige title');
        if (input.kind === 'issue-comment') {
            if (!Number.isInteger(input.issueNumber) || Number(input.issueNumber) <= 0)
                throw new Error('issue-comment exige issueNumber positivo');
            if (!input.body?.trim())
                throw new Error('issue-comment exige body');
        }
        if (input.kind === 'branch-create')
            branchName(String(input.branch || ''));
        if (input.kind === 'upsert-file') {
            filePath(String(input.path || ''));
            if (!input.message?.trim())
                throw new Error('upsert-file exige message de commit');
            if (input.content === undefined)
                throw new Error('upsert-file exige content');
        }
        if (input.kind === 'pr-create') {
            branchName(String(input.branch || ''), 'head');
            if (!input.title?.trim())
                throw new Error('pr-create exige title');
        }
        if (input.kind === 'issue-edit' || input.kind === 'issue-close' || input.kind === 'issue-reopen' || input.kind === 'pr-edit' || input.kind === 'pr-close' || input.kind === 'pr-reopen' || input.kind === 'pr-review' || input.kind === 'pr-merge') {
            if (!Number.isInteger(input.issueNumber) || Number(input.issueNumber) <= 0)
                throw new Error(`${input.kind} exige issueNumber positivo`);
        }
        if ((input.kind === 'issue-edit' || input.kind === 'pr-edit') && !input.title?.trim() && input.body === undefined)
            throw new Error(`${input.kind} exige title ou body`);
        if (input.kind === 'pr-review' && !['COMMENT', 'APPROVE', 'REQUEST_CHANGES'].includes(String(input.reviewEvent)))
            throw new Error('pr-review exige reviewEvent COMMENT|APPROVE|REQUEST_CHANGES');
        if (input.kind === 'pr-merge' && !['merge', 'squash', 'rebase'].includes(String(input.mergeMethod)))
            throw new Error('pr-merge exige mergeMethod merge|squash|rebase');
        if (input.kind === 'rollback-file' && !input.backupId)
            throw new Error('rollback-file exige backupId');
    }
    plan(input, pre) {
        const lines = [
            `plano GitHub: ${input.kind}`,
            `repositório: ${input.repo} (${pre.private ? 'privado' : 'público'})`,
        ];
        if (input.kind === 'issue-create')
            lines.push(`impacto: criar issue pública/visível no repositório`, `título: ${(0, util_1.truncate)(input.title || '', 120)}`);
        if (input.kind === 'issue-comment')
            lines.push(`impacto: comentar na issue #${input.issueNumber} (${(0, util_1.truncate)(String(pre.issueTitle || ''), 80)})`);
        if (input.kind === 'branch-create')
            lines.push(`impacto: criar branch ${input.branch} a partir de ${pre.base}@${String(pre.baseSha || '').slice(0, 8)}`);
        if (input.kind === 'upsert-file')
            lines.push(`impacto: commit em ${pre.branch}:${input.path}`, pre.existingSha ? `arquivo existente será substituído; backup local será gravado antes` : `arquivo novo será criado`);
        if (input.kind === 'pr-create')
            lines.push(`impacto: abrir PR de ${pre.head} para ${pre.base}`, `título: ${(0, util_1.truncate)(input.title || '', 120)}`, 'antes de escrever: validar a branch correspondente no workspace (scanner, lint e testes locais)');
        if (input.kind === 'issue-edit')
            lines.push(`impacto: editar issue/PR #${input.issueNumber} (${(0, util_1.truncate)(String(pre.issueTitle || ''), 80)})`);
        if (input.kind === 'issue-close')
            lines.push(`impacto: fechar issue/PR #${input.issueNumber} (${(0, util_1.truncate)(String(pre.issueTitle || ''), 80)})`);
        if (input.kind === 'issue-reopen')
            lines.push(`impacto: reabrir issue/PR #${input.issueNumber} (${(0, util_1.truncate)(String(pre.issueTitle || ''), 80)})`);
        if (input.kind === 'pr-edit')
            lines.push(`impacto: editar PR #${input.issueNumber} (${(0, util_1.truncate)(String(pre.prTitle || ''), 80)})`);
        if (input.kind === 'pr-close')
            lines.push(`impacto: fechar PR #${input.issueNumber} sem merge (${(0, util_1.truncate)(String(pre.prTitle || ''), 80)})`);
        if (input.kind === 'pr-reopen')
            lines.push(`impacto: reabrir PR #${input.issueNumber} fechado sem merge (${(0, util_1.truncate)(String(pre.prTitle || ''), 80)})`);
        if (input.kind === 'pr-review')
            lines.push(`impacto: registrar review ${input.reviewEvent} no PR #${input.issueNumber}`);
        if (input.kind === 'pr-merge')
            lines.push(`impacto irreversível na prática: merge ${input.mergeMethod} do PR #${input.issueNumber} em ${pre.prBase}`, `estado mergeável: ${pre.mergeableState || 'verificado'}`);
        if (input.backupId)
            lines.push(`rollback: usar backup local ${input.backupId}`);
        lines.push('precheck: repositório acessível, permissões/branch/issue verificadas', 'proteções: token só no header; conteúdo com segredo bloqueado; dry-run não escreve');
        return lines.join('\n');
    }
    async perform(input, pre) {
        if (input.kind === 'issue-create')
            return this.github.createIssue(input.repo, String(input.title), input.body || '');
        if (input.kind === 'issue-comment')
            return this.github.commentIssue(input.repo, Number(input.issueNumber), String(input.body));
        if (input.kind === 'branch-create')
            return this.github.createRef(input.repo, `refs/heads/${input.branch}`, String(pre.baseSha));
        if (input.kind === 'upsert-file')
            return this.github.upsertContent(input.repo, String(input.path), String(input.content), String(input.message), String(pre.branch), pre.existingSha);
        if (input.kind === 'pr-create')
            return this.github.createPull(input.repo, String(input.branch), String(pre.base), String(input.title), input.body || '');
        if (input.kind === 'issue-edit')
            return this.github.updateIssue(input.repo, Number(input.issueNumber), { ...(input.title ? { title: input.title } : {}), ...(input.body !== undefined ? { body: input.body } : {}) });
        if (input.kind === 'issue-close')
            return this.github.updateIssue(input.repo, Number(input.issueNumber), { state: 'closed' });
        if (input.kind === 'issue-reopen')
            return this.github.updateIssue(input.repo, Number(input.issueNumber), { state: 'open' });
        if (input.kind === 'pr-edit')
            return this.github.updatePull(input.repo, Number(input.issueNumber), { ...(input.title ? { title: input.title } : {}), ...(input.body !== undefined ? { body: input.body } : {}) });
        if (input.kind === 'pr-close')
            return this.github.updatePull(input.repo, Number(input.issueNumber), { state: 'closed' });
        if (input.kind === 'pr-reopen')
            return this.github.updatePull(input.repo, Number(input.issueNumber), { state: 'open' });
        if (input.kind === 'pr-review')
            return this.github.createReview(input.repo, Number(input.issueNumber), input.body || '', input.reviewEvent || 'COMMENT');
        return this.github.mergePull(input.repo, Number(input.issueNumber), input.mergeMethod || 'squash', input.title);
    }
    async verify(input, pre, response) {
        if (input.kind === 'issue-create') {
            const issue = await this.github.issue(input.repo, Number(response.number));
            return issue.title === input.title ? `verificado: issue #${issue.number} criada` : 'verificação divergiu: título lido diferente';
        }
        if (input.kind === 'issue-comment') {
            const comment = await this.github.comment(input.repo, Number(response.id));
            return comment.body === input.body ? `verificado: comentário ${comment.id} criado` : 'verificação divergiu: corpo lido diferente';
        }
        if (input.kind === 'branch-create') {
            const ref = await this.github.gitRef(input.repo, `heads/${input.branch}`);
            return ref.object?.sha === pre.baseSha ? `verificado: branch ${input.branch} criada` : 'verificado: branch criada com SHA posterior';
        }
        if (input.kind === 'upsert-file') {
            const file = await this.github.content(input.repo, String(input.path), String(pre.branch));
            const same = typeof file.content === 'string' && b64decode(file.content) === input.content;
            return same ? `verificado: commit ${String(response.commit?.sha || '').slice(0, 8)} aplicado em ${pre.branch}:${input.path}` : 'verificação divergiu: conteúdo lido diferente';
        }
        if (input.kind === 'issue-edit' || input.kind === 'issue-close' || input.kind === 'issue-reopen') {
            const issue = await this.github.issue(input.repo, Number(input.issueNumber));
            if (input.kind === 'issue-close')
                return issue.state === 'closed' ? `verificado: issue/PR #${issue.number} fechada` : 'verificação divergiu: issue/PR não ficou fechada';
            if (input.kind === 'issue-reopen')
                return issue.state === 'open' ? `verificado: issue/PR #${issue.number} reaberta` : 'verificação divergiu: issue/PR não ficou aberta';
            const titleOk = !input.title || issue.title === input.title;
            const bodyOk = input.body === undefined || issue.body === input.body;
            return titleOk && bodyOk ? `verificado: issue/PR #${issue.number} editada` : 'verificação divergiu: edição lida diferente';
        }
        if (input.kind === 'pr-edit' || input.kind === 'pr-close' || input.kind === 'pr-reopen' || input.kind === 'pr-merge') {
            const pr = await this.github.pull(input.repo, Number(input.issueNumber));
            if (input.kind === 'pr-close')
                return pr.state === 'closed' && !pr.merged ? `verificado: PR #${pr.number} fechado sem merge` : 'verificação divergiu: PR não ficou fechado sem merge';
            if (input.kind === 'pr-reopen')
                return pr.state === 'open' && !pr.merged ? `verificado: PR #${pr.number} reaberto` : 'verificação divergiu: PR não ficou aberto sem merge';
            if (input.kind === 'pr-merge')
                return pr.merged === true || response.merged === true ? `verificado: PR #${pr.number} mergeado` : 'verificação divergiu: PR não consta mergeado';
            const titleOk = !input.title || pr.title === input.title;
            const bodyOk = input.body === undefined || pr.body === input.body;
            return titleOk && bodyOk ? `verificado: PR #${pr.number} editado` : 'verificação divergiu: edição lida diferente';
        }
        if (input.kind === 'pr-review') {
            const reviews = await this.github.reviews(input.repo, Number(input.issueNumber), 100);
            const wanted = input.reviewEvent === 'APPROVE' ? 'APPROVED' : input.reviewEvent === 'REQUEST_CHANGES' ? 'CHANGES_REQUESTED' : 'COMMENTED';
            return reviews.some((r) => r.id === response.id || r.state === wanted) ? `verificado: review ${wanted} registrada no PR #${input.issueNumber}` : 'verificação divergiu: review não encontrada';
        }
        const pr = await this.github.pull(input.repo, Number(response.number));
        return pr.head?.ref === input.branch && pr.base?.ref === pre.base ? `verificado: PR #${pr.number} aberto` : 'verificação divergiu: head/base lidos diferentes';
    }
    async execute(raw, opts) {
        const key = this.effectKey({ ...raw, repo: raw.repo.toLowerCase() }, opts.taskId);
        const prior = !opts.dryRun ? this.priorEffect(key, opts.taskId) : undefined;
        if (prior !== undefined)
            return prior;
        let input = { ...raw };
        if (raw.kind === 'rollback-file') {
            if (!this.store)
                throw new Error('rollback GitHub exige store SQLite');
            const backup = this.store.githubBackup(String(raw.backupId || ''));
            if (!backup)
                throw new Error(`backup GitHub não encontrado: ${raw.backupId}`);
            if (backup.repo !== raw.repo)
                throw new Error(`backup ${raw.backupId} pertence a ${backup.repo}, não a ${raw.repo}`);
            input = {
                ...raw,
                kind: 'upsert-file',
                repo: backup.repo,
                path: backup.path,
                branch: backup.branch,
                content: backup.content,
                message: raw.message || `Rollback Ultravil de ${backup.path}`,
            };
        }
        this.validate(input);
        const pre = await this.precheck(input);
        const plan = this.plan(input, pre);
        if (opts.dryRun) {
            this.store?.audit('github.mutation.dry_run', { kind: input.kind, repo: input.repo, path: input.path, branch: input.branch });
            return `${plan}\nDRY-RUN: nada foi escrito no GitHub.`;
        }
        const ok = await opts.confirm(`${plan}\nConfirmação obrigatória: digite o nome exato do repositório para executar.`);
        if (!ok)
            throw new Error('ação não confirmada; nada foi escrito no GitHub');
        let validation = '';
        if (input.kind === 'pr-create') {
            if (!this.validatePublication || typeof pre.headSha !== 'string' || !pre.headSha) {
                throw new Error('publicação bloqueada: não foi possível validar a branch remota no workspace');
            }
            validation = this.validatePublication(String(pre.head), pre.headSha).output;
            const current = await this.github.branch(input.repo, String(pre.head));
            if (current.commit?.sha !== pre.headSha)
                throw new Error('publicação bloqueada: branch remota mudou durante a validação');
        }
        let backupId;
        if (input.kind === 'upsert-file' && typeof pre.previousContent === 'string') {
            backupId = this.store?.saveGithubBackup(input.repo, String(input.path), String(pre.branch), String(pre.existingSha || ''), String(pre.previousContent));
            if (!backupId)
                throw new Error('backup local obrigatório não pôde ser gravado; escrita abortada');
        }
        return this.journalEffect(key, opts.taskId, async () => {
            const response = await this.perform(input, pre);
            const verification = await this.verify(input, pre, response);
            this.store?.audit('github.mutation.executed', { kind: input.kind, repo: input.repo, path: input.path, branch: input.branch, backupId, verification });
            const url = response.html_url || response.content?.html_url || response.commit?.html_url || '';
            return `${plan}${validation ? `\n${validation}` : ''}\nexecução: concluída\nbackup: ${backupId || 'não aplicável'}\n${verification}${url ? `\nurl: ${url}` : ''}`;
        });
    }
}
exports.GitHubMutations = GitHubMutations;
const parseGithubMutation = (parts) => {
    const args = [...parts];
    const dryRun = args.includes('--dry-run');
    const allowDefaultBranch = args.includes('--allow-default');
    const allowProtectedBranch = args.includes('--allow-protected');
    const clean = args.filter((x) => !['--dry-run', '--allow-default', '--allow-protected'].includes(x));
    const kind = clean[0];
    const repo = clean[1] || '';
    if (kind === 'issue-create') {
        const [, , title, ...body] = clean;
        return { dryRun, input: { kind, repo, title, body: body.join(' ') } };
    }
    if (kind === 'issue-comment') {
        const [, , n, ...body] = clean;
        return { dryRun, input: { kind, repo, issueNumber: Number(n), body: body.join(' ') } };
    }
    if (kind === 'branch-create') {
        const [, , branch, base] = clean;
        return { dryRun, input: { kind, repo, branch, base } };
    }
    if (kind === 'upsert-file') {
        const [, , branch, file, message, ...content] = clean;
        return { dryRun, input: { kind, repo, branch, path: file, message, content: content.join(' '), allowDefaultBranch, allowProtectedBranch } };
    }
    if (kind === 'pr-create') {
        const [, , branch, base, title, ...body] = clean;
        return { dryRun, input: { kind, repo, branch, base, title, body: body.join(' ') } };
    }
    if (kind === 'issue-edit' || kind === 'pr-edit') {
        const [, , n, title, ...body] = clean;
        return { dryRun, input: { kind, repo, issueNumber: Number(n), title: title === '-' ? undefined : title, body: body.length ? body.join(' ') : undefined } };
    }
    if (kind === 'issue-close' || kind === 'issue-reopen' || kind === 'pr-close' || kind === 'pr-reopen') {
        const [, , n] = clean;
        return { dryRun, input: { kind, repo, issueNumber: Number(n) } };
    }
    if (kind === 'pr-review') {
        const [, , n, event, ...body] = clean;
        return { dryRun, input: { kind, repo, issueNumber: Number(n), reviewEvent: String(event || '').toUpperCase(), body: body.join(' ') } };
    }
    if (kind === 'pr-merge') {
        const [, , n, method, title] = clean;
        return { dryRun, input: { kind, repo, issueNumber: Number(n), mergeMethod: method, title } };
    }
    if (kind === 'rollback-file') {
        const [, , backupId, ...message] = clean;
        return { dryRun, input: { kind, repo, backupId, message: message.join(' ') || undefined } };
    }
    throw new Error('uso: /github mutation <issue-create|issue-comment|branch-create|upsert-file|pr-create|issue-edit|issue-close|issue-reopen|pr-edit|pr-close|pr-reopen|pr-review|pr-merge|rollback-file> ... [--dry-run]');
};
exports.parseGithubMutation = parseGithubMutation;
