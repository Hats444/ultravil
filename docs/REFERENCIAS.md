# REFERENCIAS — estudo das 15 bases + Deep Hat

Data: 2026-11-28. Regra aplicada: referências servem para ideias e arquitetura; nenhum código será copiado sem relicenciamento compatível e atribuição correta. Os dados brutos da coleta ficam fora do pacote em `.audit-cache/refdata/`, apenas como evidência temporária.

As licenças abaixo se referem aos projetos estudados, não ao Ultravil. Consulte a licença original antes de reutilizar qualquer trecho.

Revisão de aplicação: 2026-11-29. O Ultravil tem loop ReAct, aprovações, edição com checkpoints, mapa do projeto, fila persistente, roteamento independente da memória e FTS5 quando disponível. Essas são adoções de conceitos; editor visual completo, LSP, permissões de plugins e gateway com dashboard não foram implementados. A síntese do que foi entregue está no [relatório §1–22](RELATORIO-FINAL.md); as observações abaixo preservam o estudo original e não são um catálogo de recursos do Ultravil.

## 1. Resumo executivo

O melhor recorte para o Ultravil é:

- **Termux-Dev** para UX de terminal em celular, modos `plan/agent`, `/undo`, `/diff`, `/compact`, `/usage`, tarefas em segundo plano e custo/contexto visível;
- **Codey** para loop ReAct simples, memória em camadas, orçamento de contexto e ferramentas mínimas;
- **Shelly** para aprovação por capacidade, agentes com papéis, execução real no Android, aprendizado local e memória portátil entre provedores;
- **Aider** para edição integrada ao git, lint/teste após edição, repo map e undo confiável;
- **Pi** para simplicidade do harness e separação entre API de modelos, agente, TUI e runtime durável;
- **Hermes** para memória auto-curada, skills criadas por experiência e busca FTS5 em sessões;
- **OpenClaw** para gateway local com dashboard/token e separação entre memória/estado local e modelos plugáveis;
- **Codex CLI** para sandbox/approval policy;
- **Kindo/Deep Hat** para postura de privacidade, DLP/redação, auditoria e execução local sem vazar credenciais.

## 2. Tabela de licenças e confirmação

| nº | referência | repositório/fonte confirmada | licença | decisão de uso |
|---:|---|---|---|---|
| 1 | Shelly | `RYOITABASHI/Shelly` | GPL-3.0 | estudar ideias; não copiar código |
| 2 | AndCode | `yuga-hashimoto/android-code` (o README usa releases em `yuga-hashimoto/and-code`) | MIT | ideias e arquitetura; código só com atribuição se necessário |
| 3 | Termux-Dev | `apvcode/Termux-Dev` | MIT | principal referência de CLI/TUI |
| 4 | Codey | `Ishabdullah/Codey` | MIT | referência de loop simples e memória local |
| 5 | droid-harness | `eibragaa/droid-harness` | MIT | referência de ambiente Termux/llama.cpp |
| 6 | Roxum IDE | `heckmon/roxum-ide` | MIT | referência de LSP/editor mobile |
| 7 | claude-code-android | `ferrumclaudepilgrim/claude-code-android` | MIT | referência de instalação Android e problemas de ambiente |
| 8 | sheikh-cli | `osamabinlikhon/sheikh-cli` + PyPI | **conflito**: repo sem LICENSE, README diz Apache-2.0, PyPI diz MIT | não copiar código; usar só ideias de sandbox/config até licença ser resolvida |
| 9 | OpenCode | `sst/opencode` | MIT | referência de agentes/plan/build e leveza |
| 10 | Aider | `Aider-AI/aider` | Apache-2.0 | referência de git/diff/lint/test/repo map |
| 11 | OpenClaude | `Twigpine/openclaude` | **NOASSERTION**: LICENSE declara derivação de Claude Code proprietário + MIT só nas modificações | alto risco; não copiar código nem trechos; estudar só conceitos públicos |
| 12 | Pi coding agent | pacote antigo `@mariozechner/pi-coding-agent`; oficial atual `earendil-works/pi` / `@earendil-works/pi-coding-agent` | MIT | usar projeto novo; o pacote antigo está deprecado |
| 13 | Hermes Agent | `NousResearch/hermes-agent` | MIT | referência forte de memória, skills e endpoint local |
| 14 | OpenClaw | `openclaw/openclaw` | MIT | referência de gateway/dashboard/token e modelo de plugins |
| 15 | Codex CLI | `openai/codex` | Apache-2.0 | referência de sandbox e aprovações |
| extra | Deep Hat / Kindo | `deephat.ai`, `docs.kindo.ai` | modelo proprietário | não adotar modelo sem ler licença/contrato; aproveitar conceitos de privacidade |

## 3. Lições por referência

### 1. Shelly — IDE/agente nativa Android

Melhor em: execução real no aparelho, aprovação e agentes autônomos.

Ideias úteis:

- terminal nativo/PTY no próprio Android em vez de depender de uma pilha frágil de proot;
- modelo de “capability gate”: ações de leitura, escrita, rede, segredos, links e comandos críticos têm níveis diferentes de aprovação;
- nunca auto-aprovar comandos classificados como HIGH/CRITICAL;
- agentes com papéis reutilizáveis: implementador, revisor, juiz; execução implementar → revisar → corrigir;
- papéis guardados com hash/proteção; alteração manual do arquivo desativa a confiança;
- memória persistente por agente e memória global; troca de provedor carrega contexto para frente;
- skill distillation: depois de uma tarefa bem-sucedida, transformar o aprendizado em skill reutilizável, mas nunca salvar silenciosamente;
- teach mode: observar comandos humanos e transformar em workflow, descartando falhas e linhas que pareçam segredo;
- conteúdo de web/notificação entra sempre como dado não confiável.

Aproveitar no Ultravil: aprovação por capacidade, papéis de agente, memória portátil entre rotas, skills destiladas, fail-closed e confirmação humana inviolável.

Não aproveitar: app nativo pesado/APK e dependência de interface Android; o Ultravil deve continuar CLI/Termux. Licença GPL-3.0 impede copiar código sem virar derivado GPL.

### 2. AndCode — runtime on-device e GUI touch-first

Melhor em: empacotar runtime Linux no Android e alternar execução local/remota.

Ideias úteis:

- runtime on-device com Alpine/PRoot, git, bash, ripgrep e ferramentas reais;
- interface orientada a toque para quem não quer digitar comandos o tempo todo;
- suporte a vários agentes de terceiros sem revender o modelo;
- conexão remota a servidor OpenCode;
- handoff: trocar runtime local/remoto no meio da conversa preservando contexto;
- segurança em destaque: escopo de arquivos e transporte local/remoto separados.

Aproveitar: handoff local/remoto, empacotamento mínimo de ferramentas, separação clara entre interface e runtime, modo remoto opcional.

Não aproveitar: GUI nativa como dependência central; no Ultravil a TUI deve funcionar sem app externo.

### 3. Termux-Dev — agente TypeScript pensado para Termux

Melhor em: UX de terminal no celular e controle operacional.

Ideias úteis:

- modos `plan`, `agent` e `yolo` claramente visíveis na moldura do prompt;
- plano aprovado com um toque; opção “Go and compact context” resume a conversa de planejamento antes de executar;
- saída compacta: uma linha por ferramenta, diff em caixa, resultado silencioso;
- layout estreito para retrato no Termux, medindo emoji/CJK corretamente;
- `/undo` reverte edições feitas por ferramentas de arquivo, mas não mudanças feitas por shell — lacuna importante;
- `/diff`, `/commit`, `/status`, `/resume`, `/session`, `/compact`, `/clear`, `/usage`, `/permissions`;
- tarefas em background (`/tasks`) com saída posterior, stop e aviso ao terminar;
- memória de projeto em `.devx/memory.md` com `/memory add`;
- autocorreção com `tsc`, `node --check`, `py_compile`, `cargo check`;
- contexto procurado em catálogo/config e aviso quando é estimativa; acima de 85% da janela, mensagens antigas são descartadas;
- custo por sessão com graus de certeza: exato, estimado, mínimo e desconhecido;
- fallback de formato de API OpenAI/Anthropic e retry sem parâmetro rejeitado.

Aproveitar quase tudo conceitualmente: status no prompt, comandos, plano→execução, compactação, custo, undo, tarefas em background e autocorreção.

Ajustes necessários: no Ultravil, snapshots/undo não podem ficar só em RAM nem cobrir só edições por ferramenta; precisam ser persistentes e ligados ao estado da tarefa.

### 4. Codey — assistente local simples para Termux

Melhor em: loop ReAct minimalista e memória com orçamento fixo.

Ideias úteis:

- loop: montar prompt → inferir → parsear tool call → executar → observar → repetir;
- tool call em envelope simples `<tool>{json}</tool>` quando não há tool-calling nativo;
- ferramentas essenciais: `write_file`, `patch_file`, `read_file`, `append_file`, `list_dir`, `shell`, `search_files`;
- restrição de workspace: fora da raiz exige confirmação;
- proteção dos arquivos do próprio agente;
- memória em camadas dentro de uma janela de 4096 tokens:
  - system/CODEY.md fixo;
  - resumo rolante;
  - arquivos relevantes com LRU/relevância;
  - últimas 3 interações;
  - mensagem atual;
  - orçamento de resposta;
- `CODEY.md` como memória persistente de projeto;
- auto-summarization de histórico longo;
- `/undo`, `/diff`, `/search`, `/git`;
- modo one-shot, modo interativo, plan mode, TDD mode;
- modelo local Qwen2.5-Coder-7B Q4_K_M usa ~4,4–4,7 GB e exige 5 GB+ livres.

Aproveitar: orçamento de memória por camadas, ferramentas mínimas, ReAct simples, arquivo de memória de projeto e proteção do próprio código.

Não copiar: orçamento rígido de 4096 como padrão universal; no Ultravil ele deve depender da rota ativa.

### 5. droid-harness — harnesses de IA no celular

Melhor em: receita operacional de Android/Termux e llama.cpp.

Ideias úteis:

- instalar Termux só por F-Droid/GitHub, não Play Store;
- `proot-distro` Ubuntu quando compatibilidade Linux for necessária;
- `termux-wake-lock`, desligar otimização de bateria e manter carregador para operação longa;
- `Termux:Boot` para subir harness no boot;
- bridge local em `127.0.0.1` para controlar serviços no Termux;
- llama.cpp do Termux já vem ARM64 com Vulkan; build manual pode ligar Vulkan/OpenCL e desligar AVX;
- `-ngl 99` usa GPU Adreno quando suportada; em Snapdragon recente, modelos 1.5B chegam a faixa citada de 15–25 tok/s;
- qualquer harness compatível com OpenAI pode apontar para `http://127.0.0.1:8080/v1`.

Aproveitar: install.sh, recomendações de wake-lock/boot, detector de bateria e servidor local OpenAI-compatible.

### 6. Roxum IDE — editor mobile/LSP

Melhor em: editor de código mobile e LSP.

Ideias úteis:

- editor com rope/sum tree, semelhante em conceito ao Zed, para performance em arquivos grandes;
- LSP para completion, hover, erro e navegação;
- integração Git/GitHub no fluxo mobile;
- compiladores/extensões offline;
- modelos GGUF locais para chat/completion;
- backend Termux opcional.

Aproveitar: índice próprio como fallback quando LSP não existir, abrir arquivo em linha, busca fuzzy e editor simples embutido; quando LSP estiver disponível, usar sem bloquear o CLI.

Não aproveitar: Flutter/GUI completa — foge do objetivo terminal.

### 7. claude-code-android — problemas reais de ambiente Android

Melhor em: instalação e diagnóstico de agentes no Termux.

Ideias úteis:

- caminho nativo Termux é mais leve, mas depende de compatibilidade bionic/linker/SELinux;
- proot-distro Ubuntu é mais convencional, porém pesado (~2 GB);
- Android 8–10 precisa de versão/binário pinado;
- DNS pode travar; o projeto usa resolver alternativo por padrão, o que tem impacto de privacidade;
- manter recovery/rollback de binário e diagnósticos;
- microfone/voz no Termux exige integração específica com áudio do Android.

Aproveitar: `install.sh` com verificação de arquitetura, Android, DNS, Node, armazenamento e fallback proot; diagnóstico `ultravil doctor`.

### 8. sheikh-cli — sandbox e configuração por escopo

Melhor em: modelo de segurança e escopos de configuração.

Achados:

- o resultado do PyPI encontrado descreve assistente privacy-first para Termux, sandbox com whitelist, timeout, diretórios permitidos e log de auditoria;
- o repositório GitHub atual apresenta outra implementação/mais recursos: MCP, plugins, shell/web/file tools, config em 4 escopos (managed/project/local/user) e permissões;
- há inconsistência de identidade/licença: o repositório não tem LICENSE detectável, README diz Apache-2.0, PyPI diz MIT.

Aproveitar: whitelist de comandos, timeout por execução, diretórios permitidos, log de auditoria e configuração por escopo.

Não aproveitar código até a licença ser resolvida. Na implementação, escrever do zero.

### 9. OpenCode — agente leve e modos build/plan

Melhor em: separação simples de modos e baixo peso.

Ideias úteis:

- agente `build` com acesso completo para desenvolvimento;
- agente `plan` read-only para exploração/análise;
- `plan` nega edição por padrão e pede permissão para bash;
- subagente geral para buscas complexas/multietapas;
- Go/binário leve é bom para aparelhos fracos, mas o Ultravil já foi fixado em TypeScript/Node.

Aproveitar: modos claros, read-only real no plano e subagentes apenas quando agregarem.

### 10. Aider — edição de código integrada ao git

Melhor em: fluxo de edição confiável.

Ideias úteis:

- mapa do repositório para dar contexto sem mandar tudo;
- commits automáticos pequenos e mensagens sensatas;
- diff/undo usando git como fonte de verdade;
- lint/teste automático após mudanças;
- suporte amplo a modelos cloud e locais;
- edição por formatos de diff bem definidos.

Aproveitar: checkpoint/commit antes de editar, diff visível, lint/test pós-edição, repo map incremental e undo por git.

### 11. OpenClaude — multi-provedor em Node.js

Melhor em: unificar provedores atrás de um único fluxo CLI.

Ideias públicas úteis:

- perfis de provider configurados por comando interativo (`/provider`);
- uma CLI para OpenAI-compatible, Gemini, GitHub Models, Ollama e outros;
- ferramentas integradas: bash, arquivos, grep, glob, agents, tasks, MCP e web;
- sessões salvas, resume/fork e background sessions;
- servidor headless/gRPC.

Restrição: o LICENSE diz que o repositório contém código derivado de Claude Code, que é proprietário, e que só modificações dos contribuidores são MIT “onde legalmente permissível”. Isso é risco jurídico alto.

Aproveitar apenas conceitos: perfis de provedor, sessões persistentes, comandos slash e uma interface uniforme. Não copiar código, prompts ou arquivos.

### 12. Pi coding agent — harness minimalista

Melhor em: simplicidade e separação de componentes.

Confirmação importante: `@mariozechner/pi-coding-agent` está deprecado e aponta para `@earendil-works/pi-coding-agent`; o repositório atual é `earendil-works/pi`, MIT.

Ideias úteis:

- pacote de LLM unificado separado do runtime do agente;
- runtime com tool calling e estado separado da CLI;
- TUI separada com renderização diferencial;
- filosofia minimalista: defaults bons, sem subagentes/plan mode embutidos demais;
- extensões, skills e templates;
- Pi explicitamente não tem sistema completo de permissões; roda com as permissões do usuário — lacuna que o Ultravil não pode repetir;
- modos interativo, print/JSON e RPC.

Aproveitar: arquitetura limpa em camadas e simplicidade do loop. Não aproveitar a ausência de sandbox/permissões.

### 13. Hermes Agent — memória e modelo local OpenAI-compatible

Melhor em: memória persistente e aprendizado.

Ideias úteis:

- endpoint customizado OpenAI-compatible (`/v1/chat/completions`) como cidadão de primeira classe;
- Ollama local via `http://localhost:11434/v1` sem chave;
- memória auto-curada pelo agente com lembretes periódicos;
- criação autônoma de skills depois de tarefas complexas e melhoria das skills durante o uso;
- busca FTS5 em sessões + sumarização por LLM para recall entre sessões;
- subagentes isolados para paralelizar trabalho;
- terminal backends: local, Docker, SSH e sandboxes;
- config.yaml como fonte de verdade para modelo/provedor/endpoint.

Aproveitar muito: FTS5 do SQLite, memória curada, skills auto-geradas com revisão, endpoint local compatível com OpenAI e resumo para recall entre sessões.

### 14. OpenClaw — gateway local, dashboard e token

Melhor em: separar plano de controle local dos modelos/canais.

Ideias úteis:

- estado, memória e credenciais ficam no hardware do usuário; modelos/harnesses são plugins substituíveis;
- Gateway local é o plano de controle de sessões, ferramentas, eventos e canais;
- dashboard/Control UI servido localmente, protegido por token/senha/trusted proxy;
- auth no handshake WebSocket; token não deve ficar exposto em URL/log;
- dashboard é superfície administrativa e não deve ser público;
- ferramentas rodam no host salvo sandbox configurado;
- canais e apps são integrações ao redor do núcleo.

Aproveitar: cofre/gateway local, token para painel, separação modelo↔estado e plugins. O Ultravil não precisa de dashboard no início, mas `/rotas`, `/memoria` e `/tarefas` podem virar painel local opcional depois.

### 15. Codex CLI — sandbox e aprovações

Melhor em: modelo de segurança operacional.

Ideias úteis:

- sandbox e approval policy são camadas separadas:
  - sandbox define o que tecnicamente pode acontecer;
  - approval define quando humano precisa autorizar;
- modos como `read-only`, `workspace-write` e acesso total;
- network access deve ser controle separado;
- padrão seguro: leitura ampla, escrita limitada ao workspace, rede desligada ou restrita;
- aprovação sob demanda para sair do sandbox, usar rede ou rodar comandos fora da lista confiável.

Aproveitar diretamente no desenho dos modos `plan`, `ask`, `auto` e na política de comandos do Ultravil.

### Extra. Deep Hat / Kindo — privacidade e operações sensíveis

Melhor em: posicionamento de privacidade enterprise.

Ideias úteis:

- execução dentro do ambiente do usuário, sem chamadas externas quando configurado on-prem;
- modelo/rotas podem rodar localmente;
- DLP: varredura e redação de dados sensíveis antes de passar por integrações;
- o LLM nunca vê credenciais brutas; secrets são injetados na execução sem entrar no contexto;
- RBAC e whitelist de integrações;
- audit logging de cada ação e acesso a ferramenta;
- contexto longo para logs grandes e fluxos de várias etapas.

Aproveitar: cofre injeta segredos sem mostrar à IA, DLP/redação antes de rotas externas, auditoria total e modo `/privado` sem rede.

Não adotar modelo DeepHat sem revisão de licença/contrato; além disso, é proprietário e foge do objetivo de transparência/localidade do Ultravil.

## 4. Recomendação de modelo local para 8 GB RAM

Para um Moto G84 com 8 GB:

1. **padrão seguro:** Qwen2.5-Coder-1.5B-Instruct Q4_K_M — leve, rápido, deixa RAM para Android/Termux/índice;
2. **equilíbrio:** Llama-3.2-3B-Instruct Q4_K_M ou Qwen2.5-Coder-3B se disponível em GGUF confiável;
3. **qualidade máxima offline:** Qwen2.5-Coder-7B-Instruct Q4_K_M — usado pelo Codey, ~4,4–4,7 GB de modelo; cabe, mas fica apertado com Android 15 + Termux + Node. Usar contexto reduzido (2k–4k), poucas ferramentas por vez e aviso de lentidão/aquecimento.

Recomendação prática: instalar 1.5B como fallback garantido e permitir 7B opcional em `/privado` quando o usuário aceitar lentidão. Não baixar nada automaticamente sem confirmar espaço e licença.

## 5. Decisões arquiteturais derivadas

1. **Contexto como pacote montado pelo Ultravil**, não histórico do provedor — reforçado por Shelly/Hermes/OpenClaw.
2. **Memória em SQLite com FTS5** quando disponível — reforçado por Hermes.
3. **Camadas de memória com orçamento explícito** — reforçado por Codey.
4. **Diff/git como fonte de undo** — reforçado por Aider.
5. **Modos com enforcement real, não só prompt** — reforçado por Codex/OpenCode/sheikh-cli.
6. **Ferramentas mínimas primeiro** — reforçado por Pi/Codey.
7. **TUI estreita e status operacional** — reforçado por Termux-Dev.
8. **Skills aprendidas, mas revisáveis** — reforçado por Shelly/Hermes.
9. **Gateway/cofre local sem expor token** — reforçado por OpenClaw/Kindo.
10. **Fallback local OpenAI-compatible** — reforçado por Hermes/droid-harness/Aider.

Em um workspace indicado por `ULTRAVIL_TRUSTED_WORKSPACE`, o Ultravil valida por padrão após edições de conteúdo, com opt-out `--sem-auto-validar`. O diagnóstico volta ao loop ReAct como dado não confiável para orientar a correção; isso não equivale a uma sandbox.

O journal registra os SHA-256 anterior e posterior de edições atomizadas. Para a API do GitHub, grava a intenção antes da escrita e distingue recibo confirmado de resultado incerto, sem presumir atomicidade entre SQLite e GitHub. O Git recebe somente o commit que passou pelo gate local de publicação.
