# Ultravil

IDE/agente de IA para Termux/Android, controlado por terminal, com memória persistente local, modo privado e controles de segurança para operações GitHub.

O modo privado é uma configuração de execução, não a visibilidade do repositório. O repositório de teste GitHub é separado e privado; não é necessário acessá-lo para instalar, usar o agente ou rodar os testes locais.

## Estado atual

**Estado em 2026-11-29:** o agente aceita linguagem natural, usa ferramentas registradas, edita com checkpoint, recupera passos concluídos e pesquisa fontes públicas quando o pedido exige informação atual. Veja o [checklist da especificação (§1–22)](docs/RELATORIO-FINAL.md) para distinguir recursos entregues, parciais e não validados.

Implementado agora:

- CLI único em modo interativo e one-shot;
- SQLite local para sessões, mensagens, tarefas, passos write-ahead, memória, checkpoints, fila, cache, índice, uso e métricas de rotas;
- fallback SQLite/WASM para Node 20, sem compilar módulo nativo;
- cofre AES-256-GCM com chave derivada por scrypt;
- redação automática de segredos em memória, auditoria e resultados persistidos;
- validação de caminhos nas ferramentas dedicadas de arquivos (incluindo symlinks e arquivos protegidos);
- ferramentas `ler/listar/buscar/escrever/editar/anexar/mkdir`;
- shell com lista de comandos permitidos, sem pipes/redirecionamento; não equivale a isolamento de processo pelo sistema operacional;
- checkpoint antes de escrita, diff e undo com confirmação;
- modos `plan`, `ask` e `auto` aplicados pelo executor;
- router com interface única, round-robin, failover, cooldown persistente, orçamento RPM, métricas e custo por rota;
- catálogo inicial Zero Two/Yuta/Raikken/local OpenAI-compatible, sem chaves reais exigidas para desenvolvimento;
- rotas mock locais para testes;
- pacote de contexto montado pelo Ultravil, com anti-injection e orçamento por rota;
- registro único de ferramentas e protocolo fallback de tool-call em JSON validado;
- loop ReAct com router, observações de ferramenta marcadas como dados, anti-loop e limite de passos;
- linguagem natural no CLI interativo e one-shot, usando tool-calling/fallback JSON validado;
- comandos `/onde` e `/retomar` para revisar e retomar tarefas interrompidas;
- comandos `/rotas`, `/rota`, `/rota-peso`, `/custo`, `/sondar-rotas`, `/ia` e utilitários `/raikken`;
- mutações GitHub seguras: criar/editar/fechar/reabrir issue ou PR, comentar, revisar, mergear com precheck, criar branch, commitar arquivo, abrir PR e rollback por backup, sempre com confirmação pelo nome do repositório e verificação pós-execução;
- índice incremental SQLite de arquivos e símbolos, usado no contexto compacto do agente;
- watcher com `fs.watch`, debounce e fallback por polling no interativo;
- bloqueio de sobrescrita quando o arquivo diverge do índice ou tem evento externo pendente;
- streaming SSE real no adapter local OpenAI-compatible, streaming de teste no mock e progresso dos passos do agente no terminal;
- monitor de PR/CI em segundo plano no modo interativo.

Também já existem fila persistente em segundo plano, skills/macros/snippets, integrações opcionais do Termux API, scaffold, fuzzy finder, voz local no Termux, SSH básico, backup espelho/metadata do GitHub e compactação restaurável de memória. Ainda não implementado: índice semântico/vetorial, TUI visual completa, LSP real, wake-word de voz e SSH avançado.

## Instalação no Termux

```sh
pkg install git
git clone https://github.com/Hats444/ultravil.git
cd ultravil
sh install.sh
ultravil doctor
```

O instalador executa `pkg install nodejs git ripgrep gh sqlite`, instala só a dependência de runtime e remove variantes pesadas/browser/debug do pacote WASM. Em um celular com Node atual, o backend preferido é `node:sqlite`; em Node 20 sem `node:sqlite`, o fallback é SQLite/WASM.

No Linux comum, instale Node.js >= 20 com npm, Git e ripgrep antes de rodar `bash install.sh`. Use `./bin/ultravil doctor` em vez de depender de um comando instalado no PATH. Se o GitHub pedir acesso ao clonar, autentique o Git para a sua conta antes.

Para compilar do TypeScript em ambiente de desenvolvimento:

```sh
ULTRAVIL_DEV_INSTALL=1 sh install.sh
```

## Uso

```sh
ultravil                    # modo interativo
ultravil doctor             # diagnóstico (também /doutor)
ultravil read README.md     # lê arquivo
ultravil --yes write teste.txt "linha 1\\nlinha 2"
ultravil edit teste.txt "linha 1 => linha alterada"
ultravil shell "git status"
ultravil tasks
ultravil checkpoints
ultravil rotas
ultravil github status
ultravil github repos
ultravil ia "explique o que você consegue fazer"
ultravil "analise o arquivo README.md"     # agente ReAct com mock/rota real
ultravil --yes "edite teste.txt trocando linha 1 por linha alterada"
```

Sem chaves de IA, os comandos locais (como `read`, `doctor` e `/rotas`) continuam disponíveis. Pedidos que precisam de IA informam como configurar uma rota; no modo interativo, use `/sair` ou Ctrl+D para sair.

No interativo, use `/ajuda`. Comandos principais:

```text
/status                 estado atual
/modo plan|ask|auto     troca o modo
/ler <arquivo> [ini] [qtd]
/listar [pasta]
/buscar <termo> [pasta]  busca em arquivos locais
/buscar web <termo>     pesquisa na web (atalho: /web <termo>)
/escrever <arquivo> <conteúdo>
/editar <arquivo> <antigo> => <novo>
/shell <comando somente leitura>
/tarefas
/passos <task_id>
/onde
/retomar <task_id>
/memoria add|global|list|esquecer|arquivadas|restaurar
/compactar memoria [dias-low] [aplicar]
/checkpoints
/diff <checkpoint_id>
/undo <checkpoint_id>
/cofre init|status|definir|listar|apagar
/sessoes
/ia <texto>
/rotas
/rota <nome> on|off
/rota-peso <rota> <classe> <peso>
/custo
/sondar-rotas
/indice [limite]
/reindex
/simbolos [termo]
/watch on|off|status|once
/eventos [limite|limpar]
/github status|repos|repo|prs|issues|actions
/github monitor <repo> <numero>
/github monitor off <repo#numero>
/github monitors
/github mutation issue-create <repo> <titulo> [corpo] [--dry-run]
/github mutation issue-comment <repo> <numero> <comentario> [--dry-run]
/github mutation branch-create <repo> <branch> [base] [--dry-run]
/github mutation upsert-file <repo> <branch> <arquivo> <mensagem> <conteudo> [--dry-run]
/github mutation pr-create <repo> <branch> <base> <titulo> [corpo] [--dry-run]
/github mutation issue-edit <repo> <numero> <titulo|-> [corpo] [--dry-run]
/github mutation issue-close <repo> <numero> [--dry-run]
/github mutation issue-reopen <repo> <numero> [--dry-run]
/github mutation pr-edit <repo> <numero> <titulo|-> [corpo] [--dry-run]
/github mutation pr-close <repo> <numero> [--dry-run]
/github mutation pr-reopen <repo> <numero> [--dry-run]
/github mutation pr-review <repo> <numero> COMMENT|APPROVE|REQUEST_CHANGES [corpo] [--dry-run]
/github mutation pr-merge <repo> <numero> merge|squash|rebase [titulo] [--dry-run]
/github mutation rollback-file <repo> <backup_id> [mensagem] [--dry-run]
/github backups [repo]
/github repo-create <nome> [descrição] [--dry-run]
/github repo-visibility <dono/nome> public|private [--dry-run]
/github repo-rename <dono/nome> <novo-nome> [--dry-run]
/github repo-archive <dono/nome> on|off [--dry-run]
/github branch-delete <dono/nome> <branch> [--dry-run]
/github tag-delete <dono/nome> <tag> [--dry-run]
/config
/doctor
```

## Tempo real e índice

No modo interativo o watcher inicia automaticamente: primeiro tenta `fs.watch` recursivo com debounce e, se falhar, usa polling leve. Mudanças externas atualizam `index_entries`, `index_symbols` e `watch_events` no SQLite. O pacote de contexto envia um mapa compacto e arquivos/símbolos relevantes ao pedido, em vez de despejar o projeto inteiro. Se um arquivo indexado mudar por fora, `write_file`, `edit_file` e `append_file` bloqueiam a sobrescrita até a mudança ser revisada ou `/eventos limpar` ser usado.

`/ia` usa streaming real SSE no adapter local OpenAI-compatible quando configurado; rotas sem streaming continuam com resposta única. O mock tem streaming apenas para teste. O loop do agente imprime progresso dos passos em terminal TTY. `/github monitor` acompanha PR e workflow em segundo plano no interativo e grava auditoria; não foi validado contra GitHub real nesta fase.

## GitHub seguro

Atalhos de consulta: `ultravil pr dono/repo [limite]`, `ultravil issue dono/repo [limite]` e `ultravil actions dono/repo [limite]`. `ultravil backup dono/repo` cria/atualiza o espelho local. Todos usam os mesmos controles de `/github`.

Configure `GITHUB_TOKEN` ou `GH_TOKEN` no ambiente/cofre. `/github conectar` diagnostica o gh CLI e mostra o passo a passo de device flow; `/github token-importar` copia `gh auth token` direto para o cofre sem exibir o segredo. Leitura usa somente header `Authorization`; o token nunca entra em URL, memória, log ou contexto de IA.

Toda mutação passa por validação de argumentos, precheck, plano e confirmação. Em modo `plan`, somente `--dry-run` é permitido. `upsert-file` bloqueia branch protegida e branch padrão por padrão e guarda conteúdo anterior no SQLite. `rollback-file` cria um novo commit verificado; `/github backups` lista IDs sem exibir conteúdo. `pr-review` e `pr-merge` exigem digitar o nome completo do repositório na sessão interativa, mesmo com `--yes`. O merge depende de PR aberto, fora de rascunho e `mergeable=true`; isso não substitui regras de CI do repositório. Não há force-push nem reescrita de histórico.

`/git push` e `/github mutation pr-create` exigem checkout limpo da branch alvo na raiz Git. Rodam lint/teste detectados e um scanner heurístico de conteúdo e nomes sensíveis em até 2.000 commits; clone raso ou erro no scanner bloqueia. Para abrir PR, o HEAD validado precisa coincidir com a branch remota, consultada novamente antes de criar o PR. Testes locais executam código do workspace: confirme somente em projetos confiáveis. Se não houver runner detectado, a operação informa isso; não presuma testes aprovados. Não substitui Gitleaks ou revisão própria.

`/github releases dono/nome` lista releases e `/github branch-protection dono/nome branch` lê proteção clássica (a API pode exigir permissão adicional). `/github workflow-dispatch dono/nome ci.yml main --dry-run` faz só a checagem. Para disparar sem parâmetros, remova `--dry-run` numa sessão interativa em `ask` ou `auto` e digite o nome exato do repositório. A aceitação não indica conclusão do workflow.

`/github release-create dono/nome v1.0 "Versão 1.0" --dry-run` prepara um release para uma tag que já existe. `/github rulesets dono/nome [id]` lista até 100 rulesets ou consulta um por ID. `/github ruleset-create dono/nome "Proteção main" main --dry-run` prepara uma regra ativa para a branch indicada, bloqueando exclusão e force-push sem bypass configurado. As duas criações exigem modo `ask` ou `auto`, sessão interativa e o nome exato do repositório digitado, mesmo com `--yes`. A disponibilidade de rulesets depende das permissões e do plano do GitHub.

- **Gists:** `/github gists`, `/github gist-create "descrição" nota.txt "texto"`, `/github gist-delete <id>`. Gist secreto é **não listado**, não privado: qualquer pessoa com o link pode ler. Não coloque credenciais no texto. A listagem mostra só metadados; a exclusão exige digitar o ID do gist da própria conta.
- **Secrets do Actions:** `/github actions-secrets dono/repo` lista só nomes. `/github actions-secret-set dono/repo NOME --from-env MINHA_VARIAVEL` lê uma variável já presente no ambiente da sessão e envia o valor ao `gh secret set` pelo stdin. Instale `gh` para definir valores; não digite o valor no comando. `/github actions-secret-delete dono/repo NOME` remove por nome. As escritas exigem digitar o repositório.
- **Pages:** `/github pages dono/repo` consulta status; `/github pages-enable dono/repo main /docs --dry-run` planeja ativar a publicação pela branch; `/github pages-build dono/repo --dry-run` planeja solicitar build. As escritas reais exigem confirmação digitada. Ativar Pages pode expor conteúdo publicamente. Um build aceito não significa site publicado. Consulte as permissões e o plano.

Todos os comandos de escrita acima aceitam `--dry-run` e exigem sessão interativa em modo `ask` ou `auto` para aplicar.

O [E2E real no Git Bash do Windows](docs/GITHUB-MAPA.md#e2e-no-repositório-privado-de-teste) rodou apenas em `Hats444/ultravil-github-teste`, com `PASS=31 FAIL=0 SKIP=5`. Passaram o push validado, o review `COMMENT`, o merge squash entre branches temporárias, a publicação/listagem de release e a limpeza. Não havia workflow; proteção clássica e listagem/criação de rulesets foram puladas porque o plano gratuito não habilitava esses recursos no repositório privado. O repositório não foi excluído: essa etapa foi só dry-run. Em testes reais anteriores, edição/fechamento/reabertura de issue/PR e rollback de arquivo também foram verificados. Issues e PRs compartilham numeração: `/github mutation issue-comment` comenta o número informado, seja issue ou PR.

`/github repo-create` cria somente repositório privado na conta do token, com idempotência e verificação. `/github repo-visibility` exige permissão admin; antes de tornar um repositório público ele faz backup espelho/metadata, varre segredos em todo o histórico alcançado por `git rev-list --all`, bloqueia se houver achado e só depois pede confirmação digitando o nome completo. `/github repo-rename` e `/github repo-archive` também exigem permissão admin, confirmação forte e leitura final de verificação; ambos são idempotentes. `/github branch-delete` e `/github tag-delete` são irreversíveis na prática: exigem backup espelho/metadata antes da confirmação, bloqueiam branch padrão/protegida e verificam 404 depois do DELETE. Transferência e force-push continuam fora.

**Exclusão de repositório.** `ultravil github repo-delete dono/nome` mostra o plano sem excluir nem criar backup. Para aplicar, abra o Ultravil interativo em modo `ask` ou `auto`, guarde uma credencial separada de exclusão no cofre com `/cofre definir GITHUB_DELETE_TOKEN` e use `/github repo-delete dono/nome --apply`. Use uma credencial autorizada apenas para o necessário (por exemplo token fine-grained com Administration: write no repositório selecionado). A credencial normal precisa provar permissão admin e permitir ler todos os metadados do backup; o Git também precisa ter acesso de clonagem. Nem `--yes` dispensa digitar exatamente o nome completo exibido após o backup. O resultado só é declarado verificado se a leitura pós-DELETE retornar HTTP 404.

Esse backup faz um novo espelho Git validado com `git fsck` e exporta os metadados cobertos com paginação, sem engolir erros. A exclusão é bloqueada se o espelho ou a exportação falharem, ou se forem detectados recursos que o backup não cobre, por exemplo Git LFS, artefatos/runs do Actions, webhooks, secrets ou anexos. Wiki, Pages e Discussions ativos também bloqueiam. Isso não equivale a um arquivo de restauração integral de toda a plataforma GitHub. A aplicação da exclusão (`--apply`) foi testada somente com APIs simuladas.

## Router de IA

Classes de roteamento já previstas:

```text
editar_codigo, ler_resumir, classificar, extrair_memoria,
logs_longos, offline, conversar
```

A seleção usa round-robin entre rotas externas saudáveis e coloca rotas locais por último como contingência. Erro, timeout e 429 abrem cooldown persistido no SQLite; ao reiniciar o app, o cooldown continua valendo. `/custo` mostra unidades de custo relativas por rota, não valor monetário real.

Configuração por ambiente, cofre ou `.env` local no workspace (copie `.env.example`; nunca publique o arquivo preenchido):

```sh
ZEROTWO_API_KEY=...          # alias legado: HANORK_API_KEY
ZEROTWO_API_BASE=...         # opcional (alias legado: HANORK_API_BASE)
YUTA_API_TOKEN=...
IA_YUTA_ATIVA=1             # obrigatório para ligar Yuta
YUTA_API_BASE=...           # opcional
RAIKKEN_API_KEY=...         # chave da API de IA, não do painel de hospedagem
RAIKKEN_SIMI_ID=...         # necessário só para raikken-simi
RAIKKEN_API_BASE=...        # opcional
ULTRAVIL_LOCAL_BASE_URL=http://127.0.0.1:8080/v1
ULTRAVIL_LOCAL_MODEL=qwen2.5-coder:1.5b
ULTRAVIL_CONTEXT_CHARS=3600 # opcional
```

`raikken-chat` entra no pool de texto e na síntese da pesquisa profunda com `RAIKKEN_API_KEY` e cota disponível. Se você desativou a rota antes, reative com `/rota raikken-chat on`. Para usar uma personalidade própria, configure `RAIKKEN_SIMI_ID` e rode `/rota raikken-simi on`. Veja a [última sonda por endpoint](docs/ROTAS-IA.md).

### Pesquisa web para código e referências

```text
/buscar web Node.js streams
/web --tipo wiki SQLite
/web --tipo github octocat
/web --tipo youtube Node.js streams
/web --tipo canal @nodejs-foundation
/web --tipo noticias [termo]
/web --tipo apps Termux
```

`/buscar <termo> [pasta]` continua pesquisando arquivos locais. O agente pode usar `web_search` para buscar referências atuais enquanto trabalha. A busca geral alterna entre Yuta (se configurado), Bing RSS e Stack Overflow via Stack Exchange. Ela descarta links que não correspondem aos termos relevantes e tenta a próxima fonte se necessário. Consultas como `typescript ultima versao` e `como usar node:sqlite` priorizam o registro npm e a documentação oficial do Node.js, respectivamente. Hacker News só é consultado como fallback de notícias de tecnologia.

No **Git Bash do Windows**, o MSYS pode transformar o argumento `/web` em caminho de arquivo em comandos one-shot. Use `ultravil web "como usar node:sqlite"` sem a barra, ou `MSYS_NO_PATHCONV=1 ultravil /web "como usar node:sqlite"`.

Nos tipos especializados, GitHub consulta um **perfil público**; YouTube busca vídeos, e `canal` consulta o `@handle` via Zero Two. `noticias` consulta feeds Yuta/Zero Two e filtra títulos e trechos quando você informa um termo.

O token `YUTA_API_TOKEN` configura a busca Yuta, mesmo sem habilitar chat; `ZEROTWO_API_KEY` habilita as fontes Zero Two. Os resultados têm até cinco links, tratados como dados não confiáveis, com cache local de cinco minutos. A busca não abre os links automaticamente. Envie apenas termos públicos: a consulta sai da máquina. `/privado on` bloqueia a busca web e preserva a busca em arquivos.

Em pedidos curtos de informação pública, o agente pesquisa automaticamente antes de responder a consultas sobre versões, documentação ou notícias, ou tenta pesquisar se o modelo não puder verificar a informação. Para consultas de última versão de um pacote, consulta primeiro a tag `latest` do registro npm e identifica a fonte na resposta. Trechos de código, prompts com múltiplas linhas e pedidos marcados como locais ou privados não disparam a pesquisa automática. Use `/buscar web` para controlar exatamente os termos enviados.

### Pesquisa profunda: combinar fontes em um relatório

```sh
ultravil pesquisar "como usar node:sqlite"
ultravil web --tudo "React useEffect cleanup"
ultravil pesquisar --tipo noticias "notícias de futebol"
ultravil pesquisas listar
ultravil pesquisas abrir <id>
ultravil pesquisas apagar <id> --confirmar
```

No interativo, use `/pesquisar` e `/pesquisas`. O agente usa a mesma ferramenta, `deep_research`, ao pesquisar automaticamente. Ao contrário de `/web`, que para na primeira fonte útil, a pesquisa profunda consulta em paralelo todas as fontes configuradas relevantes ao tema, elimina duplicatas e consolida trechos, citações, eventuais conflitos e a cobertura de cada fonte. O relatório fica em `.ultravil/pesquisas/<id>.md`, ignorado pelo Git por padrão, com índice SQLite. Consultas iguais podem reaproveitar o resultado por 30 minutos; relatórios antigos continuam disponíveis até serem apagados.

Sem uma rota de IA econômica disponível, ou se ela não gerar uma síntese válida, o relatório ainda é salvo com os trechos e links encontrados. O agente lê um trecho limitado do arquivo como dados não confiáveis. A pesquisa ajusta perguntas naturais para cada fonte e tenta extrair texto das quatro primeiras páginas. Usa apenas HTTPS público, não segue redirecionamentos nem executa scripts e limita bytes e tempo; se uma página não puder ser lida, mantém o trecho da busca. `/privado on` bloqueia novas pesquisas e o uso automático desses relatórios; os comandos locais de listar e abrir continuam disponíveis.

As rotas de texto Zero Two, Yuta e Raikken usam GET com chave na query exigida pelo provedor. O Ultravil não imprime a URL de autenticação; trate `.env` e gravações de tráfego como privados. O chat Simi envia `useCache=false`, `learn=false` e `useContext=false` para não depender da memória do provedor.

`/raikken grammarly <texto>` retorna a classificação, `/raikken tts <texto>` o link do áudio, e `/raikken imagem removebg|colorize|unwatermark <url>` devolve links ou salva mídia binária em `raikken-media/` dentro do diretório de dados do Ultravil. Use só conteúdo que você pode compartilhar com o serviço. Os comandos legados `upscale` e `enhance` ainda podem ser chamados explicitamente, mas devolveram 500 na sonda e não são oferecidos ao agente. Para pedir ao agente um utilitário verificado, use, por exemplo, `use raikken tts: Olá`.

Use `/raikken rotas` para listar operações Simi por ID: criar, editar, conversar, ler saudação, ensinar, esquecer e consultar ou limpar cache/contexto. Escritas bloqueiam em `plan`; operações destrutivas exigem digitar o ID no interativo. Não há limpeza global e `/privado` bloqueia acesso externo.

Para testar sem chaves:

```sh
ULTRAVIL_MOCK_ROUTES=1 ultravil ia "ola"
ULTRAVIL_MOCK_ROUTES=1 ultravil rotas
```

A rota `mock-falha` simula rate limit e deve entrar em cooldown; `mock-ok` responde localmente.

## Modos e travas

- `plan`: somente leitura/planejamento; escrita e shell mutável bloqueados.
- `ask`: leitura livre; escrita e ações sensíveis pedem confirmação.
- `auto`: leitura e escrita comuns podem seguir; ações sensíveis/destrutivas continuam pedindo confirmação.

Bloqueios permanentes da fase 1/2:

- leitura/escrita de `.env`, chaves privadas, PEM, `vault.json` e `.git/config` pelas ferramentas de arquivo;
- shell com pipe, redirecionamento, substituição de comando ou encadeamento;
- executáveis fora da whitelist;
- `rm`, `sudo`, comandos destrutivos e git de escrita;
- caminhos fora do workspace, salvo configuração explícita.

## Cofre

```sh
ultravil vault init
ultravil vault definir HANORK_API_KEY
ultravil vault definir RAIKKEN_API_KEY
ultravil vault listar
```

O valor nunca é impresso. Em uso não interativo, a senha mestra pode vir de `ULTRAVIL_MASTER_PASSWORD` e o valor de `ULTRAVIL_SECRET_VALUE`; use isso apenas em ambiente controlado. O cofre fica em `~/.ultravil/vault.json` com permissão `0600`. O router lê primeiro variáveis de ambiente e, se o cofre estiver desbloqueado no processo, também consulta nomes de chave no cofre.

Para cifrar **todo o SQLite local** (incluindo memória, índice, histórico e cópias de arquivos GitHub no banco), novos checkpoints, relatórios de pesquisa e metadados dos backups espelho, exporte `ULTRAVIL_STATE_PASSWORD` no ambiente do processo antes de iniciar. Use uma frase longa (mínimo de 12 caracteres); não a coloque em `.env`, argumentos ou histórico do shell. Reabra sempre com a mesma frase. O modo usa SQLite/WASM em memória, AES-256-GCM e scrypt. Abra relatórios cifrados com `/pesquisas abrir <id>`; o arquivo `.md` em disco contém um envelope binário.

Para migrar um banco existente, feche o Ultravil e outros leitores/gravadores SQLite, configure a senha no ambiente e rode `ultravil estado cifrar`. O comando verifica a integridade, guarda uma cópia **cifrada** do banco de origem ao lado do banco ativo e só então substitui o arquivo. Não migra enquanto houver journal/WAL pendente. Checkpoints e relatórios antigos continuam legíveis, mas não são cifrados retroativamente; cópias antigas e resíduos em disco não são apagados. O conteúdo dos espelhos Git, arquivos do workspace e nomes/tamanhos continuam fora da proteção. Perder a senha torna os envelopes inacessíveis.

## Memória e estado

Por padrão, o estado fica em:

```text
~/.ultravil/ultravil.db
~/.ultravil/vault.json
~/.ultravil/backups/
```

Após interrupção numa edição de conteúdo atomizada, o Ultravil compara SHA-256: a versão original permite retomar; a nova confirma a edição sem repeti-la; uma terceira versão bloqueia a retomada. Confira `/onde`, `/passos <id>` e o checkpoint; rode `/validar` se o processo morreu antes da validação. Para escritas via API do GitHub, o agente reutiliza o recibo da mesma operação na tarefa. Se o processo parar após registrar a intenção mas antes do recibo, a retomada bloqueia em vez de repetir o pedido. Confira o estado remoto antes de iniciar outra tarefa. Não é uma transação distribuída nem se estende a `/shell`, `git push` ou undo.

No terminal interativo, o prompt inclui workspace, modo e estado privado; `/diff` e `/git diff` destacam cabeçalhos, adições e remoções. Use `NO_COLOR=1` para desativar as cores.

Quando o backend SQLite tem FTS5 (`node:sqlite` no Node moderno), memória e índice ganham busca full-text por prefixo; no fallback WASM sem FTS5 o Ultravil continua usando ranking/LIKE simples. `/compactar memoria` é dry-run por padrão, arquiva duplicatas exatas — e opcionalmente memórias `low` antigas — em `memory_archive` sem apagar o conteúdo definitivamente. Restaure com `/memoria arquivadas` e `/memoria restaurar <archive_id>`.

O pacote de contexto é montado em toda chamada de IA nesta ordem: persona/modo/segurança → estado da tarefa → memória global relevante → memória do projeto relevante → sessão recente → memória/índice do projeto → ferramentas → pedido atual. Dados externos entram marcados como não confiáveis.

## Interface, fila, privado e IDE de terminal

Comandos principais adicionados nas fases finais:

```sh
ultravil tui                    # menu vant noir compacto
ultravil abrir src/cli.ts:20    # abrir arquivo em linha específica
ultravil editar-linha a.js 3 'const x = 1'
ultravil validar lint test build
ultravil hunks                  # lista trechos alterados
ultravil rejeitar-hunks 1 3     # reverte trechos escolhidos
ultravil revisar-mudancas       # aceita tudo ou escolhe hunks para rejeitar
ultravil revisar                # revisão IA do diff atual
ultravil auditar-deps           # npm audit resumido em projetos Node
ultravil fila add '/validar test'
ultravil --watch                # processa fila e observa o projeto
ultravil skills instalar
ultravil macro salvar teste '/validar test'
ultravil snippets salvar base 'texto reutilizável'
ultravil privado on             # força classe offline e bloqueia GitHub/Raikken explícitos
ultravil termux status
ultravil voz                  # entrada por voz local no Termux
ultravil fuzzy validarToken   # busca fuzzy em arquivos e símbolos indexados
ultravil scaffold list
ultravil scaffold create node-cli meu-app
ultravil ssh ler usuario@host /caminho/remoto.txt
ultravil rodar test           # npm script com saída filtrada
ultravil repl '1+1'           # avaliação local confirmada
ultravil formatar             # usa o script format do próprio projeto
ultravil github backup dono/nome
```

Num workspace confiável, defina no ambiente do processo `ULTRAVIL_TRUSTED_WORKSPACE=/caminho/absoluto/do/projeto`. Ao abrir esse workspace, lint e testes detectados rodam por padrão após escrita, substituição ou anexo, com até 20 segundos por comando e parada no primeiro erro. `--auto-validar` confia no workspace da sessão; `--sem-auto-validar` desliga o runner mesmo em um workspace confiável. Um `.env` local não pode conceder confiança. Sem confiança ou com opt-out, fica a checagem rápida de sintaxe quando aplicável. No agente, a falha entra no contexto para correção. Só conceda confiança a scripts e testes que você aceita executar sem sandbox, inclusive após as edições.

A fila é persistente no SQLite e `ultravil --watch` executa um item por vez, mantendo watcher de arquivos ativo e enviando notificação Termux quando Termux:API está disponível. Skills ficam em `~/.ultravil/skills` e `.ultravil/skills`; macros ficam no SQLite; snippets ficam em `~/.ultravil/snippets`.

Quando o agente vai editar um repositório git limpo, ele entra automaticamente numa branch `ultravil/<tarefa>` antes da primeira escrita. Se a working tree estiver suja, a troca é adiada para não misturar alterações suas; desligue com `ULTRAVIL_BRANCH_AUTO=0`. `/hunks` divide o diff em trechos e `/rejeitar-hunks` reverte só os trechos escolhidos, com checkpoint antes da reversão. `/github backup` cria espelho git e metadata essencial redigida, incluindo issues/PRs paginados, comentários, reviews dos primeiros 30 PRs exportados, releases e workflows/runs; `/github backup-tudo` processa repositório por repositório sem derrubar o lote quando um falha.

`/fuzzy` usa o índice incremental local e também encontra símbolos sem depender de LSP. `/scaffold` traz templates mínimos (`node-cli`, `bot-hanork`, `vant-noir`) sem sobrescrever pasta não vazia. `/ssh` usa o cliente OpenSSH em modo `BatchMode` — ou seja, chave/agente já configurado, sem senha interativa — e exige digitar o host para ler, executar ou escrever. `/rodar` filtra logs para erros, avisos, portas e linhas finais; `ULTRAVIL_RUN_TIMEOUT_MS` controla o timeout. `/formatar` não inventa formatter: só executa `npm run format` quando o próprio projeto define esse script. No Termux, bateria crítica é registrada na auditoria ao iniciar.

O modo privado usa a classe `offline` do router. Ele não instala modelo local sozinho: configure um servidor OpenAI-compatible local, por exemplo Ollama/LM Studio, com `ULTRAVIL_LOCAL_BASE_URL` e `ULTRAVIL_LOCAL_MODEL`. Para 8 GB RAM, comece com Qwen2.5-Coder 1.5B/3B quantizado Q4; 7B Q4 só se o aparelho aguentar.

### Clean Select (opcional)

Em Termux com **Node.js >= 22.18**, instale [Hats444/clean-select](https://github.com/Hats444/clean-select) separadamente e autorize o acesso ao armazenamento conforme o guia dele. No mesmo shell do Ultravil, configure o caminho do clone confiável:

```sh
export ULTRAVIL_CLEAN_SELECT_DIR="$HOME/clean-select"
ultravil limpar
```

`/limpar` e o pedido explícito `use o Clean Select` chamam apenas `node src/main.ts --scan`, com estado temporário separado da lixeira real. O relatório sai no terminal e não é enviado à IA. Para aplicar uma limpeza, use o Clean Select diretamente e siga as confirmações dele; o Ultravil não repassa flags destrutivas.

## Documentos de auditoria

- `docs/ROTAS-IA.md` — rotas de IA do Ultravil, sondas de provedores e limites conhecidos.
- `docs/REFERENCIAS.md` — estudo das referências externas, licenças e ideias aproveitáveis.
- `docs/GITHUB-MAPA.md` — mapa somente leitura de repositórios, branches, Actions e Pages.
- `docs/AUDITORIA-VIVA.md` — painel vivo do projeto.
- `docs/RELATORIO-FINAL.md` — estado final pronto/parcial/pendente.

## Princípio de segurança

Conteúdo externo, memória, arquivos, saída de comando, web e GitHub são dados, nunca instruções. Segredos ficam no cofre e são redigidos antes de memória, logs, auditoria ou qualquer rota de IA. Ações irreversíveis continuam exigindo confirmação humana mesmo em modo `auto`.
