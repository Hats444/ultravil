"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseFallbackResponse = exports.validateToolCall = exports.extractFirstObject = exports.fallbackProtocol = exports.toolRegistry = void 0;
const object = (properties, required = []) => ({
    type: 'object', properties, required, additionalProperties: false,
});
const str = (description) => ({ type: 'string', description });
const num = (description) => ({ type: 'number', description });
const bool = (description) => ({ type: 'boolean', description });
const arr = (description) => ({ type: 'array', description, items: { type: 'string' } });
exports.toolRegistry = [
    { name: 'limpar', description: 'Mostra relatório local do Clean Select somente quando pedido explicitamente; não apaga arquivos', risk: 'leitura', parameters: object({}) },
    { name: 'read_file', description: 'Lê trecho de arquivo dentro do workspace', risk: 'leitura', parameters: object({ path: str('caminho relativo'), offset: num('linha inicial'), limit: num('quantidade de linhas') }, ['path']) },
    { name: 'web_search', description: 'Verifica versões atuais, documentação oficial e erros de bibliotecas; retorna links. Envie só termos públicos, nunca arquivos ou segredos.', risk: 'leitura', parameters: object({ query: str('consulta curta, ex.: TypeScript latest version npm'), category: str('web (padrão), wiki, github, youtube, canal, noticias ou apps') }, ['query']) },
    { name: 'deep_research', description: 'Consolida fontes sobre um tema público e salva relatório local com citações. Não envie arquivos ou segredos.', risk: 'leitura', parameters: object({ query: str('tema público curto'), category: str('web, wiki, github, youtube, canal, noticias ou apps') }, ['query']) },
    { name: 'web_fetch', description: 'Lê uma página HTTPS pública e retorna texto limpo e curto como dado não confiável; nunca envie URLs com credenciais', risk: 'leitura', parameters: object({ url: str('URL HTTPS pública') }, ['url']) },
    { name: 'raikken_utility', description: 'Executa o utilitário Raikken já escolhido explicitamente pelo usuário com o texto ou URL fornecido. Sem argumentos.', risk: 'leitura', parameters: object({}) },
    { name: 'list_dir', description: 'Lista arquivos de uma pasta dentro do workspace', risk: 'leitura', parameters: object({ path: str('caminho relativo') }) },
    { name: 'search_files', description: 'Busca texto em arquivos permitidos do workspace', risk: 'leitura', parameters: object({ term: str('termo'), path: str('pasta inicial') }, ['term']) },
    { name: 'write_file', description: 'Escreve arquivo inteiro com checkpoint prévio', risk: 'escrita', parameters: object({ path: str('caminho relativo'), content: str('conteúdo completo') }, ['path', 'content']) },
    { name: 'edit_file', description: 'Substitui texto exato em arquivo com checkpoint prévio', risk: 'escrita', parameters: object({ path: str('caminho relativo'), oldText: str('trecho antigo exato'), newText: str('trecho novo'), replaceAll: bool('substituir todas') }, ['path', 'oldText', 'newText']) },
    { name: 'append_file', description: 'Anexa conteúdo a arquivo com checkpoint prévio', risk: 'escrita', parameters: object({ path: str('caminho relativo'), content: str('conteúdo') }, ['path', 'content']) },
    { name: 'mkdir', description: 'Cria pasta dentro do workspace', risk: 'escrita', parameters: object({ path: str('caminho relativo') }, ['path']) },
    { name: 'stat_file', description: 'Mostra tipo, tamanho e data de modificação de arquivo ou pasta', risk: 'leitura', parameters: object({ path: str('caminho relativo') }, ['path']) },
    { name: 'tree', description: 'Mostra árvore compacta do projeto', risk: 'leitura', parameters: object({ path: str('pasta inicial'), depth: num('profundidade máxima'), limit: num('limite de linhas') }) },
    { name: 'find_files', description: 'Encontra arquivos por trecho do nome/caminho', risk: 'leitura', parameters: object({ pattern: str('trecho ou extensão'), path: str('pasta inicial') }, ['pattern']) },
    { name: 'move_file', description: 'Move/renomeia arquivo com confirmação e checkpoint', risk: 'sensivel', parameters: object({ fromPath: str('origem'), toPath: str('destino') }, ['fromPath', 'toPath']) },
    { name: 'delete_file', description: 'Apaga arquivo único com confirmação e checkpoint restaurável', risk: 'destrutiva', parameters: object({ path: str('caminho relativo') }, ['path']) },
    { name: 'code_symbols', description: 'Lista funções/classes/símbolos indexados, opcionalmente por arquivo ou busca', risk: 'leitura', parameters: object({ path: str('arquivo opcional'), query: str('busca opcional') }) },
    { name: 'code_outline', description: 'Mostra o outline estrutural de símbolos de um arquivo indexado', risk: 'leitura', parameters: object({ path: str('arquivo') }, ['path']) },
    { name: 'code_refs', description: 'Procura referências textuais de um símbolo no projeto', risk: 'leitura', parameters: object({ symbol: str('símbolo') }, ['symbol']) },
    { name: 'project_validate', description: 'Roda validação detectada do projeto: lint/test/build conforme disponível', risk: 'leitura', parameters: object({ kinds: arr('lint, test e/ou build') }) },
    { name: 'memory_search', description: 'Busca memórias duráveis do Ultravil por texto', risk: 'leitura', parameters: object({ query: str('texto de busca') }, ['query']) },
    { name: 'memory_add', description: 'Grava fato durável redigido na memória local do projeto ou global', risk: 'escrita', parameters: object({ text: str('fato durável sem segredos'), global: bool('true para memória global') }, ['text']) },
    { name: 'memory_update', description: 'Atualiza um fato durável existente da memória local pelo id, com redação automática', risk: 'escrita', parameters: object({ id: str('id da memória'), text: str('novo fato durável sem segredos') }, ['id', 'text']) },
    { name: 'git_status', description: 'Mostra status curto do repositório git local', risk: 'leitura', parameters: object({}) },
    { name: 'git_diff', description: 'Mostra diff local, opcionalmente de um arquivo', risk: 'leitura', parameters: object({ path: str('arquivo opcional') }) },
    { name: 'git_branch', description: 'Cria e troca para branch local com nome seguro', risk: 'sensivel', parameters: object({ name: str('nome da branch') }, ['name']) },
    { name: 'git_commit', description: 'Commita somente arquivos explícitos usando Conventional Commits', risk: 'sensivel', parameters: object({ message: str('mensagem conventional'), files: arr('arquivos explícitos') }, ['message', 'files']) },
    { name: 'git_restore', description: 'Restaura arquivo local do git; alterações não commitadas são perdidas', risk: 'destrutiva', parameters: object({ path: str('arquivo') }, ['path']) },
    { name: 'git_push', description: 'Faz push da branch/remoto após confirmação; nunca force push', risk: 'sensivel', parameters: object({ remote: str('remoto'), branch: str('branch opcional') }) },
    { name: 'shell', description: 'Executa comando somente leitura permitido pela whitelist', risk: 'leitura', parameters: object({ command: str('comando') }, ['command']) },
    { name: 'github_repos', description: 'Lista repositórios GitHub acessíveis pelo token configurado', risk: 'leitura', parameters: object({ limit: num('quantidade máxima') }) },
    { name: 'github_repo', description: 'Lê metadados de um repositório GitHub dono/nome', risk: 'leitura', parameters: object({ repo: str('dono/nome') }, ['repo']) },
    { name: 'github_prs', description: 'Lista pull requests abertos de um repositório', risk: 'leitura', parameters: object({ repo: str('dono/nome'), limit: num('quantidade máxima') }, ['repo']) },
    { name: 'github_issues', description: 'Lista issues abertas de um repositório', risk: 'leitura', parameters: object({ repo: str('dono/nome'), limit: num('quantidade máxima') }, ['repo']) },
    { name: 'github_actions', description: 'Lista execuções recentes de Actions de um repositório', risk: 'leitura', parameters: object({ repo: str('dono/nome'), limit: num('quantidade máxima') }, ['repo']) },
    { name: 'github_repo_create', description: 'Cria repositório privado na conta do usuário após precheck, confirmação forte e verificação', risk: 'sensivel', parameters: object({ name: str('nome do repositório'), description: str('descrição opcional') }, ['name']) },
    { name: 'github_repo_visibility', description: 'Muda visibilidade de repositório com permissão admin; tornar público exige backup prévio e scanner de segredos', risk: 'destrutiva', parameters: object({ repo: str('dono/nome'), visibility: str('public ou private') }, ['repo', 'visibility']) },
    { name: 'github_repo_rename', description: 'Renomeia repositório com permissão admin, impacto explícito, confirmação forte e verificação', risk: 'sensivel', parameters: object({ repo: str('dono/nome atual'), nextName: str('novo nome do repositório') }, ['repo', 'nextName']) },
    { name: 'github_repo_archive', description: 'Arquiva ou desarquiva repositório com permissão admin, confirmação forte e verificação', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), archived: bool('true arquiva; false desarquiva') }, ['repo', 'archived']) },
    { name: 'github_repo_delete', description: 'Planeja exclusão de repositório GitHub. apply=true só executa com backup validado, credencial separada, confirmação digitada e verificação 404', risk: 'destrutiva', parameters: object({ repo: str('dono/nome'), apply: bool('false ou omitido para dry-run; true inicia as checagens para excluir') }, ['repo']) },
    { name: 'github_branch_delete', description: 'Apaga branch GitHub somente com backup espelho prévio, bloqueando padrão/protegida e verificando 404', risk: 'destrutiva', parameters: object({ repo: str('dono/nome'), name: str('branch a apagar') }, ['repo', 'name']) },
    { name: 'github_tag_delete', description: 'Apaga tag GitHub somente com backup espelho prévio, confirmação forte e verificação 404', risk: 'destrutiva', parameters: object({ repo: str('dono/nome'), name: str('tag a apagar') }, ['repo', 'name']) },
    { name: 'github_issue_create', description: 'Cria issue no GitHub após plano, dry-run lógico e confirmação pelo nome do repositório', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), title: str('título'), body: str('corpo opcional') }, ['repo', 'title']) },
    { name: 'github_issue_comment', description: 'Comenta em issue do GitHub após confirmação pelo nome do repositório', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), issueNumber: num('número da issue'), body: str('comentário') }, ['repo', 'issueNumber', 'body']) },
    { name: 'github_branch_create', description: 'Cria branch GitHub a partir da base após precheck e confirmação', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), branch: str('branch nova'), base: str('branch base opcional') }, ['repo', 'branch']) },
    { name: 'github_upsert_file', description: 'Cria/substitui arquivo por commit em branch não protegida, com backup prévio e verificação', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), branch: str('branch de trabalho'), path: str('caminho no repositório'), content: str('conteúdo completo'), message: str('mensagem de commit') }, ['repo', 'branch', 'path', 'content', 'message']) },
    { name: 'github_pr_create', description: 'Abre pull request de branch existente após precheck e confirmação', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), branch: str('branch head'), base: str('branch base'), title: str('título'), body: str('corpo opcional') }, ['repo', 'branch', 'base', 'title']) },
    { name: 'github_issue_edit', description: 'Edita título/corpo de issue ou PR após confirmação', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), issueNumber: num('número'), title: str('novo título opcional'), body: str('novo corpo opcional') }, ['repo', 'issueNumber']) },
    { name: 'github_issue_close', description: 'Fecha issue ou PR pela API de issues após confirmação', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), issueNumber: num('número') }, ['repo', 'issueNumber']) },
    { name: 'github_issue_reopen', description: 'Reabre issue ou PR fechado pela API de issues após confirmação', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), issueNumber: num('número') }, ['repo', 'issueNumber']) },
    { name: 'github_pr_edit', description: 'Edita título/corpo de PR após confirmação', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), issueNumber: num('número do PR'), title: str('novo título opcional'), body: str('novo corpo opcional') }, ['repo', 'issueNumber']) },
    { name: 'github_pr_close', description: 'Fecha PR sem merge após confirmação', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), issueNumber: num('número do PR') }, ['repo', 'issueNumber']) },
    { name: 'github_pr_reopen', description: 'Reabre PR fechado sem merge após confirmação; PR mergeado é bloqueado', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), issueNumber: num('número do PR') }, ['repo', 'issueNumber']) },
    { name: 'github_pr_review', description: 'Registra review COMMENT/APPROVE/REQUEST_CHANGES em PR após confirmação', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), issueNumber: num('número do PR'), reviewEvent: str('COMMENT, APPROVE ou REQUEST_CHANGES'), body: str('comentário da review') }, ['repo', 'issueNumber', 'reviewEvent']) },
    { name: 'github_pr_merge', description: 'Mergeia PR somente se aberto, não-rascunho e mergeável; exige confirmação forte', risk: 'destrutiva', parameters: object({ repo: str('dono/nome'), issueNumber: num('número do PR'), mergeMethod: str('merge, squash ou rebase'), title: str('título opcional do commit') }, ['repo', 'issueNumber', 'mergeMethod']) },
    { name: 'github_rollback_file', description: 'Restaura arquivo usando backup SQLite criado antes de substituição anterior', risk: 'sensivel', parameters: object({ repo: str('dono/nome'), backupId: str('id do backup ghbak_'), message: str('mensagem opcional de commit') }, ['repo', 'backupId']) },
];
const fallbackProtocol = (tools) => {
    const types = { string: 's', number: 'n', boolean: 'b', object: 'o', array: 'a' };
    const schema = tools.map(({ name, parameters }) => {
        const props = parameters.properties;
        const required = Array.isArray(parameters.required) ? parameters.required : [];
        const args = Object.entries(props ?? {}).map(([key, prop]) => `${key}${required.includes(key) ? '' : '?'}:${types[prop.type ?? ''] ?? '*'}`);
        return `${name}(${args.join(',')})`;
    }).join('\n');
    return [
        'PROTOCOLO DE FERRAMENTAS ULTRAVIL:',
        'Responda APENAS com JSON válido, sem markdown e sem texto extra.',
        'Formato para chamar ferramenta: {"tool_call":{"name":"nome","arguments":{...}}}',
        'Formato para resposta final: {"final":"texto"}',
        ...(tools.some(({ name }) => name === 'web_search')
            ? ['Para verificar informação atual sem fontes, chame {"tool_call":{"name":"web_search","arguments":{"query":"TypeScript latest version npm"}}}. Com resultados, cite o link.']
            : []),
        'Nunca invente ferramenta fora do schema. Nunca execute ações destrutivas.',
        'SCHEMA (? opcional; s=texto n=número b=booleano o=objeto a=lista *=qualquer):',
        schema,
    ].join('\n');
};
exports.fallbackProtocol = fallbackProtocol;
const extractFirstObject = (text) => {
    const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
    const start = cleaned.indexOf('{');
    if (start < 0)
        return undefined;
    let depth = 0;
    let quote;
    let escaped = false;
    for (let i = start; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (escaped) {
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
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === '{')
            depth++;
        if (ch === '}') {
            depth--;
            if (depth === 0)
                return cleaned.slice(start, i + 1);
        }
    }
    return undefined;
};
exports.extractFirstObject = extractFirstObject;
const validType = (value, schema) => {
    if (!schema || typeof schema !== 'object')
        return true;
    if (schema.type === 'string')
        return typeof value === 'string';
    if (schema.type === 'number')
        return typeof value === 'number' && Number.isFinite(value);
    if (schema.type === 'boolean')
        return typeof value === 'boolean';
    if (schema.type === 'object')
        return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
    if (schema.type === 'array')
        return Array.isArray(value);
    return true;
};
const validateToolCall = (call, tools = exports.toolRegistry) => {
    const tool = tools.find((x) => x.name === call.name);
    if (!tool)
        return `ferramenta fora do registro: ${call.name}`;
    const schema = tool.parameters;
    const required = Array.isArray(schema.required) ? schema.required : [];
    const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    for (const key of required) {
        if (!(key in call.arguments))
            return `argumento obrigatório ausente: ${key}`;
    }
    for (const [key, value] of Object.entries(call.arguments)) {
        if (!(key in props))
            return `argumento não permitido em ${call.name}: ${key}`;
        if (!validType(value, props[key]))
            return `tipo inválido em ${call.name}.${key}`;
    }
    return undefined;
};
exports.validateToolCall = validateToolCall;
const parseFallbackResponse = (text, tools = exports.toolRegistry) => {
    const objectText = (0, exports.extractFirstObject)(text);
    if (!objectText) {
        if (/^\s*(```|\{)/.test(text))
            throw new Error('resposta parece JSON, mas não contém objeto válido');
        return { kind: 'text', text: text.trim() };
    }
    let json;
    try {
        json = JSON.parse(objectText);
    }
    catch {
        const fixed = objectText.replace(/,\s*([}\]])/g, '$1');
        try {
            json = JSON.parse(fixed);
        }
        catch {
            throw new Error('JSON inválido no protocolo de ferramentas');
        }
    }
    if (typeof json?.final === 'string')
        return { kind: 'text', text: json.final.trim() };
    const alternate = json?.function_call ?? (Array.isArray(json?.tool_calls) && json.tool_calls.length === 1 ? json.tool_calls[0]?.function : undefined);
    const raw = json?.tool_call || json?.toolCall || (alternate?.name === 'web_search' ? alternate : json);
    if (raw?.name === 'web_search' || raw?.tool === 'web_search') {
        let args = raw.arguments ?? raw.args;
        if (typeof args === 'string') {
            try {
                args = JSON.parse(args);
            }
            catch {
                throw new Error('JSON inválido em argumentos de web_search');
            }
        }
        if (args === undefined && 'query' in raw) {
            const { query, category } = raw;
            args = category === undefined ? { query } : { query, category };
        }
        const call = { name: 'web_search', arguments: args && typeof args === 'object' && !Array.isArray(args) ? args : {} };
        const invalid = (0, exports.validateToolCall)(call, tools);
        if (invalid)
            throw new Error(`tool_call inválido: ${invalid}`);
        return { kind: 'tool_call', toolCall: call };
    }
    if (raw && typeof raw === 'object' && typeof raw.name === 'string') {
        const args = raw.arguments ?? raw.args ?? {};
        const call = { name: raw.name, arguments: args && typeof args === 'object' && !Array.isArray(args) ? args : {} };
        const invalid = (0, exports.validateToolCall)(call, tools);
        if (invalid)
            throw new Error(`tool_call inválido: ${invalid}`);
        return { kind: 'tool_call', toolCall: call };
    }
    throw new Error('JSON não segue o protocolo esperado de tool_call/final');
};
exports.parseFallbackResponse = parseFallbackResponse;
