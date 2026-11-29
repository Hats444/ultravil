"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.inspectShell = exports.hasShellControlChars = exports.parseShellTokens = exports.decide = void 0;
const decide = (mode, risk, description) => {
    if (mode === 'plan') {
        if (risk === 'leitura')
            return { allowed: true, needsConfirmation: false, reason: 'leitura permitida em plan' };
        return { allowed: false, needsConfirmation: false, reason: 'modo plan é somente leitura/planejamento' };
    }
    if (risk === 'destrutiva') {
        return { allowed: true, needsConfirmation: true, reason: `ação destrutiva exige confirmação explícita: ${description}` };
    }
    if (mode === 'ask') {
        if (risk === 'leitura')
            return { allowed: true, needsConfirmation: false, reason: 'leitura permitida' };
        return { allowed: true, needsConfirmation: true, reason: `${risk} exige confirmação em modo ask` };
    }
    if (risk === 'leitura' || risk === 'escrita') {
        return { allowed: true, needsConfirmation: false, reason: `${risk} permitida em auto` };
    }
    return { allowed: true, needsConfirmation: true, reason: 'ação sensível continua exigindo confirmação em auto' };
};
exports.decide = decide;
const parseShellTokens = (command) => {
    const tokens = [];
    let cur = '';
    let quote;
    let escaped = false;
    for (const ch of command.trim()) {
        if (escaped) {
            cur += ch;
            escaped = false;
            continue;
        }
        if (ch === '\\') {
            escaped = true;
            continue;
        }
        if (quote) {
            if (ch === quote)
                quote = undefined;
            else
                cur += ch;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (/\s/.test(ch)) {
            if (cur)
                tokens.push(cur);
            cur = '';
        }
        else {
            cur += ch;
        }
    }
    if (quote)
        throw new Error('aspas não fechadas no comando');
    if (escaped)
        cur += '\\';
    if (cur)
        tokens.push(cur);
    return tokens;
};
exports.parseShellTokens = parseShellTokens;
const hasShellControlChars = (command) => /[|&;<>()`]|\$\{|&&|\|\||\n|\r/.test(command);
exports.hasShellControlChars = hasShellControlChars;
const BLOCKED_EXECUTABLES = new Set([
    'sudo', 'su', 'rm', 'rmdir', 'dd', 'mkfs', 'shutdown', 'reboot', 'halt', 'poweroff', 'kill', 'pkill', 'chmod', 'chown', 'curl', 'wget', 'ssh', 'scp', 'nc', 'python', 'python3', 'perl', 'ruby', 'php', 'sh', 'bash', 'zsh', 'fish', 'eval', 'exec', 'npm', 'npx', 'git-remote', 'gh',
]);
const READONLY_COMMANDS = new Set(['pwd', 'ls', 'cat', 'head', 'tail', 'rg', 'grep', 'find', 'wc', 'date', 'uname', 'node', 'git']);
const READONLY_GIT = new Set(['status', 'diff', 'log', 'branch', 'show', 'rev-parse', 'ls-files']);
const READONLY_NODE = new Set(['--version', '-v']);
const inspectShell = (command) => {
    if (!command.trim())
        return { allowed: false, risk: 'sensivel', reason: 'comando vazio', tokens: [] };
    if ((0, exports.hasShellControlChars)(command)) {
        return { allowed: false, risk: 'sensivel', reason: 'pipes, redirecionamento, substituição e encadeamento são bloqueados no núcleo seguro', tokens: [] };
    }
    const tokens = (0, exports.parseShellTokens)(command);
    const exe = tokens[0]?.replace(/^.*\//, '');
    if (!exe)
        return { allowed: false, risk: 'sensivel', reason: 'executável ausente', tokens };
    if (BLOCKED_EXECUTABLES.has(exe)) {
        return { allowed: false, risk: exe === 'rm' ? 'destrutiva' : 'sensivel', reason: `executável bloqueado na fase 1: ${exe}`, tokens };
    }
    if (!READONLY_COMMANDS.has(exe)) {
        return { allowed: false, risk: 'sensivel', reason: `comando fora da whitelist da fase 1: ${exe}`, tokens };
    }
    if (exe === 'git') {
        const sub = tokens[1] || '';
        if (!READONLY_GIT.has(sub))
            return { allowed: false, risk: 'sensivel', reason: `git ${sub || '(sem subcomando)'} não é somente leitura; GitHub/git de escrita entra na fase 4`, tokens };
        if (tokens.includes('--force') || tokens.includes('-f'))
            return { allowed: false, risk: 'destrutiva', reason: 'flag force bloqueada', tokens };
    }
    if (exe === 'node' && !READONLY_NODE.has(tokens[1] || '')) {
        return { allowed: false, risk: 'sensivel', reason: 'node só é permitido para consultar versão na fase 1', tokens };
    }
    if (tokens.some((x) => x.includes('..') || x.startsWith('/etc') || x.startsWith('/root'))) {
        return { allowed: false, risk: 'sensivel', reason: 'caminho potencialmente fora do workspace bloqueado', tokens };
    }
    return { allowed: true, risk: 'leitura', reason: 'comando somente leitura da whitelist', tokens };
};
exports.inspectShell = inspectShell;
