"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.quickValidateAfterEdit = exports.scanTrackedSecrets = exports.publicationGate = exports.HIGH_RISK_SECRET = exports.validateProject = exports.runCommands = exports.detectProject = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_child_process_1 = require("node:child_process");
const redact_1 = require("./redact");
const util_1 = require("./util");
const npmExe = () => process.platform === 'win32' ? 'npm.cmd' : 'npm';
const readPackage = (workspace) => {
    try {
        return JSON.parse(node_fs_1.default.readFileSync(node_path_1.default.join(workspace, 'package.json'), 'utf8'));
    }
    catch {
        return undefined;
    }
};
const detectProject = (workspace) => {
    const commands = [];
    const pkg = readPackage(workspace);
    if (pkg?.scripts) {
        for (const kind of ['lint', 'test', 'build']) {
            if (pkg.scripts[kind])
                commands.push({ kind, command: process.platform === 'win32' ? ['cmd.exe', '/d', '/s', '/c', `npm run ${kind}`] : [npmExe(), 'run', kind], label: `npm run ${kind}` });
        }
        return { type: 'node', commands };
    }
    if (node_fs_1.default.existsSync(node_path_1.default.join(workspace, 'pyproject.toml')) || node_fs_1.default.existsSync(node_path_1.default.join(workspace, 'requirements.txt'))) {
        if (node_fs_1.default.existsSync(node_path_1.default.join(workspace, 'pytest.ini')) || node_fs_1.default.existsSync(node_path_1.default.join(workspace, 'tests')))
            commands.push({ kind: 'test', command: ['python', '-m', 'pytest', '-q'], label: 'pytest' });
        return { type: 'python', commands };
    }
    if (node_fs_1.default.existsSync(node_path_1.default.join(workspace, 'Cargo.toml'))) {
        commands.push({ kind: 'lint', command: ['cargo', 'clippy', '--', '-D', 'warnings'], label: 'cargo clippy' });
        commands.push({ kind: 'test', command: ['cargo', 'test'], label: 'cargo test' });
        commands.push({ kind: 'build', command: ['cargo', 'check'], label: 'cargo check' });
        return { type: 'rust', commands };
    }
    if (node_fs_1.default.existsSync(node_path_1.default.join(workspace, 'go.mod'))) {
        commands.push({ kind: 'test', command: ['go', 'test', './...'], label: 'go test' });
        commands.push({ kind: 'build', command: ['go', 'build', './...'], label: 'go build' });
        return { type: 'go', commands };
    }
    if (node_fs_1.default.existsSync(node_path_1.default.join(workspace, 'Makefile'))) {
        commands.push({ kind: 'test', command: ['make', 'test'], label: 'make test' });
        return { type: 'make', commands };
    }
    return { type: 'desconhecido', commands };
};
exports.detectProject = detectProject;
const runCommands = (workspace, commands, timeoutMs = 30000, maxChars = 3500, env = process.env) => {
    const ran = [];
    const outputs = [];
    let ok = true;
    for (const item of commands) {
        ran.push(item.label);
        const started = Date.now();
        const r = (0, node_child_process_1.spawnSync)(item.command[0], item.command.slice(1), {
            cwd: workspace,
            encoding: 'utf8',
            timeout: timeoutMs,
            killSignal: 'SIGKILL',
            maxBuffer: 512 * 1024,
            env: { ...env, NO_COLOR: '1', CI: '1' },
        });
        const text = `${r.stdout || ''}${r.stderr || ''}`.trim();
        const status = r.error ? `erro ${r.error.message}` : `exit ${r.status ?? 'sinal'}`;
        outputs.push(`$ ${item.label} — ${status} (${Date.now() - started}ms)\n${(0, util_1.truncate)((0, redact_1.redact)(text || '(sem saída)'), 1200)}`);
        if (r.error || r.status !== 0) {
            ok = false;
            break;
        }
    }
    return { ok, ran, output: (0, util_1.truncate)(outputs.join('\n\n') || 'nenhum comando disponível', maxChars) };
};
exports.runCommands = runCommands;
const validateProject = (workspace, kinds = ['lint', 'test', 'build'], env = process.env, timeoutMs) => {
    const info = (0, exports.detectProject)(workspace);
    const selected = kinds.map((kind) => info.commands.find((cmd) => cmd.kind === kind)).filter(Boolean);
    if (!selected.length)
        return { ok: true, ran: [], output: `projeto ${info.type}: nenhum comando de validação detectado` };
    return (0, exports.runCommands)(workspace, selected, timeoutMs, undefined, env);
};
exports.validateProject = validateProject;
exports.HIGH_RISK_SECRET = /(ghp_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;
const publicationGate = (workspace, branch, env, expectedSha) => {
    const git = (args, allowed = [0]) => {
        const result = (0, node_child_process_1.spawnSync)('git', args, { cwd: workspace, env: { ...env, GIT_NO_REPLACE_OBJECTS: '1' }, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024 });
        if (result.error || !allowed.includes(result.status ?? -1))
            throw new Error(`publicação bloqueada: não foi possível verificar ${args[0]}`);
        return result.stdout.trim();
    };
    const snapshot = () => {
        if (git(['rev-parse', '--show-prefix']))
            throw new Error('publicação bloqueada: execute na raiz do repositório');
        if (git(['symbolic-ref', '--short', 'HEAD']) !== branch)
            throw new Error('publicação bloqueada: selecione a branch que será publicada');
        if (git(['status', '--porcelain', '--untracked-files=all']))
            throw new Error('publicação bloqueada: a branch precisa estar com a árvore limpa');
        return git(['rev-parse', 'HEAD']);
    };
    const sha = snapshot();
    if (expectedSha !== undefined && sha !== expectedSha)
        throw new Error('publicação bloqueada: HEAD local não corresponde ao commit da branch remota do PR');
    if (git(['rev-parse', '--is-shallow-repository']) !== 'false')
        throw new Error('publicação bloqueada: clone raso não permite conferir o histórico completo');
    const revisions = git(['rev-list', '--max-count=2001', sha]).split('\n');
    if (revisions.length > 2000)
        throw new Error('publicação bloqueada: histórico excede o limite da checagem local (2000 commits)');
    if (git(['log', '-1', '--format=%H', sha, '--', ':(glob)**/.env', ':(glob)**/.env.*',
        ':(glob)**/*.pem', ':(glob)**/*.key', ':(glob)**/vault.json', ':(glob,exclude)**/.env.example'])) {
        throw new Error('publicação bloqueada: possível arquivo de credenciais no histórico');
    }
    for (let start = 0; start < revisions.length; start += 100) {
        const batch = revisions.slice(start, start + 100);
        if (git(['grep', '-l', '-I', '-E', exports.HIGH_RISK_SECRET.source, ...batch, '--'], [0, 1])) {
            throw new Error('publicação bloqueada: possível segredo no conteúdo do histórico');
        }
    }
    const validation = (0, exports.validateProject)(workspace, ['lint', 'test'], env);
    if (!validation.ok)
        throw new Error(`publicação bloqueada: validação falhou\n${validation.output}`);
    if (snapshot() !== sha)
        throw new Error('publicação bloqueada: HEAD mudou durante a validação');
    return { sha, output: validation.output };
};
exports.publicationGate = publicationGate;
const scanTrackedSecrets = (workspace) => {
    const ls = (0, node_child_process_1.spawnSync)('git', ['ls-files'], { cwd: workspace, encoding: 'utf8', timeout: 10000, maxBuffer: 1024 * 1024 });
    if (ls.error || ls.status !== 0)
        return [];
    const hits = [];
    for (const rel of ls.stdout.split(/\r?\n/).filter(Boolean).slice(0, 3000)) {
        if (/\.(png|jpg|jpeg|gif|webp|zip|gz|sqlite|db|bin|exe|dll)$/i.test(rel))
            continue;
        try {
            const file = node_path_1.default.join(workspace, rel);
            const stat = node_fs_1.default.statSync(file);
            if (!stat.isFile() || stat.size > 512 * 1024)
                continue;
            const text = node_fs_1.default.readFileSync(file, 'utf8');
            if (exports.HIGH_RISK_SECRET.test(text))
                hits.push(rel);
            if (hits.length >= 20)
                break;
        }
        catch { /* arquivo pode ter sumido entre ls-files e leitura */ }
    }
    return hits;
};
exports.scanTrackedSecrets = scanTrackedSecrets;
const quickValidateAfterEdit = (workspace, file) => {
    const ext = node_path_1.default.extname(file).toLowerCase();
    if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
        const r = (0, node_child_process_1.spawnSync)(process.execPath, ['--check', file], { cwd: workspace, encoding: 'utf8', timeout: 8000 });
        if (r.error || r.status !== 0)
            return `validação rápida falhou: ${(0, util_1.truncate)((0, redact_1.redact)(`${r.stdout || ''}${r.stderr || ''}`), 800)}`;
        return 'validação rápida: sintaxe JS ok';
    }
    const pkg = readPackage(workspace);
    if ((ext === '.ts' || ext === '.tsx') && pkg?.scripts?.build)
        return 'validação rápida: TypeScript alterado; rode /validar build';
    return 'validação rápida: sem validador específico; rode /validar quando necessário';
};
exports.quickValidateAfterEdit = quickValidateAfterEdit;
