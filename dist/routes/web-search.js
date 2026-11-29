"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatWebSearch = exports.WebSearch = exports.webCategories = void 0;
const entities_1 = require("entities");
const redact_1 = require("../core/redact");
const util_1 = require("../core/util");
exports.webCategories = ['web', 'wiki', 'github', 'youtube', 'canal', 'noticias', 'apps'];
const from = (provider, id, path, param = 'query') => ({ provider, id, path, params: (query) => ({ [param]: query }) });
const news = (provider, name) => ({ provider, id: `${provider}-${name}`, path: `/api/noticias/${name}`, params: () => ({}), feed: true });
const wiki = from('yuta', 'yuta-wiki', '/api/pesquisas/wiki-search');
const hackerNews = { provider: 'hn', id: 'hacker-news', path: '/api/v1/search', params: (query) => ({ query, tags: 'story', hitsPerPage: '10' }) };
const newsSources = [
    news('yuta', 'g1'), news('zt', 'globo'), news('yuta', 'cnn'), news('zt', 'estadao'),
    news('yuta', 'uol'), news('zt', 'uol'), news('yuta', 'politica'), news('zt', 'poder360'),
    news('yuta', 'ibge'),
    { provider: 'zt', id: 'zt-espaco', path: '/api/get/noticias-space', params: () => ({ limit: '5' }), feed: true },
];
const sources = {
    web: [
        from('yuta', 'yuta-google', '/api/pesquisas/google-search'),
        { provider: 'bing', id: 'bing-rss', path: '/search', params: (query) => ({ q: searchTerms(query).join(' ') || query, format: 'rss' }) },
        { provider: 'stack', id: 'stackoverflow', path: '/2.3/search/advanced', params: (query) => ({
                q: searchTerms(query).join(' ') || query, site: 'stackoverflow', pagesize: '10', sort: 'relevance',
            }) },
    ],
    wiki: [wiki],
    github: [from('yuta', 'yuta-github', '/api/pesquisas/github-stalker', 'username')],
    youtube: [from('yuta', 'yuta-youtube', '/api/pesquisas/yt-search')],
    canal: [from('zt', 'zt-canal', '/api/youtube-channel', 'username')],
    noticias: newsSources,
    apps: [from('yuta', 'yuta-playstore', '/api/pesquisas/playstore-search', 'nome')],
};
const cacheTtl = 5 * 60_000;
const plain = (text) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const common = new Set('a as o os de da das do dos e em no nos na nas para por com uma um the of to in on for with and how what is howto como usar usa use qual which latest current version ultima ultimo ultimas ultimos versao atual recente mais'.split(' '));
const words = (text) => plain(text).match(/[\p{L}\p{N}]+/gu) ?? [];
const searchTerms = (query) => [...new Set(words(query).filter((word) => !common.has(word)))];
const questionWords = new Set('e eh que quem quando onde quanto quais isso ele ela me meu minha configurar configuracao instalar instalacao fazer funciona usar utilizar colocar obter saber explicar causa causas causam ganhou venceu ganhar vencer pelo pela ganhador vencedor setup configure configuring install using guide please can does did who why was were you show steps cause causes'.split(' '));
const topicTerms = (query) => searchTerms(query).filter((word) => !questionWords.has(word));
const stem = (word) => word.length > 4
    ? word.replace(/(?:acoes|acao|ations|ation)$/, 'at').replace(/(?:oes|ao)$/, 'o').replace(/ies$/, 'y').replace(/s$/, '')
    : word;
const englishTopic = (query) => plain(query)
    .replace(/\bcopa do mundo\b/g, 'world cup')
    .replace(/\b(?:inteligencia artificial|mudancas climaticas|sistema solar)\b/g, (term) => ({
    'inteligencia artificial': 'artificial intelligence', 'mudancas climaticas': 'climate change', 'sistema solar': 'solar system',
})[term] || term)
    .replace(/\b(?:documentacao|exemplos|campeao|campeoes|hospedar|publicar)\b/g, (term) => ({
    documentacao: 'documentation', exemplos: 'examples', campeao: 'champion', campeoes: 'champions', hospedar: 'host', publicar: 'deploy',
})[term] || term);
const packageName = '((?:@[a-z0-9][\\w.-]*\\/)?[a-z0-9][\\w.-]*)';
const versionWords = '(?:latest version|current version|ultima versao|versao (?:atual|mais recente))';
const versionSuffix = new RegExp('^' + packageName + ' ' + versionWords + '(?: npm)?[?!]?$');
const versionPrefix = new RegExp('^(?:(?:qual (?:e )?a|what is the) )?' + versionWords + ' (?:of |do |da |de )?' + packageName + '[?!]?$');
const npmPackage = (query) => (versionSuffix.exec(plain(query)) || versionPrefix.exec(plain(query)))?.[1];
const nodeModule = (query) => /\bnode:([a-z][a-z0-9_]*)(?=\/|\s|[.,?!]|$)/i.exec(query)?.[1].toLowerCase();
const techNews = (query) => {
    const text = plain(query);
    return /\bhacker news\b/.test(text) || /\b(?:news|noticias)\b/.test(text)
        && /\b(?:tech|tecnologia|software|programacao|dev|javascript|python|linux|node|typescript|ai|ia)\b/.test(text);
};
const maxResults = 5;
const maxBytes = 768 * 1024;
const sanitize = (value, secretValues) => {
    for (const secret of secretValues)
        value = value.replaceAll(secret, '[REDACTED]').replaceAll(encodeURIComponent(secret), '[REDACTED]');
    return (0, redact_1.redact)(value);
};
const compact = (value, limit, secretValues) => sanitize((0, entities_1.decodeHTML)(value.replace(/<[^>]*>/g, ' ')), secretValues)
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\[/g, '［').replace(/\]/g, '］').replace(/\s+/g, ' ').trim().slice(0, limit);
const normalizedUrl = (raw, secretValues) => {
    raw = (0, entities_1.decodeHTML)(raw);
    if (sanitize(raw, secretValues) !== raw || raw.length > 320 || /[\x00-\x20\x7f\[\]]/.test(raw))
        return undefined;
    try {
        const url = new URL(raw);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
            return undefined;
        return url.toString();
    }
    catch {
        return undefined;
    }
};
const scored = (results, query, source, research) => {
    const tokenize = (text) => research ? words(englishTopic(text)).map(stem) : words(text);
    const keywords = research ? [...new Set(topicTerms(englishTopic(query)).map(stem))] : searchTerms(query);
    const terms = source.provider === 'hn' ? keywords.filter((word) => !['hacker', 'news', 'noticias', 'tech', 'tecnologia'].includes(word)) : keywords;
    const minimum = research ? Math.min(terms.length, Math.max(2, Math.min(3, Math.ceil(terms.length / 2)))) : Math.ceil(terms.length * 2 / 3);
    return results.map((entry) => {
        const titleWords = tokenize(source.id === 'yuta-google' && entry.title === query ? '' : entry.title);
        const title = new Set(titleWords);
        const href = new URL(entry.url);
        const link = new Set(tokenize((research ? '' : href.hostname + ' ') + href.pathname.replace(/_/g, ' ').replace(/%[\da-f]{2}/gi, ' ')));
        const snippet = new Set(tokenize(entry.snippet));
        const matched = terms.filter((term) => title.has(term) || link.has(term) || snippet.has(term)).length;
        const score = 8 * matched + terms.filter((term) => title.has(term)).length * 3
            + terms.filter((term) => link.has(term)).length * 2 + Number(/(?:^|[./-])docs?(?:[./-]|$)|documentation/i.test(href.hostname + href.pathname))
            + (research && terms.length && titleWords.join(' ') === terms.join(' ') ? 9 : 0);
        return { entry, matched, score };
    }).filter(({ matched }) => matched >= minimum);
};
const rank = (results, query, source, research = false) => scored(results, query, source, research).sort((a, b) => b.score - a.score)
    .slice(0, maxResults).map(({ entry }) => entry);
const prioritySources = (query) => {
    const pkg = npmPackage(query);
    const module = nodeModule(query);
    return [
        ...(pkg ? [{ id: 'npm-registry', provider: 'npm', path: `/${encodeURIComponent(pkg)}/latest`, params: () => ({}) }] : []),
        ...(module ? [{ id: 'node-docs', provider: 'node', path: `/api/${module}.json`, params: () => ({}) }] : []),
    ];
};
const newsTopic = (query) => /\b(?:noticias?|news|manchetes?|headlines?)\b/.test(plain(query));
const devTopic = (query) => /\b(?:github|gitlab|git|node|npm|javascript|typescript|python|sqlite|react|docker|linux|kubernetes|api|deploy|webpack|rust|sql|framework|biblioteca|compilar|programacao|programming|software|html|css)\b/.test(plain(query));
const wikipedia = (lang) => ({
    provider: 'wikimedia', id: `wikipedia-${lang}`, path: `/core/v1/wikipedia/${lang}/search/page`,
    params: (q) => ({ q, limit: '12' }),
});
const githubRepos = {
    provider: 'github', id: 'github-repos', path: '/search/repositories',
    params: (q) => ({ q: q + ' in:name,description,readme', per_page: '10' }),
};
const githubDocs = {
    provider: 'github-docs', id: 'github-docs', path: '/api/search/v1',
    params: (query) => ({
        query: query.replace(/\bgithub\b/gi, '').replace(/\bactions\b/i, 'actions workflow').replace(/\bnode\b(?!\.js)/i, 'node.js').trim(),
        language: 'en', size: '15',
    }),
};
const npmSearch = {
    provider: 'npm', id: 'npm-search', path: '/-/v1/search',
    params: (query) => ({ text: topicTerms(englishTopic(query)).filter((term) => !['npm', 'pacote', 'biblioteca', 'package'].includes(term)).join(' '), size: '10' }),
};
const researchVariants = (query, source) => {
    if (source.feed || !['bing-rss', 'stackoverflow', 'yuta-google', 'yuta-wiki', 'wikipedia-pt', 'wikipedia-en', 'github-repos', 'github-docs', 'hacker-news'].includes(source.id))
        return [query];
    const keywords = topicTerms(query).slice(0, 9).join(' ');
    const english = topicTerms(englishTopic(query)).slice(0, 9).join(' ');
    const variants = ['stackoverflow', 'github-repos', 'github-docs', 'wikipedia-en'].includes(source.id)
        ? [english, keywords, query] : source.id === 'yuta-google' ? [query, keywords] : [keywords, query, english];
    return [...new Set(variants.filter(Boolean))].slice(0, 2);
};
const relevantSources = (query, category) => {
    const text = plain(query);
    const technical = devTopic(query);
    const inferred = [];
    if (newsTopic(query))
        inferred.push('noticias');
    if (/\b(?:youtube|videos?)\b/.test(text))
        inferred.push('youtube');
    if (/\b(?:play store|playstore)\b/.test(text))
        inferred.push('apps');
    return [...new Map([
            ...prioritySources(query), ...sources.web.filter((source) => source.provider !== 'stack' || technical), wiki,
            ...(!technical || category === 'wiki' ? [wikipedia('pt'), wikipedia('en')] : []),
            ...(/\bgithub\b/.test(text) && category !== 'github' ? [githubDocs, githubRepos] : []),
            ...(/\b(?:npm|pacote|package|biblioteca)\b/.test(text) && !npmPackage(query) ? [npmSearch] : []),
            ...(category !== 'web' ? sources[category] : []), ...inferred.flatMap((name) => sources[name]),
            ...((category === 'noticias' || newsTopic(query)) && /\b(?:futebol|soccer|football|esportes?|sports?)\b/.test(text) ? [
                news('yuta', 'esportes'),
                { provider: 'zt', id: 'zt-esportes', path: '/api/esporte_noticias', params: () => ({ esporte: 'futebol' }), feed: true },
            ] : []),
            ...(techNews(query) ? [hackerNews] : []),
        ].map((source) => [source.id, source])).values()];
};
const mergeHits = (groups, query) => {
    const seenUrls = new Set();
    const seenText = new Set();
    const hits = [];
    const candidates = groups.flatMap(({ source, results }) => {
        if (source.id === 'node-docs' || source.id === 'npm-registry')
            return results.map((entry) => ({ entry, source, score: Infinity }));
        const rankingQuery = source.feed ? feedTerms(query) : query;
        return scored(results, rankingQuery, source, true).map(({ entry, score }) => {
            const { hostname: host, pathname } = new URL(entry.url);
            const primary = source.provider === 'wikimedia' || host === 'docs.github.com'
                || (host === 'github.com' && /^\/actions\//.test(pathname));
            const social = /(^|\.)(?:instagram\.com|facebook\.com|pinterest\.com|tiktok\.com)$/.test(host);
            return { entry, source, score: score + (source.provider === 'github-docs' ? 14 : primary ? 7 : 0) - (social ? 12 : 0) };
        });
    }).sort((a, b) => b.score - a.score);
    for (const { entry, source } of candidates) {
        if (hits.length === 18)
            break;
        const url = new URL(entry.url);
        url.hash = '';
        for (const key of [...url.searchParams.keys()])
            if (/^(?:utm_|fbclid$|gclid$)/i.test(key))
                url.searchParams.delete(key);
        url.searchParams.sort();
        const content = words(entry.title + ' ' + entry.snippet).join(' ');
        if (seenUrls.has(url.href) || (content && seenText.has(content)))
            continue;
        seenUrls.add(url.href);
        if (content)
            seenText.add(content);
        hits.push({ ...entry, url: url.href, source: source.id });
    }
    return hits;
};
const feedTerms = (query) => topicTerms(query).filter((word) => !/^(?:noticias?|news|headlines?|manchetes?|esportes?|sports?)$/.test(word)).join(' ');
const rssItems = (xml) => {
    if (!/<rss\b/i.test(xml))
        return [];
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 30).map(([, item]) => {
        const field = (name) => (new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i').exec(item)?.[1] || '').trim().replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1');
        return { title: field('title'), url: field('link'), description: field('description') };
    });
};
const normalize = (value, query, source, secretValues, research = false) => {
    if (source.id === 'npm-registry') {
        const pkg = npmPackage(query);
        const item = value;
        if (!pkg || item?.name !== pkg || typeof item.version !== 'string' || item.version.length > 80
            || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(item.version)
            || sanitize(item.version, secretValues) !== item.version)
            return [];
        return [{ title: `${pkg} — última versão no npm`, url: `https://www.npmjs.com/package/${pkg}/v/${item.version}`, snippet: `Tag latest no registro npm: ${item.version}.` }];
    }
    if (source.provider === 'node') {
        const name = nodeModule(query);
        const modules = value?.modules;
        const info = Array.isArray(modules) ? modules.find((item) => item?.name === name) : undefined;
        if (!name || typeof info?.desc !== 'string')
            return [];
        return [{ title: `node:${name} — documentação oficial Node.js`, url: `https://nodejs.org/api/${name}.html`, snippet: compact(info.desc, 180, secretValues) }];
    }
    const entries = new Map();
    const match = query.toLocaleLowerCase('pt-BR').split(/\s+/).filter((word) => word.length > 1);
    const visit = (node, depth = 0) => {
        if (!node || depth > 7 || entries.size >= 30)
            return;
        if (Array.isArray(node)) {
            for (const item of node) {
                visit(item, depth + 1);
                if (entries.size >= 30)
                    break;
            }
            return;
        }
        if (typeof node !== 'object')
            return;
        const item = node;
        if (item.status === false || item.success === false || item.erro === true || item.error)
            return;
        const field = (...keys) => {
            for (const key of keys) {
                const raw = item[key];
                if (typeof raw === 'string' && raw.trim())
                    return raw.trim();
            }
            return '';
        };
        const highlights = source.provider === 'github-docs' ? item.highlights?.content : undefined;
        const excerpt = Array.isArray(highlights) && typeof highlights[0] === 'string' ? highlights[0] : '';
        const snippet = compact(excerpt || field('snippet', 'excerpt', 'description', 'descricao', 'resumo', 'abstract', 'answer', 'bio', 'introducao', 'desc', 'Text', 'desenvolvedor', 'story_text', 'body'), 180, secretValues);
        const title = compact(field('title', 'titulo', 'full_name', 'nome', 'name', 'username', 'heading', 'noticia', 'Text', 'trechoManchete') || (source.id === 'yuta-google' && snippet ? query : ''), 100, secretValues);
        const handle = field('handle');
        const channel = source.id === 'zt-canal' && /^@[\w.-]+$/.test(handle) ? `https://www.youtube.com/${handle}` : '';
        const wikiKey = source.provider === 'wikimedia' && field('key');
        const wikiUrl = wikiKey ? `https://${source.id.slice(-2)}.wikipedia.org/wiki/${encodeURIComponent(wikiKey)}` : '';
        const npmLinks = source.id === 'npm-search' ? item.links : undefined;
        const npmUrl = typeof npmLinks?.npm === 'string' ? npmLinks.npm : '';
        const href = field('html_url', 'url', 'link', 'profile', 'FirstURL', 'linkNoticia');
        const docsUrl = source.provider === 'github-docs' && /^\/(?!\/)/.test(href) ? 'https://docs.github.com' + href : '';
        const link = normalizedUrl(docsUrl || href || channel || wikiUrl || npmUrl, secretValues);
        const haystack = `${title} ${snippet}`.toLocaleLowerCase('pt-BR');
        if (title && link && (research || !source.feed || match.every((word) => haystack.includes(word)))) {
            if (!entries.has(link))
                entries.set(link, { title, url: link, snippet });
        }
        for (const key of ['result', 'resultado', 'results', 'resultados', 'pesquisa', 'noticias', 'news', 'articles', 'data', 'related', 'Topics', 'hits', 'items', 'canal', 'pages', 'objects', 'package']) {
            visit(item[key], depth + 1);
        }
    };
    visit(value);
    return [...entries.values()];
};
const readBody = async (response) => {
    const reader = response.body?.getReader();
    if (!response.ok || !reader) {
        await reader?.cancel();
        throw new Error('resposta indisponível');
    }
    try {
        const decoder = new TextDecoder();
        let size = 0;
        let json = '';
        for (;;) {
            const { done, value } = await reader.read();
            if (done)
                break;
            size += value.byteLength;
            if (size > maxBytes)
                throw new Error('resposta excedeu o limite');
            json += decoder.decode(value, { stream: true });
        }
        return json + decoder.decode();
    }
    finally {
        await reader.cancel().catch(() => undefined);
    }
};
class WebSearch {
    store;
    secrets;
    constructor(store, secrets) {
        this.store = store;
        this.secrets = secrets;
    }
    credentials(provider) {
        if (provider === 'yuta')
            return { base: this.secrets.get('YUTA_API_BASE') || 'https://yuta-apis.xyz', auth: 'apitoken', key: this.secrets.get('YUTA_API_TOKEN') };
        if (provider === 'zt')
            return {
                base: this.secrets.get('HANORK_API_BASE') || this.secrets.get('ZEROTWO_API_BASE') || 'https://zero-two-apis.store',
                auth: 'apikey', key: this.secrets.get('HANORK_API_KEY') || this.secrets.get('ZEROTWO_API_KEY'),
            };
        if (provider === 'npm')
            return { base: 'https://registry.npmjs.org' };
        if (provider === 'node')
            return { base: 'https://nodejs.org' };
        if (provider === 'bing')
            return { base: 'https://www.bing.com' };
        if (provider === 'stack')
            return { base: 'https://api.stackexchange.com' };
        if (provider === 'wikimedia')
            return { base: 'https://api.wikimedia.org' };
        if (provider === 'github')
            return { base: 'https://api.github.com' };
        if (provider === 'github-docs')
            return { base: 'https://docs.github.com' };
        return { base: 'https://hn.algolia.com' };
    }
    validate(input, requestedCategory, privateMode) {
        if (privateMode)
            throw new Error('busca web bloqueada no modo privado');
        if (!exports.webCategories.some((name) => requestedCategory === name))
            throw new Error(`tipo de busca inválido: use ${exports.webCategories.join('|')}`);
        const category = requestedCategory;
        const query = input.replace(/\s+/g, ' ').trim();
        if (query.length > 240 || (!query && category !== 'noticias'))
            throw new Error('informe um termo de busca de até 240 caracteres (opcional em noticias)');
        const secrets = ['YUTA_API_TOKEN', 'HANORK_API_KEY', 'ZEROTWO_API_KEY', 'RAIKKEN_API_KEY', 'GITHUB_TOKEN', 'GH_TOKEN', 'ULTRAVIL_LOCAL_API_KEY']
            .map((name) => this.secrets.get(name)).filter((key) => Boolean(key));
        if (sanitize(input, secrets) !== input || sanitize(query, secrets) !== query) {
            throw new Error('busca web recusada: termo protegido por política de credenciais');
        }
        return { query, category, secrets };
    }
    async execute(taskId, args, privateMode) {
        const input = typeof args.query === 'string' ? args.query : '';
        const category = typeof args.category === 'string' ? args.category : 'web';
        const request = this.validate(input, category, privateMode);
        return this.store.executeStep(taskId, 'web_search', args, async () => (0, exports.formatWebSearch)(await this.search(request)));
    }
    async request(source, credentials, input, signal, filter, variant) {
        const { query, secrets } = input;
        const base = new URL(credentials.base);
        if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash)
            throw new Error('base indisponível');
        const url = new URL(base.toString().replace(/\/+$/, '') + source.path);
        if (credentials.auth && credentials.key)
            url.searchParams.set(credentials.auth, credentials.key);
        for (const [name, value] of Object.entries(source.params(variant ?? query)))
            url.searchParams.set(name, value);
        if (variant !== undefined && source.provider === 'stack')
            url.searchParams.set('filter', 'withbody');
        const response = await fetch(url, {
            signal, redirect: 'error',
            headers: { accept: source.provider === 'bing' ? 'application/rss+xml, application/xml' : 'application/json', 'user-agent': 'Ultravil/0.1 (research CLI)' },
        });
        const data = await readBody(response);
        const results = normalize(source.provider === 'bing' ? rssItems(data) : JSON.parse(data), query, source, secrets, variant !== undefined);
        return filter && source.id !== 'npm-registry' && source.provider !== 'node'
            ? rank(results, query, source, variant !== undefined) : results.slice(0, maxResults);
    }
    async collect(input) {
        const selected = relevantSources(input.query, input.category);
        const results = selected.map(() => []);
        const status = selected.map(({ id }) => ({ id, status: 'indisponível', count: 0 }));
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(4, selected.length) }, async () => {
            while (next < selected.length) {
                const i = next++;
                const source = selected[i];
                const credentials = this.credentials(source.provider);
                if (credentials.auth && !credentials.key) {
                    status[i].status = 'sem configuração';
                    continue;
                }
                const query = source.feed ? feedTerms(input.query) : input.query;
                const signal = AbortSignal.timeout(4500);
                for (const variant of researchVariants(query, source)) {
                    if (signal.aborted)
                        break;
                    try {
                        const hits = await this.request(source, credentials, { ...input, query }, signal, true, variant);
                        status[i].status = 'sem links relevantes';
                        const merged = [...new Map([...results[i], ...hits].map((hit) => [hit.url, hit])).values()];
                        results[i] = source.id === 'npm-registry' || source.provider === 'node' ? merged : rank(merged, query, source, true);
                        if (results[i].length >= 4)
                            break;
                    }
                    catch { /* não registra URLs autenticadas nem corpo do provedor */ }
                }
                if (results[i].length)
                    status[i] = { id: source.id, status: 'ok', count: results[i].length };
            }
        }));
        return { hits: mergeHits(selected.map((source, i) => ({ source, results: results[i] })), input.query), sources: status };
    }
    async search(input) {
        const { query, category } = input;
        const scope = (0, util_1.sha256)(this.store.workspace);
        const key = `websearch:${scope}:v2:${category}:${(0, util_1.sha256)(query)}`;
        const cached = this.store.db.get('SELECT value_redacted FROM cache_entries WHERE key=? AND expires_at>?', [key, (0, util_1.nowIso)()]);
        if (typeof cached?.value_redacted === 'string') {
            try {
                return { ...JSON.parse(cached.value_redacted), cached: true };
            }
            catch { /* refaz a busca */ }
        }
        const available = sources[category].map((source) => ({ source, credentials: this.credentials(source.provider) }))
            .filter(({ credentials }) => !credentials.auth || credentials.key);
        if (!available.length)
            throw new Error('busca web sem provedor configurado; confira YUTA_API_TOKEN ou ZEROTWO_API_KEY');
        const rotationKey = `websearch.rr.${scope}.${category}`;
        const cursor = (Number(this.store.getSetting(rotationKey)) || 0) % available.length;
        this.store.setSetting(rotationKey, String((cursor + 1) % available.length));
        const rotated = [...available.slice(cursor), ...available.slice(0, cursor)];
        if (category === 'web')
            rotated.unshift(...prioritySources(query).map((source) => ({ source, credentials: this.credentials(source.provider) })));
        if (category === 'web' && techNews(query))
            rotated.push({ source: hackerNews, credentials: this.credentials('hn') });
        const deadline = Date.now() + 12_000;
        for (const { source, credentials } of rotated.slice(0, 4)) {
            const timeout = Math.min(4500, deadline - Date.now());
            if (timeout <= 0)
                break;
            let results;
            try {
                results = await this.request(source, credentials, input, AbortSignal.timeout(timeout), category === 'web');
            }
            catch {
                continue;
            }
            if (!results.length)
                continue;
            const out = { source: source.id, results, cached: false };
            const now = (0, util_1.nowIso)();
            this.store.db.run('DELETE FROM cache_entries WHERE key LIKE ? AND expires_at<=?', [`websearch:${scope}:%`, now]);
            this.store.db.run(`INSERT INTO cache_entries(key,value_redacted,expires_at,created_at,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET value_redacted=excluded.value_redacted,expires_at=excluded.expires_at,updated_at=excluded.updated_at`, [key, JSON.stringify(out), new Date(Date.now() + cacheTtl).toISOString(), now, now]);
            return out;
        }
        throw new Error('nenhum provedor de busca retornou links úteis; tente outro termo ou tipo de busca');
    }
}
exports.WebSearch = WebSearch;
const formatWebSearch = ({ source, results, cached }) => [
    `[BUSCA_WEB: DADOS_NAO_CONFIAVEIS] ${source}${cached ? ' (cache)' : ''}`,
    ...results.map(({ title, url, snippet }, index) => `${index + 1}. ${title}\n${url}${snippet ? `\n${snippet}` : ''}`),
    '[/BUSCA_WEB]',
].join('\n');
exports.formatWebSearch = formatWebSearch;
