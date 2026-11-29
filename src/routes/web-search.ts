import { decodeHTML } from 'entities';
import { redact } from '../core/redact';
import { Store } from '../core/store';
import { nowIso, sha256 } from '../core/util';
import { SecretResolver } from './types';

export const webCategories = ['web', 'wiki', 'github', 'youtube', 'canal', 'noticias', 'apps'] as const;
type Category = typeof webCategories[number];
type Provider = 'yuta' | 'zt' | 'hn' | 'npm' | 'node' | 'bing' | 'stack' | 'wikimedia' | 'github' | 'github-docs';
type Source = {
  id: string;
  provider: Provider;
  path: string;
  params: (query: string) => Record<string, string>;
  feed?: boolean;
};
type Result = { title: string; url: string; snippet: string };
type SearchResponse = { source: string; results: Result[]; cached: boolean };
export type ResearchHit = Result & { source: string };
export type ResearchSources = { hits: ResearchHit[]; sources: { id: string; status: string; count: number }[] };
type SearchInput = { query: string; category: Category; secrets: string[] };
type Credentials = { base: string; auth?: string; key?: string };

const from = (provider: Provider, id: string, path: string, param = 'query'): Source =>
  ({ provider, id, path, params: (query) => ({ [param]: query }) });
const news = (provider: Provider, name: string): Source =>
  ({ provider, id: `${provider}-${name}`, path: `/api/noticias/${name}`, params: () => ({}), feed: true });
const wiki = from('yuta', 'yuta-wiki', '/api/pesquisas/wiki-search');
const hackerNews: Source = { provider: 'hn', id: 'hacker-news', path: '/api/v1/search', params: (query) => ({ query, tags: 'story', hitsPerPage: '10' }) };
const newsSources = [
  news('yuta', 'g1'), news('zt', 'globo'), news('yuta', 'cnn'), news('zt', 'estadao'),
  news('yuta', 'uol'), news('zt', 'uol'), news('yuta', 'politica'), news('zt', 'poder360'),
  news('yuta', 'ibge'),
  { provider: 'zt', id: 'zt-espaco', path: '/api/get/noticias-space', params: () => ({ limit: '5' }), feed: true } satisfies Source,
];
const sources: Record<Category, Source[]> = {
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
const plain = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const common = new Set('a as o os de da das do dos e em no nos na nas para por com uma um the of to in on for with and how what is howto como usar usa use qual which latest current version ultima ultimo ultimas ultimos versao atual recente mais'.split(' '));
const words = (text: string): string[] => plain(text).match(/[\p{L}\p{N}]+/gu) ?? [];
const searchTerms = (query: string): string[] => [...new Set(words(query).filter((word) => !common.has(word)))];
const questionWords = new Set('e eh que quem quando onde quanto quais isso ele ela me meu minha configurar configuracao instalar instalacao fazer funciona usar utilizar colocar obter saber explicar causa causas causam ganhou venceu ganhar vencer pelo pela ganhador vencedor setup configure configuring install using guide please can does did who why was were you show steps cause causes'.split(' '));
const topicTerms = (query: string): string[] => searchTerms(query).filter((word) => !questionWords.has(word));
const stem = (word: string): string => word.length > 4
  ? word.replace(/(?:acoes|acao|ations|ation)$/, 'at').replace(/(?:oes|ao)$/, 'o').replace(/ies$/, 'y').replace(/s$/, '')
  : word;
const englishTopic = (query: string): string => plain(query)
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
const npmPackage = (query: string): string | undefined =>
  (versionSuffix.exec(plain(query)) || versionPrefix.exec(plain(query)))?.[1];
const nodeModule = (query: string): string | undefined => /\bnode:([a-z][a-z0-9_]*)(?=\/|\s|[.,?!]|$)/i.exec(query)?.[1].toLowerCase();
const techNews = (query: string): boolean => {
  const text = plain(query);
  return /\bhacker news\b/.test(text) || /\b(?:news|noticias)\b/.test(text)
    && /\b(?:tech|tecnologia|software|programacao|dev|javascript|python|linux|node|typescript|ai|ia)\b/.test(text);
};
const maxResults = 5;
const maxBytes = 768 * 1024;
const sanitize = (value: string, secretValues: string[]): string => {
  for (const secret of secretValues) value = value.replaceAll(secret, '[REDACTED]').replaceAll(encodeURIComponent(secret), '[REDACTED]');
  return redact(value);
};
const compact = (value: string, limit: number, secretValues: string[]): string => sanitize(decodeHTML(value.replace(/<[^>]*>/g, ' ')), secretValues)
  .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
  .replace(/\[/g, '［').replace(/\]/g, '］').replace(/\s+/g, ' ').trim().slice(0, limit);

const normalizedUrl = (raw: string, secretValues: string[]): string | undefined => {
  raw = decodeHTML(raw);
  if (sanitize(raw, secretValues) !== raw || raw.length > 320 || /[\x00-\x20\x7f\[\]]/.test(raw)) return undefined;
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
};

const scored = (results: Result[], query: string, source: Pick<Source, 'id' | 'provider'>, research: boolean) => {
  const tokenize = (text: string): string[] => research ? words(englishTopic(text)).map(stem) : words(text);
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
const rank = (results: Result[], query: string, source: Source, research = false): Result[] =>
  scored(results, query, source, research).sort((a, b) => b.score - a.score)
    .slice(0, maxResults).map(({ entry }) => entry);

const prioritySources = (query: string): Source[] => {
  const pkg = npmPackage(query);
  const module = nodeModule(query);
  return [
    ...(pkg ? [{ id: 'npm-registry', provider: 'npm' as const, path: `/${encodeURIComponent(pkg)}/latest`, params: () => ({}) }] : []),
    ...(module ? [{ id: 'node-docs', provider: 'node' as const, path: `/api/${module}.json`, params: () => ({}) }] : []),
  ];
};

const newsTopic = (query: string): boolean => /\b(?:noticias?|news|manchetes?|headlines?)\b/.test(plain(query));
const devTopic = (query: string): boolean => /\b(?:github|gitlab|git|node|npm|javascript|typescript|python|sqlite|react|docker|linux|kubernetes|api|deploy|webpack|rust|sql|framework|biblioteca|compilar|programacao|programming|software|html|css)\b/.test(plain(query));
const wikipedia = (lang: string): Source => ({
  provider: 'wikimedia', id: `wikipedia-${lang}`, path: `/core/v1/wikipedia/${lang}/search/page`,
  params: (q) => ({ q, limit: '12' }),
});
const githubRepos: Source = {
  provider: 'github', id: 'github-repos', path: '/search/repositories',
  params: (q) => ({ q: q + ' in:name,description,readme', per_page: '10' }),
};
const githubDocs: Source = {
  provider: 'github-docs', id: 'github-docs', path: '/api/search/v1',
  params: (query) => ({
    query: query.replace(/\bgithub\b/gi, '').replace(/\bactions\b/i, 'actions workflow').replace(/\bnode\b(?!\.js)/i, 'node.js').trim(),
    language: 'en', size: '15',
  }),
};
const npmSearch: Source = {
  provider: 'npm', id: 'npm-search', path: '/-/v1/search',
  params: (query) => ({ text: topicTerms(englishTopic(query)).filter((term) => !['npm', 'pacote', 'biblioteca', 'package'].includes(term)).join(' '), size: '10' }),
};

const researchVariants = (query: string, source: Source): string[] => {
  if (source.feed || !['bing-rss', 'stackoverflow', 'yuta-google', 'yuta-wiki', 'wikipedia-pt', 'wikipedia-en', 'github-repos', 'github-docs', 'hacker-news'].includes(source.id)) return [query];
  const keywords = topicTerms(query).slice(0, 9).join(' ');
  const english = topicTerms(englishTopic(query)).slice(0, 9).join(' ');
  const variants = ['stackoverflow', 'github-repos', 'github-docs', 'wikipedia-en'].includes(source.id)
    ? [english, keywords, query] : source.id === 'yuta-google' ? [query, keywords] : [keywords, query, english];
  return [...new Set(variants.filter(Boolean))].slice(0, 2);
};

const relevantSources = (query: string, category: Category): Source[] => {
  const text = plain(query);
  const technical = devTopic(query);
  const inferred: Category[] = [];
  if (newsTopic(query)) inferred.push('noticias');
  if (/\b(?:youtube|videos?)\b/.test(text)) inferred.push('youtube');
  if (/\b(?:play store|playstore)\b/.test(text)) inferred.push('apps');
  return [...new Map([
    ...prioritySources(query), ...sources.web.filter((source) => source.provider !== 'stack' || technical), wiki,
    ...(!technical || category === 'wiki' ? [wikipedia('pt'), wikipedia('en')] : []),
    ...(/\bgithub\b/.test(text) && category !== 'github' ? [githubDocs, githubRepos] : []),
    ...(/\b(?:npm|pacote|package|biblioteca)\b/.test(text) && !npmPackage(query) ? [npmSearch] : []),
    ...(category !== 'web' ? sources[category] : []), ...inferred.flatMap((name) => sources[name]),
    ...((category === 'noticias' || newsTopic(query)) && /\b(?:futebol|soccer|football|esportes?|sports?)\b/.test(text) ? [
      news('yuta', 'esportes'),
      { provider: 'zt', id: 'zt-esportes', path: '/api/esporte_noticias', params: () => ({ esporte: 'futebol' }), feed: true } satisfies Source,
    ] : []),
    ...(techNews(query) ? [hackerNews] : []),
  ].map((source) => [source.id, source])).values()];
};

const mergeHits = (groups: { source: Source; results: Result[] }[], query: string): ResearchHit[] => {
  const seenUrls = new Set<string>();
  const seenText = new Set<string>();
  const hits: ResearchHit[] = [];
  const candidates = groups.flatMap(({ source, results }) => {
    if (source.id === 'node-docs' || source.id === 'npm-registry') return results.map((entry) => ({ entry, source, score: Infinity }));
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
    if (hits.length === 18) break;
    const url = new URL(entry.url);
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^(?:utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    const content = words(entry.title + ' ' + entry.snippet).join(' ');
    if (seenUrls.has(url.href) || (content && seenText.has(content))) continue;
    seenUrls.add(url.href);
    if (content) seenText.add(content);
    hits.push({ ...entry, url: url.href, source: source.id });
  }
  return hits;
};

const feedTerms = (query: string): string => topicTerms(query).filter((word) => !/^(?:noticias?|news|headlines?|manchetes?|esportes?|sports?)$/.test(word)).join(' ');

const rssItems = (xml: string): unknown => {
  if (!/<rss\b/i.test(xml)) return [];
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].slice(0, 30).map(([, item]) => {
    const field = (name: string): string =>
      (new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i').exec(item)?.[1] || '').trim().replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, '$1');
    return { title: field('title'), url: field('link'), description: field('description') };
  });
};

const normalize = (value: unknown, query: string, source: Source, secretValues: string[], research = false): Result[] => {
  if (source.id === 'npm-registry') {
    const pkg = npmPackage(query);
    const item = value as { name?: unknown; version?: unknown } | null;
    if (!pkg || item?.name !== pkg || typeof item.version !== 'string' || item.version.length > 80
      || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(item.version)
      || sanitize(item.version, secretValues) !== item.version) return [];
    return [{ title: `${pkg} — última versão no npm`, url: `https://www.npmjs.com/package/${pkg}/v/${item.version}`, snippet: `Tag latest no registro npm: ${item.version}.` }];
  }
  if (source.provider === 'node') {
    const name = nodeModule(query);
    const modules = (value as { modules?: unknown } | null)?.modules;
    const info = Array.isArray(modules) ? modules.find((item) => item?.name === name) : undefined;
    if (!name || typeof info?.desc !== 'string') return [];
    return [{ title: `node:${name} — documentação oficial Node.js`, url: `https://nodejs.org/api/${name}.html`, snippet: compact(info.desc, 180, secretValues) }];
  }
  const entries = new Map<string, Result>();
  const match = query.toLocaleLowerCase('pt-BR').split(/\s+/).filter((word) => word.length > 1);
  const visit = (node: unknown, depth = 0): void => {
    if (!node || depth > 7 || entries.size >= 30) return;
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item, depth + 1);
        if (entries.size >= 30) break;
      }
      return;
    }
    if (typeof node !== 'object') return;
    const item = node as Record<string, unknown>;
    if (item.status === false || item.success === false || item.erro === true || item.error) return;
    const field = (...keys: string[]): string => {
      for (const key of keys) {
        const raw = item[key];
        if (typeof raw === 'string' && raw.trim()) return raw.trim();
      }
      return '';
    };
    const highlights = source.provider === 'github-docs' ? (item.highlights as { content?: unknown } | undefined)?.content : undefined;
    const excerpt = Array.isArray(highlights) && typeof highlights[0] === 'string' ? highlights[0] : '';
    const snippet = compact(excerpt || field('snippet', 'excerpt', 'description', 'descricao', 'resumo', 'abstract', 'answer', 'bio', 'introducao', 'desc', 'Text', 'desenvolvedor', 'story_text', 'body'), 180, secretValues);
    const title = compact(field('title', 'titulo', 'full_name', 'nome', 'name', 'username', 'heading', 'noticia', 'Text', 'trechoManchete') || (source.id === 'yuta-google' && snippet ? query : ''), 100, secretValues);
    const handle = field('handle');
    const channel = source.id === 'zt-canal' && /^@[\w.-]+$/.test(handle) ? `https://www.youtube.com/${handle}` : '';
    const wikiKey = source.provider === 'wikimedia' && field('key');
    const wikiUrl = wikiKey ? `https://${source.id.slice(-2)}.wikipedia.org/wiki/${encodeURIComponent(wikiKey)}` : '';
    const npmLinks = source.id === 'npm-search' ? item.links as { npm?: unknown } | undefined : undefined;
    const npmUrl = typeof npmLinks?.npm === 'string' ? npmLinks.npm : '';
    const href = field('html_url', 'url', 'link', 'profile', 'FirstURL', 'linkNoticia');
    const docsUrl = source.provider === 'github-docs' && /^\/(?!\/)/.test(href) ? 'https://docs.github.com' + href : '';
    const link = normalizedUrl(docsUrl || href || channel || wikiUrl || npmUrl, secretValues);
    const haystack = `${title} ${snippet}`.toLocaleLowerCase('pt-BR');
    if (title && link && (research || !source.feed || match.every((word) => haystack.includes(word)))) {
      if (!entries.has(link)) entries.set(link, { title, url: link, snippet });
    }
    for (const key of ['result', 'resultado', 'results', 'resultados', 'pesquisa', 'noticias', 'news', 'articles', 'data', 'related', 'Topics', 'hits', 'items', 'canal', 'pages', 'objects', 'package']) {
      visit(item[key], depth + 1);
    }
  };
  visit(value);
  return [...entries.values()];
};

const readBody = async (response: Response): Promise<string> => {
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
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error('resposta excedeu o limite');
      json += decoder.decode(value, { stream: true });
    }
    return json + decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
};

export class WebSearch {
  constructor(private store: Store, private secrets: SecretResolver) {}

  private credentials(provider: Provider): Credentials {
    if (provider === 'yuta') return { base: this.secrets.get('YUTA_API_BASE') || 'https://yuta-apis.xyz', auth: 'apitoken', key: this.secrets.get('YUTA_API_TOKEN') };
    if (provider === 'zt') return {
      base: this.secrets.get('HANORK_API_BASE') || this.secrets.get('ZEROTWO_API_BASE') || 'https://zero-two-apis.store',
      auth: 'apikey', key: this.secrets.get('HANORK_API_KEY') || this.secrets.get('ZEROTWO_API_KEY'),
    };
    if (provider === 'npm') return { base: 'https://registry.npmjs.org' };
    if (provider === 'node') return { base: 'https://nodejs.org' };
    if (provider === 'bing') return { base: 'https://www.bing.com' };
    if (provider === 'stack') return { base: 'https://api.stackexchange.com' };
    if (provider === 'wikimedia') return { base: 'https://api.wikimedia.org' };
    if (provider === 'github') return { base: 'https://api.github.com' };
    if (provider === 'github-docs') return { base: 'https://docs.github.com' };
    return { base: 'https://hn.algolia.com' };
  }

  validate(input: string, requestedCategory: string, privateMode: boolean): SearchInput {
    if (privateMode) throw new Error('busca web bloqueada no modo privado');
    if (!webCategories.some((name) => requestedCategory === name)) throw new Error(`tipo de busca inválido: use ${webCategories.join('|')}`);
    const category = requestedCategory as Category;
    const query = input.replace(/\s+/g, ' ').trim();
    if (query.length > 240 || (!query && category !== 'noticias')) throw new Error('informe um termo de busca de até 240 caracteres (opcional em noticias)');
    const secrets = ['YUTA_API_TOKEN', 'HANORK_API_KEY', 'ZEROTWO_API_KEY', 'RAIKKEN_API_KEY', 'GITHUB_TOKEN', 'GH_TOKEN', 'ULTRAVIL_LOCAL_API_KEY']
      .map((name) => this.secrets.get(name)).filter((key): key is string => Boolean(key));
    if (sanitize(input, secrets) !== input || sanitize(query, secrets) !== query) {
      throw new Error('busca web recusada: termo protegido por política de credenciais');
    }
    return { query, category, secrets };
  }

  async execute(taskId: string, args: Record<string, unknown>, privateMode: boolean): Promise<string> {
    const input = typeof args.query === 'string' ? args.query : '';
    const category = typeof args.category === 'string' ? args.category : 'web';
    const request = this.validate(input, category, privateMode);
    return this.store.executeStep(taskId, 'web_search', args, async () => formatWebSearch(await this.search(request)));
  }

  private async request(source: Source, credentials: Credentials, input: SearchInput, signal: AbortSignal, filter: boolean, variant?: string): Promise<Result[]> {
    const { query, secrets } = input;
    const base = new URL(credentials.base);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) throw new Error('base indisponível');
    const url = new URL(base.toString().replace(/\/+$/, '') + source.path);
    if (credentials.auth && credentials.key) url.searchParams.set(credentials.auth, credentials.key);
    for (const [name, value] of Object.entries(source.params(variant ?? query))) url.searchParams.set(name, value);
    if (variant !== undefined && source.provider === 'stack') url.searchParams.set('filter', 'withbody');
    const response = await fetch(url, {
      signal, redirect: 'error',
      headers: { accept: source.provider === 'bing' ? 'application/rss+xml, application/xml' : 'application/json', 'user-agent': 'Ultravil/0.1 (research CLI)' },
    });
    const data = await readBody(response);
    const results = normalize(source.provider === 'bing' ? rssItems(data) : JSON.parse(data), query, source, secrets, variant !== undefined);
    return filter && source.id !== 'npm-registry' && source.provider !== 'node'
      ? rank(results, query, source, variant !== undefined) : results.slice(0, maxResults);
  }

  async collect(input: SearchInput): Promise<ResearchSources> {
    const selected = relevantSources(input.query, input.category);
    const results: Result[][] = selected.map(() => []);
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
          if (signal.aborted) break;
          try {
            const hits = await this.request(source, credentials, { ...input, query }, signal, true, variant);
            status[i].status = 'sem links relevantes';
            const merged = [...new Map([...results[i], ...hits].map((hit) => [hit.url, hit])).values()];
            results[i] = source.id === 'npm-registry' || source.provider === 'node' ? merged : rank(merged, query, source, true);
            if (results[i].length >= 4) break;
          } catch { /* não registra URLs autenticadas nem corpo do provedor */ }
        }
        if (results[i].length) status[i] = { id: source.id, status: 'ok', count: results[i].length };
      }
    }));
    return { hits: mergeHits(selected.map((source, i) => ({ source, results: results[i] })), input.query), sources: status };
  }

  private async search(input: SearchInput): Promise<SearchResponse> {
    const { query, category } = input;
    const scope = sha256(this.store.workspace);
    const key = `websearch:${scope}:v2:${category}:${sha256(query)}`;
    const cached = this.store.db.get('SELECT value_redacted FROM cache_entries WHERE key=? AND expires_at>?', [key, nowIso()]);
    if (typeof cached?.value_redacted === 'string') {
      try { return { ...JSON.parse(cached.value_redacted), cached: true } as SearchResponse; } catch { /* refaz a busca */ }
    }

    const available = sources[category].map((source) => ({ source, credentials: this.credentials(source.provider) }))
      .filter(({ credentials }) => !credentials.auth || credentials.key);
    if (!available.length) throw new Error('busca web sem provedor configurado; confira YUTA_API_TOKEN ou ZEROTWO_API_KEY');
    const rotationKey = `websearch.rr.${scope}.${category}`;
    const cursor = (Number(this.store.getSetting(rotationKey)) || 0) % available.length;
    this.store.setSetting(rotationKey, String((cursor + 1) % available.length));
    const rotated = [...available.slice(cursor), ...available.slice(0, cursor)];
    if (category === 'web') rotated.unshift(...prioritySources(query).map((source) => ({ source, credentials: this.credentials(source.provider) })));
    if (category === 'web' && techNews(query)) rotated.push({ source: hackerNews, credentials: this.credentials('hn') });
    const deadline = Date.now() + 12_000;
    for (const { source, credentials } of rotated.slice(0, 4)) {
      const timeout = Math.min(4500, deadline - Date.now());
      if (timeout <= 0) break;
      let results: Result[];
      try {
        results = await this.request(source, credentials, input, AbortSignal.timeout(timeout), category === 'web');
      } catch {
        continue;
      }
      if (!results.length) continue;
      const out = { source: source.id, results, cached: false };
      const now = nowIso();
      this.store.db.run('DELETE FROM cache_entries WHERE key LIKE ? AND expires_at<=?', [`websearch:${scope}:%`, now]);
      this.store.db.run(`INSERT INTO cache_entries(key,value_redacted,expires_at,created_at,updated_at) VALUES(?,?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET value_redacted=excluded.value_redacted,expires_at=excluded.expires_at,updated_at=excluded.updated_at`,
      [key, JSON.stringify(out), new Date(Date.now() + cacheTtl).toISOString(), now, now]);
      return out;
    }
    throw new Error('nenhum provedor de busca retornou links úteis; tente outro termo ou tipo de busca');
  }
}

export const formatWebSearch = ({ source, results, cached }: SearchResponse): string => [
  `[BUSCA_WEB: DADOS_NAO_CONFIAVEIS] ${source}${cached ? ' (cache)' : ''}`,
  ...results.map(({ title, url, snippet }, index) => `${index + 1}. ${title}\n${url}${snippet ? `\n${snippet}` : ''}`),
  '[/BUSCA_WEB]',
].join('\n');
