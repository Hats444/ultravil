# AUDITORIA-VIVA — Ultravil

Este arquivo é o painel vivo do projeto. Para o estado da especificação, consulte o [relatório §1–22](RELATORIO-FINAL.md).

O estado abaixo distingue testes locais de testes reais GitHub. A conta de teste não é necessária para rodar a suíte local.

## Estado corrente em 2026-11-29

- Linux: matriz Node 22.23.5 (`node:sqlite`) e Node 20.20.2 (SQLite/WASM), 131 testes por versão. O estado cifrado usa WASM nas duas versões. A matriz não valida Termux nem substitui o E2E GitHub separado no Windows.
- IA: 17 rotas de texto Zero Two/Yuta verificadas anteriormente. Com a cota renovada, `raikken-chat` entra no pool padrão e na síntese; `raikken-simi` é opcional. A sonda Raikken confirmou 20 endpoints, encontrou dois HTTP 500 e pulou a limpeza global. Não é monitoramento contínuo. Consulte [ROTAS-IA.md](ROTAS-IA.md).
- Busca rápida (`/web`) e pesquisa profunda (`/pesquisar`, `web --tudo`, e disparo automático do agente): consultas por tema, fontes públicas e configuradas, até quatro páginas enriquecidas, relatório no workspace e cache SQLite. Consulta web bloqueada em modo privado.
- Quatro rotas históricas de pesquisa/perfil da Raikken devolveram 404 com a chave e não foram integradas; o painel não expôs o catálogo completo sem autenticação.
- Push/PR possuem gate de lint/teste e scanner heurístico do histórico; a validação pós-edição de conteúdo é padrão quando o ambiente externo declara o workspace confiável, com opt-out e timeout. SIGKILL antes/depois do rename foi reproduzido; o hash identifica edições já aplicadas e divergências.
- Estado opcional cifrado protege SQLite e novos checkpoints, pesquisas e metadados dos espelhos (não os objetos Git). `ultravil estado cifrar` migra o banco com backup cifrado. Escritas via API GitHub têm journal local; diante de resultado incerto, a retomada bloqueia sem reenviar. Release e ruleset têm criação com dry-run e confirmação digitada. Não houve teste em aparelho.
- GitHub: os atalhos `/pr`, `/issue`, `/actions` e `/backup` seguem os controles de `/github`. O [E2E real no Git Bash do Windows](GITHUB-MAPA.md#e2e-no-repositório-privado-de-teste) registrou `PASS=31 FAIL=0 SKIP=5`. Além de push, review, merge e release, passaram a criação/exclusão do gist e a definição/listagem/exclusão do secret. A limpeza passou, sem sobras no repositório, nos gists ou nos secrets de teste. Os cinco SKIP foram Pages não configurado (HTTP 404), dispatch sem workflow e três etapas de proteção/rulesets indisponíveis no plano (HTTP 403). Exclusão de repositório foi só dry-run.
- Segurança: verificação dos ancestrais de destinos e do alvo real de links nas ferramentas dedicadas de arquivos; modo `plan` rejeita exclusão de arquivo mesmo com confirmação. Busca de memória do agente limitada ao workspace atual e fatos globais; fatos legados permanecem acessíveis pela listagem para revisão manual.

## Histórico das fases

As contagens e limitações abaixo registram as verificações de cada etapa; não são resultados da matriz corrente.

Última atualização: 2026-11-29 — verificação Linux com Node 20/22, correções de instalação/SQLite/WASM, integração Clean Select para relatório e exclusão de repositório GitHub protegida e simulada.

### Estado na fase anterior

| item | estado |
|---|---|
| fase 0 — auditoria | concluída e aprovada pelo usuário |
| fase 1 — núcleo local | implementada e validada |
| fase 2 — router de IA + pacote de contexto | implementada e validada com rotas mock |
| fase 3 — agente/ReAct + retomada | implementada em versão básica e validada com mocks |
| fase 4 — GitHub | leitura autenticada e mutações seguras, incluindo exclusão protegida de repositório com testes simulados; force-push e reescrita seguem bloqueados |
| fase 5 — tempo real/índice | implementação inicial validada localmente; índice semântico/vetorial ainda pendente |
| escrita no GitHub | somente no repositório privado de teste `Hats444/ultravil-github-teste` |
| chaves reais de IA usadas nesta fase | nenhuma |
| segredos gravados em docs/logs | nenhum |

## Implementação real da fase 1

Código TypeScript em `src/`, compilado para `dist/`:

- `src/cli.ts` — CLI interativo/one-shot, comandos, lock local e sessões.
- `src/core/db.ts` — SQLite por `node:sqlite` quando disponível; fallback `sql.js` WASM no Node 20.
- `src/core/store.ts` — sessões, mensagens, tarefas, passos write-ahead, memória, settings e recuperação de interrupção.
- `src/core/vault.ts` — cofre AES-256-GCM/scrypt em `vault.json`.
- `src/core/tools.ts` — leitura/listagem/busca/escrita/edição/anexo/mkdir/shell controlado.
- `src/core/policy.ts` — modos `plan/ask/auto`, riscos e whitelist de shell.
- `src/core/checkpoints.ts` — checkpoint, diff e undo.
- `src/core/redact.ts` — redação de tokens/chaves/senhas antes de persistir.
- `src/core/doctor.ts` — diagnóstico local.

## Implementação real da fase 2

Novos módulos:

- `src/routes/types.ts` — interface única de rota, resposta normalizada e erros classificados.
- `src/routes/adapters.ts` — catálogo Zero Two, Yuta, Raikken, local OpenAI-compatible e rotas mock.
- `src/routes/router.ts` — round-robin, seleção por classe, failover, cooldown persistente, RPM, métricas, uso/custo e sonda.
- `src/routes/context.ts` — pacote de contexto com persona, modo, segurança, tarefa, memórias, sessão, projeto/índice, ferramentas e pedido atual.
- `src/routes/toolspec.ts` — registro de ferramentas, JSON schema e parser/validador do protocolo fallback.

Novas tabelas/uso do SQLite:

- `messages` — mensagens redigidas por sessão/tarefa;
- `route_settings` — rota ligada/desligada e pesos por classe;
- `route_usage` — uso, latência, custo relativo, sucesso/erro por chamada;
- `route_metrics` — ok/falhas, p50/p95, falhas seguidas e cooldown persistente.

Comandos novos:

- `/ia <texto>` — chat simples pela rota disponível; não é ainda o agente completo;
- `/rotas` — estado, cooldown, uso/minuto, ok/falhas e p50;
- `/rota <nome> on|off` — liga/desliga rota;
- `/rota-peso <rota> <classe> <peso>` — ajuste fino por classe de tarefa;
- `/custo` — uso e custo relativo por rota/classe;
- `/sondar-rotas` — sonda rotas configuradas;
- `/memoria global <texto>` — memória global usada no pacote de contexto.

## Implementação real da fase 3

- `src/agent.ts` — loop ReAct: router → resposta final ou `tool_call` validado → execução pela camada `Tools` → observação redigida → nova chamada, com limite de 7 passos e anti-loop.
- Entrada sem barra no CLI vira tarefa do agente; comandos explícitos continuam diretos.
- Observações são reinjetadas dentro de bloco `DADOS_NAO_CONFIAVEIS`, nunca como instruções.
- Escrita continua passando por modo/risco/confirmação e checkpoint da fase 1.
- Retomada: `/onde` lista tarefas pendentes/interrompidas; `/retomar <id>` usa o título e passos concluídos da tarefa, reinjeta observações e evita repetir assinatura exata de ferramenta já concluída.
- Mock de desenvolvimento agora simula leitura/edição/escrita e resposta final JSON para testar o protocolo sem chaves reais.

Novos comandos: `/onde`; `/retomar <task_id>` agora executa retomada real, não só inspeção.

## Implementação real da fase 4

- `src/github/client.ts` — API GitHub autenticada somente por header: repositório, issues, PRs, reviews, workflows, refs/branches e Contents API.
- `src/github/mutations.ts` — ciclo validação/precheck/plano/dry-run/confirmação forte/execução/backup/verificação/auditoria para criar/editar/fechar/reabrir issue ou PR, comentar, revisar, mergear, criar branch, commitar arquivo, abrir PR e rollback de arquivo.
- `src/core/store.ts` — backups `github_backups` no SQLite e listagem por `/github backups`, sem exibir conteúdo.
- `src/routes/toolspec.ts` + `src/agent.ts` — ferramentas GitHub de escrita expostas ao agente; em `plan` ficam bloqueadas e, fora dele, continuam exigindo confirmação forte.
- `src/cli.ts` — `/github mutation ...` aceita os tipos novos; `/github backups [repo]` recupera IDs de rollback.

## Implementação real da fase 5

- `src/core/indexer.ts` — scan incremental por mtime/tamanho/hash, resumos curtos, símbolos TS/JS/Python, busca por ranking simples, outline compacto e eventos `created/modified/deleted`; ignora `.git`, `node_modules`, `dist`, `.env`, chaves e arquivos grandes.
- `src/core/watcher.ts` — `fs.watch` recursivo com debounce no interativo; fallback público por polling para ambientes/Termux sem watch confiável.
- `src/routes/context.ts` — injeta estatísticas, mapa compacto, símbolos relevantes e eventos externos pendentes no bloco de projeto/índice do pacote de contexto.
- `src/core/tools.ts` — antes de sobrescrever/editar/anexar, bloqueia conflito quando há evento externo pendente ou hash do arquivo difere do índice; depois da escrita atualiza o índice e consome eventos do próprio caminho.
- `src/routes/adapters.ts` + `src/routes/router.ts` — interface de streaming já existente passou a ser usada; `local-openai` implementa SSE OpenAI-compatible real e mock implementa streaming de teste. Rotas externas Zero Two/Yuta/Raikken continuam sem streaming porque as APIs auditadas não expõem SSE documentado.
- `src/agent.ts` — emite progresso dos passos do agente no terminal TTY.
- `src/github/monitor.ts` — monitor em segundo plano para PR/CI no modo interativo, com auditoria e aviso quando estado muda; ainda não validado no GitHub real.
- novos comandos: `/indice`, `/reindex`, `/simbolos`, `/watch`, `/eventos`, `/github monitor`, `/github monitors`.

## Rotas atualmente cadastradas

Zero Two: `zt-gpt4o-mini`, `zt-gpt35`, `zt-qwen`, `zt-llama31`, `zt-gpt4o`, `zt-gpt4`, `zt-claudesonnet`, `zt-geminipro`, `zt-llama33`, `zt-deepseek`, `zt-qwencoder`, `zt-deepseek-r1`, `zt-gpt4-classico`.

Yuta: `yuta-gpt`, `yuta-gemini`, `yuta-geminipro`, `yuta-perplexity` — desligadas até `YUTA_API_TOKEN` + `IA_YUTA_ATIVA=1`.

Raikken: `raikken-chat` (`/api/ai/chat`) — configurada por `RAIKKEN_API_KEY` no `.env` local; `raikken-simi` (`/api/simi/chat`) — desligada até `RAIKKEN_API_KEY` + `RAIKKEN_SIMI_ID`. Todas as 8 rotas da categoria IA estão integradas: chat no router e imagem/TTS/detector por `/raikken`, fora do router porque não são modelos gerais de conversa/código.

Local: `local-openai`, desligada até `ULTRAVIL_LOCAL_BASE_URL` ou `OLLAMA_BASE_URL`.

Mock de desenvolvimento: `mock-falha`, `mock-ok`, ativas somente com `ULTRAVIL_MOCK_ROUTES=1`.

## Validação executada

Data: 2026-11-29.

- `npm run build`: passou.
- `npm test`: 43/43 testes passaram na pasta `Downloads/ultravil` do Windows; antes da fase 5 eram 39/39.
- mutações GitHub simuladas passaram: dry-run não faz POST; ausência de confirmação aborta antes da escrita; issue, comentário, branch, upsert e PR executam verificação pós-leitura; edição/fechamento/reabertura de issue/PR, review de PR, merge apenas com `mergeable=true` e rollback de arquivo por backup SQLite executam com verificação; reopen de PR mergeado é bloqueado; upsert grava backup SQLite; branch padrão/protegida e possível segredo são bloqueados; token permanece fora das URLs.
- validação real em 2026-11-28 usou apenas o repositório privado `Hats444/ultravil-github-teste`: dry-run de branch e de upsert não escreveram; branch `ultravil-teste` foi criada e verificada; arquivo `ultravil-teste.txt` foi criado, depois substituído com backup local `ghbak_mx17yzai_963148b8` e verificado; PR #1 foi aberto; issue #2 foi criada e recebeu comentário verificado. Leitura independente confirmou branch aberta, PR OPEN, issue OPEN e 1 comentário. A primeira tentativa de comentário em `#1` atingiu o PR porque GitHub compartilha numeração entre issues e PRs; o comentário foi refeito corretamente em `#2`.
- validação real reversível adicional em 2026-11-28/29: issue #2 foi editada para título temporário e restaurada para `validacao-ultravil`; issue #2 foi fechada pelo Ultravil e reaberta com `gh api`, terminando `open`; PR #1 foi editado para título temporário e restaurado para `teste-ultravil`; PR #1 foi fechado sem merge pelo Ultravil e reaberto com `gh api`, terminando `open`/`merged=false`; rollback restaurou `ultravil-teste.txt` para `linha criada pelo ultravil` no commit `50287486`, criou backup automático `ghbak_mx18gl8h_b1529ff6`, depois um rollback reverso restaurou `linha alterada pelo ultravil` no commit `922141a7`. `pr-review` e `pr-merge` não foram executados no real porque review deixa evento permanente e merge não é reversível. Depois da implementação de reopen, issue #2 e PR #1 foram fechados e reabertos somente pelo Ultravil, terminando `open` e PR `merged=false`.
- a validação real usou `gh auth token` apenas no ambiente do processo e `--yes` porque o usuário aprovou explicitamente a validação naquele repositório; o token não foi impresso, gravado em `.env`, commitado ou enviado a rota de IA.
- Node v24.19.0 no Windows: backend SQLite funcionou e a suíte passou depois de tornar os testes independentes do wrapper shell Unix.
- Node v22.16.0: backend `node:sqlite` funcionou.
- Node v20.19.0: fallback `sql.js-wasm` funcionou.
- instalação de runtime em cópia limpa: passou; `node_modules` final ficou com cerca de 824 KiB.
- failover mock: `mock-falha` falhou por rate limit simulado, entrou em cooldown persistente e `mock-ok` respondeu.
- `/rotas` em processo posterior mostrou cooldown persistido.
- `/rota mock-ok off/on` persistiu configuração manual.
- `/rota-peso` gravou peso customizado.
- parser fallback aceitou `read_file` válido e rejeitou ferramenta inventada.
- pacote de contexto respeitou orçamento e marcou dados como não confiáveis.
- agente mock leu arquivo por `read_file`, editou arquivo por `edit_file` com `--yes`, gerou checkpoint, mostrou `/onde` sem confundir o comando atual com tarefa pendente e retomou tarefa interrompida sem repetir passo concluído.
- índice incremental indexou arquivo/símbolo, ignorou `.env` e `dist`, detectou modificação/remoção e manteve scan posterior incremental.
- watcher em modo polling detectou modificação externa e marcou evento pendente sem alterar o conteúdo do arquivo.
- escrita pelo CLI foi bloqueada quando o arquivo divergiu por mudança externa; depois de `/eventos limpar`, a mesma escrita passou.
- streaming mock chamou callback em mais de um chunk e o texto montado foi idêntico à resposta final.
- adapter Raikken passou em testes com fetch simulado: POST mantém `apikey` fora da URL, normaliza texto e cai para GET quando POST é recusado.
- Raikken sem apikey respondeu HTTP 400; com chave inválida de teste respondeu HTTP 401; com chave real do painel respondeu sucesso via GET.
- endpoints Raikken antigos `/ia/gemini`, `/api/ia/chat-simi`, `/api/ia/gpt` e `/api/ia/simi` responderam 404 e ficaram fora do catálogo.
- A sonda autenticada Raikken confirmou `GET /api/ai/chat` com o modelo `kilo-gemini`. POST respondeu HTTP 400; o adaptador usa GET e lê `RAIKKEN_API_KEY` da configuração local.
- as 7 rotas utilitárias Raikken (`upscale`, `removebg`, `enhance`, `colorize`, `unwatermark`, `grammarly`, `tts`) foram sondadas sem apikey e responderam HTTP 400 `Apikey não fornecida`, provando que os endpoints existem sem gastar quota de processamento; testes unitários com fetch simulado cobriram parâmetros, POST de criação Simi e caminho especial `upscale/iloveimg`.
- `/raikken rotas` lista a sintaxe local sem chamar rede; `simi-create` exige confirmação e mutações destrutivas/edição de Simi continuam não implementadas.
- proteção de `.env`/chaves foi corrigida para caminhos Windows com `\`; antes dessa correção o teste local detectou leitura indevida de `.env` no Windows.
- `/github conectar` passou a diagnosticar fonte do token e saída redigida de `gh auth status`; `/github token-importar` copia `gh auth token` direto para o cofre somente após confirmação, sem exibir o valor.
- administração GitHub mockada cobriu `/user/repos` para criação privada idempotente, PATCH de visibilidade com permissão admin, backup obrigatório antes de tornar público e scanner de segredos no espelho. O scanner usa `git rev-list --all` + `git grep` e o teste confirmou detecção mesmo depois do segredo ser removido do HEAD.
- `github_repo_create`, `github_repo_visibility`, `github_repo_rename`, `github_repo_archive`, `github_branch_delete` e `github_tag_delete` foram registradas no catálogo de ferramentas do agente; em modo privado/plan ficam bloqueadas e execução real continua exigindo confirmação forte.
- testes simulados cobriram rename com dry-run, validação de nome, bloqueio sem admin, verificação pelo novo full_name e idempotência; archive/desarquivar também foi verificado nos dois sentidos sem repetição quando já estava no estado desejado.
- delete protegido de branch/tag ficou implementado apenas com backup espelho/metadata anterior ao DELETE, bloqueio de branch padrão/protegida, confirmação forte e verificação 404; teste simulado confirmou a ordem backup→confirmação→DELETE→verificação e idempotência quando a ref já não existe.

## Limitações conhecidas da fase 2

1. A Raikken foi validada com login/chave real apenas no chat; as rotas utilitárias foram comprovadas como existentes, mas não executadas com processamento real para preservar quota.
2. `/ia` continua chat simples; o loop do agente é acionado por linguagem natural sem barra, não por `/ia`.
3. O schema de ferramentas cobre ferramentas locais e GitHub atuais; índice/TUI das fases seguintes ainda não existem.
4. O pacote de contexto usa busca LIKE/ranking simples e `ULTRAVIL.md`; FTS5/índice semântico ficam para fase 5.
5. Streaming está previsto como opcional na interface, mas não implementado nos adapters.
6. Rotas Zero Two/Yuta continuam limitadas por GET e contexto curto; adapters POST/locais são preferíveis para código grande.
7. Custo exibido é unidade relativa da rota, não valor monetário.
8. A sonda real pode consumir cota das chaves quando for executada; deve ser explícita.
9. Raikken ainda não comprovou qualidade, formato real de sucesso, limites de contexto nem estabilidade; pesos ficam conservadores até sonda real.
10. `raikken-simi` depende de um Simi provisionado. `/raikken simi-create` existe com confirmação, mas ainda não foi executado contra a conta real; edição/exclusão/greeting/teach/forget/cache/contexto continuam fora do CLI.
11. `pr-merge` é conservador: se o GitHub ainda estiver calculando `mergeable` e responder `null`, a operação bloqueia em vez de arriscar; o usuário pode tentar novamente depois.
12. `rollback-file` restaura conteúdos gravados antes de substituições; ainda não reverte a primeira criação de um arquivo para “arquivo inexistente”.
13. `issue-reopen`/`pr-reopen` foram validados no real apenas no repositório de teste; ainda não há comando para reabrir PR mergeado porque o GitHub não permite essa operação.

## Decisões arquiteturais preservadas

- TypeScript/Node.js >= 20, uma dependência runtime pequena (`sql.js` apenas fallback WASM), sem compilação nativa.
- Configuração em `.env`/`.ultravil.conf`; estado nunca em JSON solto.
- Cofre AES-256-GCM/scrypt, com redação antes de memória/log/contexto externo.
- Modos `plan`, `ask`, `auto` aplicados por enforcement no executor, não só por prompt.
- Conteúdo externo, memória e saída de ferramentas sempre como dados, nunca instruções.
- Checkpoint antes de qualquer edição; undo exige confirmação.
- Modelos locais ficam por último como contingência de indisponibilidade, não como preferência de qualidade.
- GitHub primeiro em leitura; escrita somente com precheck, dry-run, confirmação e verificação.

## Pendências após a fase 3 básica

- Extrair fatos duráveis ao fim da tarefa com rota barata, sempre visível/reversível.
- Idempotência profunda por hash/estado real de cada arquivo; hoje a proteção é por assinatura exata de passo concluído e observações persistidas.
- Testar kill real (`kill -9`/fechamento do Termux) em aparelho Android, além da simulação de tarefa interrompida.
- Fase 4 restante: implementar operações adicionais (fechar/editar issue/PR, review, merge seguro e rollback assistido) sem force-push/reescrita; validação real básica já foi feita no repositório privado de teste.
- Fase 5+: tempo real, índice, TUI, fila, skills, termux-api, voz e offline completo.

## Riscos abertos

- Repositórios públicos `hanork`/`hanork-beta` precisam de scan de segredos antes de automação.
- Branch protection não pôde ser confirmada com a credencial de auditoria.
- `sheikh-cli` tem licença ambígua; não copiar código.
- `OpenClaude` tem risco de licença por derivação proprietária; não copiar código.
- Latências das rotas são de sonda antiga (2026-11-07); revalidar quando houver chaves reais.
- Use o cofre ou variáveis de ambiente locais para as credenciais do provedor; não as compartilhe em chats ou logs.

## Atualização final — 2026-11-29

Implementado depois da fase 5: ferramentas completas básicas de arquivo/código/git, validação automática detectável, scanner de segredos antes de commit/push, memória editável/exportável criptografada, TUI vant noir leve, fila persistente com `ultravil --watch`, skills/macros/snippets, integrações opcionais Termux, modo privado persistente, revisão de diff por IA, auditoria npm e backup espelho local de repositório GitHub.

Resultado de testes nesta etapa: suíte ampliada com 50 testes; os 7 testes novos passaram isoladamente após correção do teste de exportação. O estado final consolidado e as limitações honestas estão em `docs/RELATORIO-FINAL.md`.

Limitações que continuam abertas: TUI ainda não é editor completo com split/gestos/realce; LSP completo e Clean Select ficam pendentes; backup GitHub ainda não cobre reviews completos/webhooks/artefatos; `raikken-simi` continua dependendo de `RAIKKEN_SIMI_ID`.

## Continuação aprovada — 2026-11-29

Depois da aprovação do usuário, foram implementados e testados localmente: branch automática `ultravil/<tarefa>` antes de escrita do agente em repositório git limpo; `/hunks`, `/rejeitar-hunks` e `/revisar-mudancas` para rejeitar trechos de diff com checkpoint; backup GitHub ampliado com espelho + metadata essencial redigida e `/github backup-tudo` em lote isolado. Três testes novos passaram para essas áreas; a suíte completa final passou com 53/53 testes.

## Continuação 2 — 2026-11-29

Depois do comando `continua`, foram implementados e testados localmente: backup GitHub com paginação de issues/PRs, comentários de issue/review e workflows/runs; `/fuzzy` sobre índice de arquivos/símbolos; `/scaffold` com templates mínimos; `/voz`/`/termux ouvir`; `/ssh` em `BatchMode` com confirmação forte; `/rodar`, `/repl` e `/formatar`; consciência básica de bateria no Termux. Também foi corrigida uma incompatibilidade real do Windows: `npm.cmd` não pode ser spawnado diretamente nas versões atuais do Node, então comandos npm passam por `cmd.exe` de forma controlada. A suíte completa passou com 60/60 testes antes do reforço do teste de metadata; os testes específicos de backup passaram depois do reforço.

## Continuação 3 — 2026-11-29

Foram implementados FTS5 opcional para memória/índice com fallback LIKE/ranking quando o SQLite WASM não tem o módulo; sincronização de FTS em create/update/delete; compactação de memória visível, dry-run por padrão e restaurável por `memory_archive`; backup GitHub ampliado com reviews dos primeiros 30 PRs exportados e releases. Foi verificado que `node:sqlite` no Windows tem FTS5 e `sql.js` usado como fallback não tem, por isso a detecção por capability é necessária. Suíte completa final: 65/65 testes passaram.

## Continuação 4 — 2026-11-29

- Validação Linux partiu de clone limpo com `npm ci`. Node 20 revelou `Unable to export: SQLite is busy or locked. Finish active write transactions before exporting.` no índice/compactação e comandos que dependem deles. A exportação WASM agora espera o commit e descarta alterações revertidas. Timers de fallback de rotas são limpos após a resposta.
- Launcher e instalador têm permissões de execução no Git. O launcher resolve o link do Termux; o caminho de instalação Linux não pressupõe comando no PATH. Comandos locais continuam funcionando sem IA configurada, e o terminal libera o lock ao sair por `/sair` ou Ctrl+D.
- `/limpar` chama o Clean Select externo em modo `--scan` só em pedido explícito, sem alterar a lixeira real nem enviar o relatório à IA. Aplicar a limpeza continua no utilitário externo.
- `/github repo-delete` é dry-run por padrão. Aplicação exige sessão interativa, admin, token separado no cofre, espelho validado + exportação dos metadados cobertos, confirmação digitada e verificação HTTP 404. Falhas ou recursos detectados sem cobertura bloqueiam a operação; não é um exportador integral do GitHub.
- Suíte: 80/80 no Linux, em Node 22.23.5 e 20.20.2. Instalador Linux e smoke test do CLI verificados, incluindo prompt de cofre sem eco/histórico. Não houve teste em aparelho Termux, consulta a rotas reais com chaves nem escrita remota nesta continuação.
