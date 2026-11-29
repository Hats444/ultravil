# ROTAS-IA — Ultravil

Os resultados de sondas são históricos, não garantias de cota ou disponibilidade. Use a [auditoria viva](AUDITORIA-VIVA.md) para distinguir o que está integrado do que foi apenas observado.

## Pesquisa web — sonda de 2026-11-29

As chamadas usaram consultas curtas e credenciais de teste quando exigidas. A busca rápida normaliza título/link/trecho sem abrir as páginas; a pesquisa profunda pode extrair texto das páginas mais relevantes. Resultados sem link de referência, vazios, HTML ou erro do provedor não entram no pool. `web_search` e `/buscar web` compartilham o cache SQLite de cinco minutos e o failover; `/privado` bloqueia ambos antes do cache.

| Provedor | Endpoint GET | Resultado da sonda e integração |
|---|---|---|
| Yuta | `/api/pesquisas/google-search` | 200; `TypeScript` retornou resumo, link e relacionados. `typescript ultima versao` e `como usar node:sqlite` retornaram `status:true`, mas resumo, resposta, URL e relacionados vazios. A variante `/api/google-search` devolveu 404. Busca geral apenas quando os links passam no filtro de relevância |
| Yuta | `/api/pesquisas/filmes-search` | 200; sinopses e URLs de pôster, sem link de referência no retorno sondado; fora |
| Yuta | `/api/pesquisas/github-stalker` | 200; perfil público e link para `octocat`. Tipo `github` |
| Yuta | `/api/pesquisas/lyrics-search` | 200 com `status:false`; fora |
| Yuta | `/api/pesquisas/pensador-search` | 200; frases sem links de referência; fora |
| Yuta | `/api/pesquisas/playstore-search` | 200; apps e links Play Store. Tipo `apps` |
| Yuta | `/api/pesquisas/tiktok-search` | 200 com `status:false`; fora |
| Yuta | `/api/pesquisas/wallpaper-search` | 200 com lista vazia; fora |
| Yuta | `/api/pesquisas/wiki-search` | 200; resumo e link da Wikipédia. Tipo explícito `wiki` |
| Yuta | `/api/pesquisas/yt-search` | 200; vídeo e link. Tipo `youtube` |
| Yuta | `/api/ias/geminivoz` | 200; áudio binário, não texto. Fora do pool de chat |
| Yuta | `/api/noticias/g1`, `/api/noticias/cnn`, `/api/noticias/uol`, `/api/noticias/politica`, `/api/noticias/ibge` | 200 em cada; artigos e links. Tipo `noticias` |
| Zero Two | `/api/bing-search`, `/api/npm/search`, `/api/stalker/github` | 500 em cada; fora |
| Zero Two | `/api/googlesrc` | Sondas anteriores sem JSON útil; nova sonda 200 JSON com `result:[]` para SQLite; fora |
| Zero Two | `/api/youtube-channel` | 200; dados e handle público. Tipo `canal` |
| Zero Two | `/api/noticias/estadao`, `/api/noticias/globo`, `/api/noticias/poder360`, `/api/noticias/uol` | 200 em cada; artigos e links. Tipo `noticias` |
| Zero Two | `/api/get/noticias-space` | 200; notícias espaciais com links. Tipo `noticias` |
| Zero Two | `/api/noticias/cnnbrasil`, `/api/noticias/jovempan`, `/api/e-sports_noticias` | 200 em cada, sem resultados na sonda; fora |
| Zero Two | `/api/esporte_noticias` | 200; manchetes e links de futebol. Entra em pesquisa profunda sobre notícias esportivas |
| Yuta | `/api/noticias/esportes` | 200; artigos e links. Entra em pesquisa profunda sobre notícias esportivas |
| Yuta | `/api/noticias/noticias-atuais` | 200 com `status:false`; fora |
| Zero Two | `/api/encontrei/buscar`, `/api/pesquisa/pensador` | Primeiro 500; segundo 200 com frases e imagens, sem links de referência; fora |
| Bing RSS | `/search?format=rss` | Busca geral sem chave, com filtragem de links fora do assunto |
| Stack Exchange | `/2.3/search/advanced` | Busca sem chave de perguntas do Stack Overflow |
| DuckDuckGo HTML/Lite | `/html/`, `/lite/` | Challenge HTTP 202 ou indisponível em parte das sondas; não integrado |
| Hacker News/Algolia | `/api/v1/search` | Fallback apenas para consultas de notícias de tecnologia |
| Registro npm | `/<pacote>/latest` | Fonte pública sem chave para consultas de última versão em português/inglês; consulta à tag `latest`, não à última prévia |
| Node.js | `/api/<módulo>.json` | Referência oficial sem chave, priorizada em consultas a módulos `node:...` |
| Raikken | — | Nenhuma fonte de pesquisa ativa verificada; veja a sonda abaixo. `raikken-chat` participa da síntese, não da coleta de fontes. |

Configuração: `YUTA_API_TOKEN` (`YUTA_API_BASE` opcional) habilita pesquisa Yuta sem exigir `IA_YUTA_ATIVA`; `ZEROTWO_API_KEY` (`ZEROTWO_API_BASE` opcional) fornece os canais e feeds Zero Two. Não coloque segredos nas consultas nem publique o `.env`.

`/pesquisar` / `deep_research` agrega Yuta Google/Wikipédia, Bing RSS e a API Wikimedia (português e inglês). Para temas técnicos, inclui Stack Overflow e, quando pertinente, npm, documentação oficial do Node.js e do GitHub, e busca pública de repositórios do GitHub. Também inclui as fontes específicas do assunto, como canais, vídeos, apps e feeds. A consulta de cada fonte usa termos adaptados ao seu idioma; quando há poucos resultados, tenta mais uma variante no mesmo prazo. O relatório identifica cada fonte que participou ou foi pulada. A documentação pública do Yuta retornou 403; a rechecagem ficou restrita às rotas conhecidas. A página pública de Zero Two foi consultada; não apresentou um endpoint técnico novo de Wikipédia/dicionário.

## Raikken com cota — 2026-11-29

A sonda anterior recebeu HTTP 403 por falta de cota. Com cota disponível, **20 endpoints retornaram saída esperada, 2 falharam e 1 foi deliberadamente omitido**:

| Método e endpoint | Resultado |
|---|---|
| GET `/api/ai/chat` | 200; texto em `resultado.resposta`; GET usa `text`, POST com chave só no corpo recebeu 400 |
| GET `/api/ai/image/upscale` | 500 em duas tentativas |
| GET `/api/ai/image/removebg` | 200, PNG binário, com segunda URL pública; a primeira retornou 500 |
| GET `/api/ai/image/enhance` | 500 em duas tentativas |
| GET `/api/ai/image/colorize` | 200; lista de URLs em `resultado.image_url` |
| GET `/api/ai/image/unwatermark` | 200; URL em `resultado.image_url` |
| GET `/api/ai/grammarly` | 200; classificação com `score` e `alertRanges` |
| GET `/api/ai/tts` | 200; URL em `resultado.audio_url` |
| POST `/api/simi/create` | 200; criou um único `ultravil-teste`; chave só no corpo recebeu 400 |
| GET `/api/simi/list` | 200; listagem antes da criação e após a limpeza, sem mudança nos registros preexistentes |
| GET `/api/simi/stats` | 200; estatísticas |
| GET `/api/simi/:id` | 200 antes da exclusão; 500 após exclusão, não 404 |
| PATCH `/api/simi/:id` | 200; prompt atualizado |
| DELETE `/api/simi/:id` | 200; `deletado: true` |
| GET `/api/simi/chat` | 200; texto em `resultado.answer`, sem contexto do provedor |
| GET `/api/simi/:id/greeting` | 200; saudação |
| GET `/api/simi/teach` | 200; ensinou a amostra no Simi descartável |
| GET `/api/simi/forget` | 200; `removido: true` para a amostra |
| GET `/api/simi/:id/cache` | 200; consultou o cache |
| DELETE `/api/simi/:id/cache` | 200 sem corpo, em cache já vazio |
| GET `/api/simi/:id/context` | 200; consultou o contexto |
| DELETE `/api/simi/:id/context` | 200 sem corpo, em contexto já vazio |
| DELETE `/api/simi/context/all` | Não chamado nem integrado: afetaria outros Simis |

Nenhum Simi preexistente foi alterado. `raikken-chat` entra no pool de texto e na rotação de síntese barata ao configurar `RAIKKEN_API_KEY`. `raikken-simi` exige `RAIKKEN_SIMI_ID` de um Simi próprio e ativação explícita por `/rota raikken-simi on`. Não use o ID descartável. A Raikken espera a chave na query; o Ultravil não imprime essa URL nem segue redirecionamentos. A disponibilidade e a cota podem mudar.

### Sonda de pesquisa fora de IA/Simi

O site da API anuncia `/docs` no sitemap, mas a navegação pública devolveu `/docs` → `/dash` → página inicial. OpenAPI e Swagger devolveram 404. O site institucional não expôs outro catálogo. O Subaru-Base, projeto ligado no site institucional, ainda referencia rotas históricas em tags públicas. Uma consulta autenticada por candidata obteve:

| Endpoint histórico (GET) | Assunto | Resultado |
|---|---|---|
| `/api/play/search` | Vídeos | 404, rota não encontrada |
| `/api/pinterest` | Imagens | 404, rota não encontrada |
| `/tiktok-src` | TikTok | 404, rota não encontrada |
| `/api/stalk/yt` | Canal YouTube por nome | 404, rota não encontrada |

Nenhuma candidata foi adicionada ao `web_search` ou ao `deep_research`. Isso não confirma a ausência de rotas não publicadas no painel autenticado.

## Última sonda autenticada do Ultravil — 2026-11-29

Cada uma das 17 rotas abaixo (13 Zero Two, 4 Yuta) respondeu ao prompt curto `Responda apenas: OK` com HTTP 200 e texto normalizado naquela sonda. Não é monitoramento contínuo nem garantia de disponibilidade ou cota. Os nomes são rótulos dos endpoints; a resposta não confirmou a versão exata do modelo. As classes indicam a preferência de uso, não garantia de contexto longo nem suporte nativo a ferramentas.

| Provedor | Endpoint | Rótulo | Classe preferencial | Latência da sonda |
|---|---|---|---|---:|
| Zero Two | `/api/ia2/gpt4o_mini` | GPT-4o mini | rápida | 1,87 s |
| Zero Two | `/api/ia2/gpt35` | GPT-3.5 | rápida | 2,17 s |
| Zero Two | `/api/ia2/qwen` | Qwen | rápida | 1,71 s |
| Zero Two | `/api/ia2/llama31` | Llama 3.1 | rápida | 1,80 s |
| Zero Two | `/api/ia2/gpt4o` | GPT-4o | código/conversa | 1,57 s |
| Zero Two | `/api/ia2/gpt4` | GPT-4 | código/conversa | 2,01 s |
| Zero Two | `/api/ia2/claudesonnet` | Claude Sonnet | código/conversa | 2,00 s |
| Zero Two | `/api/ia2/geminipro` | Gemini Pro | logs/resumo | 2,19 s |
| Zero Two | `/api/ia2/llama33` | Llama 3.3 | texto geral | 1,65 s |
| Zero Two | `/api/ia2/deepseek` | DeepSeek | código/logs | 1,77 s |
| Zero Two | `/api/ia2/qwencoder` | Qwen Coder | código | 1,54 s |
| Zero Two | `/api/ia2/deepseek_r1` | DeepSeek R1 | código/logs | 1,79 s |
| Zero Two | `/api/ia/gpt` | GPT clássico | código/rápida | 1,22 s |
| Yuta | `/api/ias/gpt` | GPT | código/rápida | 1,20 s |
| Yuta | `/api/ias/gemini` | Gemini | logs/resumo/rápida | 0,68 s |
| Yuta | `/api/ias/gemini-pro` | Gemini Pro | logs/resumo/rápida | 0,66 s |
| Yuta | `/api/ias/perplexity-ai` | Perplexity | resumo | 1,19 s |

Fora do pool ativo:

- **Zero Two:** sondados todos os 29 modelos de texto anunciados por `/api/ia2/modelos`. Dezessete nomes voltaram a devolver erro de provedor sob HTTP 200. `/api/ia/generate-code` retornou HTTP 500 com os parâmetros documentados; `/api/ia/generate-poem` gerou texto com parâmetros próprios de poesia, não é chat geral. `/api/ia/zerotwo` respondeu texto, mas mantém persona própria e não seguiu o prompt curto; fica fora do agente.
- **GPT-4 clássico:** `/api/ia/gpt4` respondeu inicialmente em 5,95 s, mas o prompt enviado pelo CLI devolveu erro de provedor em duas verificações; fica desligada por padrão. Isso não afeta `/api/ia2/gpt4`, que passou.
- **Raikken:** sondada separadamente acima. `raikken-chat` agora entra no pool padrão com chave válida; um override local anterior de `off` ainda precisa ser reativado manualmente. `raikken-simi` fica desligada por padrão.
- **Yuta:** `/docs` bloqueada por intersticial HTTP 403; as quatro rotas conhecidas da tabela foram verificadas com o token atual. Não foi possível verificar a completude do catálogo privado. `/api/ias/geminivoz` é voz com persona própria e não entra no pool.
- **Imagem/TTS:** são utilitários separados, não adapters de texto. A tabela Raikken acima registra o processamento observado com cota.

No Windows ou Linux, copie `.env.example` para `.env` no workspace em que o Ultravil roda (ou indicado por `--workspace`). Preencha localmente `ZEROTWO_API_KEY` e `YUTA_API_TOKEN` com os valores correspondentes e `IA_YUTA_ATIVA=1`. As bases `ZEROTWO_API_BASE`, `YUTA_API_BASE` e `RAIKKEN_API_BASE` são opcionais; use os padrões públicos ou a base correta da sua conta. `YUTA_BOT_KEY` não é usada. Para os utilitários Raikken e o teste explícito das rotas, use somente `RAIKKEN_API_KEY` **da API de IA**, não do painel de hospedagem; `RAIKKEN_SIMI_ID` é necessário só para o Simi. Não publique o `.env`; o GitHub deve receber apenas o template. `/rotas` mostra configuração; `/sondar-rotas` faz chamadas reais. O fallback OpenAI-compatible local continua por último (e é o único elegível em modo offline).

---

## Integração no Ultravil

- Os adaptadores de texto normalizam respostas de Zero Two, Yuta e Raikken. O roteador usa pesos, orçamento por rota e cooldown conforme os resultados recentes.
- `raikken-chat` pode sintetizar pesquisas, mas não fornece fontes web. `raikken-simi` só fica disponível com um ID configurado localmente; não inclua IDs reais em exemplos ou relatórios.
- Em modo privado, apenas o endpoint OpenAI-compatible local configurado pode ser usado para IA. A coleta web fica bloqueada.
- Use `/rotas` para ver a configuração e `/sondar-rotas` para testar os provedores. Falhas e limites observados em sondas anteriores não garantem o estado atual.
