# Relatório final Ultravil

Data: 2026-11-29

## Pronto

- Núcleo local TypeScript/Node 20+: CLI interativo e one-shot, sandbox de workspace, política de risco, modos `plan/ask/auto`, lock de instância e diagnóstico.
- SQLite persistente: sessões, mensagens, tarefas, passos write-ahead, memórias, checkpoints, auditoria, fila, métricas de rotas, índice e eventos de watcher.
- Ferramentas de arquivo: ler intervalo, listar, árvore, buscar texto, encontrar arquivo, stat, escrever, editar por trecho, editar linha, anexar, mkdir, mover e apagar arquivo com checkpoint.
- Checkpoints/diff/undo persistentes, inclusive `/undo N` para voltar vários checkpoints ativos.
- Shell restrito com whitelist e redação/truncamento de saída.
- Memória independente de provedor: adicionar, listar, buscar, editar, esquecer, exportação criptografada, diário de auditoria e extração automática opcional por IA.
- Cofre AES-256-GCM/scrypt, verificação de senha, permissão restrita, lock em processo e segredos nunca impressos.
- Router de IA com interface única, normalização, fallback JSON validado, round-robin, cooldown persistente, métricas, pesos por classe, custo relativo e pacote de contexto anti-injection por janela.
- Raikken com cota: chat no pool e na síntese; Simi por ID, grammarly, TTS e três operações de imagem verificados. Upscale/enhance retornaram 500; exclusão global de contexto não é exposta. Consulte a [tabela por endpoint](ROTAS-IA.md#raikken-com-cota--2026-11-29).
- Agente ReAct em linguagem natural com ferramentas, observações persistentes, retomada `/onde`/`/retomar` e progresso em TTY.
- Validação de projeto por detecção de runner (`lint/test/build` Node, Python, Rust, Go, Make), validação rápida após edição e scanner de segredos antes de commit/push.
- GitHub leitura segura e mutações com precheck, dry-run, confirmação forte, execução, verificação, relatório e backups SQLite de arquivos substituídos.
- GitHub validado em repositório privado de teste: o E2E real no Git Bash do Windows confirmou branches temporárias, commit por API, push validado, PR com comentário/review e merge squash, release, issue, backup, gist não listado, secret de repositório do Actions e limpeza. Testes reais anteriores cobriram edição, fechamento/reabertura e rollback de arquivo.
- Índice incremental de arquivos/símbolos, watcher com polling fallback, eventos externos e bloqueio contra conflito externo.
- Streaming real para adapter local OpenAI-compatible/mock e progresso de passos.
- Monitor de PR/CI no modo interativo.
- TUI vant noir leve (`/tui`) com menu compacto para chat, arquivos, abrir/editar linha, diff, shell, GitHub, rotas, memória e fila.
- IDE de terminal: `/abrir arquivo:linha`, `/editar-linha`, `/arvore`, `/find`, `/simbolos`, `/git`, `/validar`, `/revisar` e `/auditar-deps`.
- Fila persistente: `/fila add/list/run/run-all/pause/resume/cancel` e daemon `ultravil --watch` com notificação Termux quando disponível.
- Skills globais/projeto em Markdown, skills padrão iniciais, macros persistentes e snippets.
- Integrações Termux opcionais: clipboard, notificação, share, TTS, toast, bateria e memória.
- Modo privado persistente (`/privado on`) usando classe `offline`, bloqueando GitHub e rotas externas explícitas.
- Backup GitHub local (`/github backup dono/nome`) com espelho git sem token na URL e metadata essencial redigida de repo/issues/PRs/workflows; `/github backup-tudo` faz lote isolado por repositório.
- Conexão GitHub guiada (`/github conectar`) e importação segura de `gh auth token` para o cofre por `/github token-importar`, sem exibir ou persistir o token em texto claro.
- Criação de repositório privado (`/github repo-create`) e visibilidade segura (`/github repo-visibility`), ambos idempotentes, com precheck, confirmação forte e verificação; tornar público exige backup prévio e scanner de segredos em todo o histórico alcançado.
- Renomeação e arquivamento/desarquivamento seguros (`/github repo-rename`, `/github repo-archive`) com permissão admin, dry-run, confirmação forte, idempotência e verificação final.
- Exclusão protegida de branch/tag (`/github branch-delete`, `/github tag-delete`) com backup espelho/metadata obrigatório, bloqueio de branch padrão/protegida, confirmação forte e verificação 404.
- Exclusão protegida de repositório (`/github repo-delete` e ferramenta `github_repo_delete`): dry-run padrão, credencial separada no cofre, backup validado antes da confirmação digitada e HTTP 404 pós-DELETE. Execução coberta somente por testes simulados.
- Essas operações administrativas também estão expostas ao agente como ferramentas `github_repo_create`, `github_repo_visibility`, `github_repo_rename`, `github_repo_archive`, `github_branch_delete` e `github_tag_delete`.
- Branch automática `ultravil/<tarefa>` antes da primeira escrita do agente em repositório git limpo, com opt-out por `ULTRAVIL_BRANCH_AUTO=0` e proteção contra working tree suja.
- Revisão de mudanças por trecho: `/hunks`, `/rejeitar-hunks` e `/revisar-mudancas` revertem hunks escolhidos com checkpoint prévio.
- Fuzzy finder simples (`/fuzzy`) sobre arquivos e símbolos do índice local, sem depender de LSP.
- Scaffolds mínimos (`/scaffold`) para `node-cli`, `bot-hanork` e `vant-noir`, sem sobrescrever pasta não vazia.
- Voz local no Termux (`/voz`, `/termux ouvir`) encaminhando texto reconhecido ao agente.
- SSH básico seguro (`/ssh ler|exec|escrever`) usando OpenSSH em `BatchMode`, sem senha interativa e com confirmação digitando o host.
- Execução controlada de scripts npm (`/rodar`) com saída filtrada, REPL JavaScript confirmado (`/repl`) e formatação delegada ao script `format` do projeto (`/formatar`).
- Consciência básica de bateria no Termux, registrando bateria crítica na auditoria.
- FTS5 opcional para memória e índice quando `node:sqlite` oferece o módulo, com fallback LIKE/ranking no SQLite WASM.
- Compactação de memória em dry-run por padrão (`/compactar memoria`), arquivando duplicatas/low antigas em `memory_archive` e restaurando por `/memoria restaurar`.
- Ferramenta `web_fetch` para leitura controlada de página HTTPS pública, com proteção SSRF, saída curta e marcação `DADOS_NAO_CONFIAVEIS`.
- Ferramentas `code_outline` e `memory_update` completam o contrato do agente para outline de código e atualização reversível/auditada de memória.
- Integração opcional `limpar` com o Clean Select instalado separadamente: apenas relatório local sob pedido explícito, sem repassar opções de remoção ou credenciais.
- Launcher executável no Linux e resolvendo o link simbólico criado pelo instalador Termux. O SQLite/WASM exporta alterações apenas após o commit de uma transação.

## Parcial

- TUI é funcional, mas não é um editor completo com split real, mouse/gestos ou realce de sintaxe; o estilo e os painéis principais estão representados por comandos compactos.
- Revisão multiarquivo por hunks existe, mas ainda é simples: aceitar significa manter e rejeitar reverte o hunk; não há UI visual lado a lado.
- Fuzzy finder é busca simples por nome/símbolo; não há interface fuzzy interativa nem LSP completo.
- Fila processa um item por vez no processo `--watch`; não há worker distribuído nem prioridade.
- Notificações dependem de Termux:API instalado; fora do Android viram no-op/erro controlado.
- Memória automática por IA pode consumir rota externa; desligue com `ULTRAVIL_MEMORIA_AUTO=0` se quiser zero custo.
- Streaming real depende de provedor com SSE/OpenAI-compatible; Raikken/Zero Two/Yuta auditados não documentam SSE.
- GitHub backup cobre espelho git, issues/PRs paginados, comentários essenciais, reviews dos primeiros 30 PRs exportados, releases e workflows/runs; secrets, webhooks e artefatos ainda não são exportados.
- A variante obrigatória para exclusão cria um espelho novo, valida sua integridade, percorre todas as páginas dos metadados cobertos e bloqueia diante de erros ou recursos detectados fora da cobertura. Não é uma restauração integral da plataforma GitHub (p. ex., integrações de terceiros e metadados não expostos pela API).
- Contexto usa FTS5 quando disponível e fallback simples no SQLite WASM; não há embeddings nem resumo semântico por IA obrigatório.
- Custo por rota é unidade relativa, não dinheiro real.
- SSH é básico e depende de chave/agente já configurado; não há editor remoto completo, tmux persistente nem transferência avançada.
- Voz depende de Termux:API e do reconhecedor Android; não há wake-word nem ditado contínuo.
- Remoção de arquivos pelo Clean Select é feita diretamente no aplicativo externo, não pelo Ultravil. Execução remota avançada segue pendente.

## Pendente ou deliberadamente bloqueado

- Force-push e reescrita de histórico continuam proibidos.
- Ainda falta validar ao vivo o dispatch de workflow, a proteção clássica, a listagem/criação de rulesets e Pages num repositório que habilite esses recursos. A exclusão real de repositório não foi executada; somente o dry-run rodou contra GitHub real.
- `raikken-simi` continua sem rota ativa até existir `RAIKKEN_SIMI_ID` válido.
- Modelo local offline precisa ser instalado/configurado pelo usuário. Para aparelho com 8 GB RAM, comece com um quantizado pequeno de código em servidor OpenAI-compatible, por exemplo Qwen2.5-Coder 1.5B/3B Q4; só suba para 7B Q4 se o aparelho aguentar sem trocar memória.
- LSP completo, editor visual completo e gestos Termux ficam para versões futuras.

## Testes

A suíte local cobre núcleo, segurança, cofre, memória, checkpoints, retomada, router, contexto, Raikken, GitHub simulado, índice, watcher, streaming, ferramentas novas, fila, skills, modo privado, scanner de segredos, TUI, branch automática, hunks, backup GitHub ampliado, fuzzy, scaffold, SSH, voz/bateria controlada, execução de projeto, REPL, formatação, FTS5 e compactação restaurável de memória. A suíte também cobre criação privada idempotente de repositório, dry-run/verificação, bloqueio sem permissão admin, scanner de histórico que detecta segredo mesmo depois de removido do HEAD antes de tornar público, e rename/archive idempotentes verificados nos dois sentidos.

Em Linux, a matriz usa Node 22.23.5 (`node:sqlite`) e Node 20.20.2 (`sql.js-wasm`), com 132 testes por versão e 126 aprovados/6 pulados nesta rodada Windows. O modo de estado cifrado usa WASM nas duas versões. Na fase anterior de instalação também foram verificados `bash install.sh`, `--help`, one-shot local e sem chave de IA, `/doutor`, saída interativa por `/sair` e Ctrl+D e digitação de credencial no cofre sem eco nem histórico. Não houve verificação em aparelho Android nesta rodada.

O [E2E real reportado no Git Bash do Windows](GITHUB-MAPA.md#e2e-no-repositório-privado-de-teste) retornou `PASS=31 FAIL=0 SKIP=5`. A criação/exclusão de gist e a definição/listagem/exclusão de secret passaram. Os SKIP foram a consulta de Pages não configurado (HTTP 404), dispatch sem workflow e proteção clássica/listagem/criação de rulesets (HTTP 403 por limitação do plano). A limpeza passou: restaram apenas `main` e `ultravil-teste`, sem releases, gist ou secret temporário. A exclusão do repositório foi só dry-run. Esse E2E usa um repositório privado separado e não é requisito para executar a suíte local.

## Checklist da especificação (§1–22)

Revisão de 2026-11-29. **Pronto** indica que o objetivo central da seção está disponível; **parcial** indica recursos que funcionam com lacunas explicitadas; **pendente** indica ausência do recurso central. Resultado: **4 prontos, 18 parciais, 0 pendentes como seção inteira**.

| § | Estado | Evidência e limites |
|---:|---|---|
| 1 — Missão | pronto | CLI interativo/one-shot com agente, diagnóstico, persistência local e operações GitHub controladas; os limites de plataforma e automação estão abaixo. |
| 2 — Stack | pronto | TypeScript, Node >=20 e SQLite nativo/WASM sem build nativo; instalador Termux/Linux. A matriz Linux não mede consumo em Android. |
| 3 — Auditoria | parcial | `ROTAS-IA.md` separa código de origem, sondas e catálogo incompleto; `REFERENCIAS.md` registra as 15 bases e Deep Hat, com licenças; `GITHUB-MAPA.md` lista os repos acessíveis, mas identidade, organizações e regras detalhadas não foram verificadas com a credencial atual. |
| 4 — Roteamento | pronto | `routes/{adapters,router,toolspec}.ts`: adapters, classes/pesos, normalização, JSON fallback validado, limites por rota, failover, cooldown, métricas e comandos. 17 endpoints de texto Zero Two/Yuta responderam em sonda anterior; Raikken confirmou chat geral e Simi opt-in na nova rodada. Rótulos não garantem versões nem janela de contexto. |
| 5 — Memória | parcial | `core/store.ts` separa workspaces e fatos globais, recupera edições locais compatíveis por SHA-256 e reapresenta recibos de mutações API GitHub na retomada. Efeito remoto incerto exige revisão humana. Não há resumo rolante persistido nem recuperação garantida de efeitos externos arbitrários. |
| 6 — Persona | pronto | `routes/context.ts` monta a mesma persona de engenharia em PT-BR e regras de modo para chat/agente, independentemente da rota. |
| 7 — ReAct | parcial | `agent.ts` executa ferramentas registradas, respeita limites de passos, injeta observações como dados e retoma passos concluídos. Operações sensíveis/destrutivas ainda exigem confirmação; o catálogo de ferramentas não cobre toda a superfície IDE/GitHub pedida. |
| 8 — GitHub | parcial | O E2E Windows confirmou push, PR com review/merge, release, issue, backup, criação/exclusão de gist e definição/listagem/exclusão de secret. Pages não configurado foi tratado como SKIP; Pages habilitado, dispatch e proteção/rulesets ainda não foram validados ao vivo. Faltam edição de releases/rulesets, projetos, transferência, ETag/backoff geral e backup remoto cifrado dos espelhos. Force-push proibido. |
| 9 — Tempo real | parcial | Watcher com polling de fallback, índice incremental, progresso em TTY e monitor de PR/CI no interativo. SSE só no adapter local compatível (e no mock); monitor não verificado com CI real nesta revisão. |
| 10 — Segurança | parcial | Ferramentas dedicadas validam caminhos e modos; observações são marcadas como dados e ações auditadas. Whitelist de shell não é sandbox de processo; não há revisão visual obrigatória de todo diff antes de aplicar. |
| 11 — Privacidade | parcial | Estado opcional com SQLite, novos checkpoints, novos relatórios e novos metadados de espelhos cifrados por AES-256-GCM/scrypt. Migração do banco com cópia cifrada do original. Espelhos Git, relatórios e checkpoints antigos, nomes e tamanhos não ficam integralmente protegidos. Modo privado não equivale a isolamento de rede. |
| 12 — Checkpoints | parcial | Checkpoints, diff/undo e branch automática para escrita do agente em repo Git limpo; revisão reversível por hunks. Não há transação única cobrindo toda alteração local/remota ou rollback integral do estado da tarefa. |
| 13 — Validação | parcial | Lint/teste e autocorreção pós-edição de conteúdo são padrão em workspace explicitamente confiável, com timeout e opt-out. Push/PR têm gate obrigatório de lint/teste e scanner heurístico de histórico. Não cobre todos os tipos de alteração, builds nem isolamento de scripts. |
| 14 — Contexto | parcial | Pacote por blocos, índice de símbolos, dados não confiáveis e truncamento por rota. Falta compactação semântica persistida e busca vetorial/LSP para grandes projetos. |
| 15 — Fila | parcial | Fila SQLite com pause/resume/cancel e worker sequencial em `--watch`; notificações opcionais via Termux:API. Não é daemon do Android e não foi testada sob encerramento pelo sistema móvel. |
| 16 — TUI | parcial | Prompt interativo mostra workspace, modo e estado privado; diff destaca adições/remoções. Árvore, hunks, fuzzy, snippets/scaffold, REPL e SSH básico. Sem editor visual, gestos, split, LSP, SSH avançado ou verificação em aparelho. |
| 17 — Skills | parcial | `core/skills.ts` instala e lê skills locais/globais e seleciona por assunto. Não há runtime de plugins/scripts de terceiros com permissões próprias. |
| 18 — Celular | parcial | `core/termux.ts` integra clipboard, share, voz, avisos e bateria via Termux:API. Não há ajuste completo de carga por RAM/bateria nem validação em aparelho nesta rodada. |
| 19 — Offline | parcial | `local-openai` é contingência quando configurado e a única rota elegível sob `/privado`; memória e índice não dependem dela. Inferência real em Android requer servidor/modelo instalado pelo usuário e não foi testada nesta rodada. |
| 20 — UX | parcial | Comandos da lista, incluindo `/pr`, `/issue`, `/actions` e `/backup`, estão disponíveis; os quatro atalhos delegam a `/github`. Saída em tela de ~40 colunas não foi validada ponta a ponta em aparelho. |
| 21 — Testes | parcial | Suíte cobre SIGKILL antes/depois de rename, retomada por hash, push em remoto descartável, journal e mutações GitHub com mocks, política de confiança e migração/criptografia. O E2E GitHub real no Windows teve 31 PASS, 0 FAIL e 5 SKIP; falta validação real dos recursos pulados em repositório que os habilite e em aparelho Termux. Não há fluxo de force-push. |
| 22 — Execução | parcial | Documentos auditados contra o código; gravações de teste isoladas no repositório dedicado. As lacunas acima impedem declarar 100% da especificação concluída. |

### Pesquisa pública

`/web` consulta com fallback; `/pesquisar` e `web --tudo` agregam fontes relevantes por assunto, escrevem `.ultravil/pesquisas/<id>.md` e indexam no SQLite com TTL de 30 minutos. A pesquisa profunda tenta ler até quatro páginas públicas via HTTPS com limite de tempo e tamanho e oferece síntese determinística se a IA falhar. O agente pode executar a pesquisa automaticamente e recebe o relatório como `DADOS_NAO_CONFIAVEIS`; `/privado` impede novas consultas. Confira fontes, sondas e indisponibilidade Raikken em [ROTAS-IA.md](ROTAS-IA.md).

## Estrutura principal

```text
src/cli.ts              CLI, comandos, TUI/fila/Termux/GitHub
src/agent.ts            loop ReAct, ferramentas e retomada
src/core/               db, store, policy, tools, vault, checkpoints, indexer, watcher, project, queue, skills, termux
src/routes/             adapters, router, contexto e schemas de ferramentas
src/github/             client, mutations, monitor e backup
src/raikken/            cliente Raikken
src/tui.ts              moldura/menu vant noir
tests/                  suíte node:test
docs/                   auditorias e este relatório
install.sh              instalação Termux/Linux
```
