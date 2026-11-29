# GITHUB-MAPA — inventário somente leitura

Atualizado em **2026-11-29**. O inventário foi obtido com `gh repo list Hats444 --limit 100`; nenhuma mutação foi executada para atualizar este mapa.

| Repositório | Visibilidade | Branch padrão | Linguagem principal | Arquivado | Workflows ativos observados |
|---|---|---|---|---|---|
| `Hats444/ultravil` | privado | `main` | TypeScript | não | nenhum |
| `Hats444/ultravil-github-teste` | privado | `main` | — | não | nenhum |
| `Hats444/clean-select` | público | `main` | TypeScript | não | `test` |
| `Hats444/Hats444.github.io` | público | `main` | JavaScript | não | `Site check`, `pages-build-deployment` |
| `Hats444/hanork-beta` | público | `master` | JavaScript | não | `CI` |
| `Hats444/hanork` | público | `master` | JavaScript | não | `Build Hanork Panel APK`, `CI` |

O site [hats444.github.io](https://hats444.github.io/) estava com GitHub Pages no estado `built` na data da consulta. A tabela não é um inventário completo da conta. A coluna de Actions registra workflows ativos retornados pela API, não o estado das execuções nem garantias de acesso futuro.

O repositório de testes deve continuar privado. As permissões descritas na seção E2E se aplicam a ele, não à instalação ou ao uso local do Ultravil.

## O que esta credencial não confirma

`gh api user` e `gh api user/orgs` retornaram `403 Resource not accessible by integration`. Isso não identifica o usuário, não enumera escopos nem prova que não existam organizações. A auditoria anterior também não conseguiu ler regras detalhadas de proteção de branch. Não deduza permissões de escrita ou ausência de proteção a partir do inventário.

## Operação pelo Ultravil

- Conecte sua própria credencial com `/github conectar` e, após autenticar o `gh`, use `/github token-importar` para importá-la no cofre sem exibi-la.
- Use `/pr`, `/issue`, `/actions` e `/backup` como atalhos dos subcomandos de `/github`. Para escrita, use dry-run e inspeção do impacto antes de confirmar; não interprete uma leitura bem-sucedida como autorização de escrita.
- O teste real usou somente `Hats444/ultravil-github-teste`, não os repositórios de produção. Veja o resultado abaixo; ele não altera as limitações da credencial usada no inventário.
- O espelho local e os metadados exportados não representam um backup integral do GitHub. Transferência e force-push não são oferecidos; veja os limites no [relatório final](RELATORIO-FINAL.md).
- Push e abertura de PR exigem branch local limpa, scanner heurístico e lint/teste detectados. Para PR, HEAD local deve coincidir com a branch remota. A validação não substitui as regras de CI ou proteção no GitHub.
- `/github releases`, `/github branch-protection` e `/github rulesets` consultam releases, proteção clássica e rulesets. `/github release-create` publica para uma tag existente; `/github ruleset-create` protege uma branch de exclusão e force-push; `/github workflow-dispatch` dispara sem parâmetros. Os três oferecem dry-run e exigem confirmação digitada para escrever. Escritas via API têm journal local e bloqueio em caso de resultado incerto.
- Com `ULTRAVIL_STATE_PASSWORD`, os metadados exportados em novos backups são cifrados. O espelho Git continua em claro.

### E2E no repositório privado de teste

**Resultado real (2026-11-29):** execução reportada no Git Bash do Windows contra `Hats444/ultravil-github-teste`: `Resumo: PASS=31 FAIL=0 SKIP=5`. A execução anterior registrou `PASS=25 FAIL=0 SKIP=4`.

| Etapas | Resultado |
|---|---|
| Branches temporárias, commit via API, clone, rejeição de push com árvore suja e push validado por SHA | PASS |
| Abertura, comentário, review `COMMENT` e merge squash do PR entre branches temporárias | PASS |
| Tag temporária, criação e listagem de release, abertura e fechamento de issue, backup espelho | PASS |
| Criação e exclusão de gist não listado; definição, listagem por nome e exclusão de secret de repositório do Actions | PASS |
| Exclusão do repo | PASS somente no dry-run; o repositório não foi excluído |
| `workflow_dispatch` | SKIP: o repositório não tinha workflow |
| Proteção clássica, listagem de rulesets e criação de ruleset | 3 SKIP: HTTP 403, GitHub Pro exigido para esses recursos no repositório privado do plano gratuito |
| Consulta de GitHub Pages | SKIP: HTTP 404, Pages não configurado; o runner não habilita Pages nem dispara build |
| Limpeza | Todas as etapas de limpeza executadas passaram. Só restaram as branches `main` e `ultravil-teste`, sem releases e sem gist ou secret temporário. O histórico de PR e issue permanece. |

No Git Bash do Windows, abra o checkout do Ultravil, use Node 20+ e faça login no `gh` com uma conta administradora de `Hats444/ultravil-github-teste`. Use **`/usr/bin/bash`**: no Windows, `bash` sozinho pode abrir o WSL, onde o Node instalado no Windows não está disponível. Não precisa preencher `GITHUB_TOKEN` ou `GH_TOKEN` no `.env`: o runner lê `gh auth token --hostname github.com`, passa a credencial como `GH_TOKEN` aos processos Node e verifica o acesso do CLI antes das escritas.

```bash
npm ci && npm run build
/usr/bin/bash scripts/e2e-github.sh Hats444/ultravil-github-teste
```

O script recusa outros repositórios. Cria branches temporárias, faz o merge entre elas (não em `main` nem em `ultravil-teste`), testa as mutações do CLI e usa `gh` para criar a tag e limpar refs, release e ruleset. O teste de exclusão do repo é **só dry-run**. O runner fecha a issue e fecha o PR se ficar aberto; o GitHub mantém o histórico de issue, PR, comentários, review e possíveis execuções de workflow. Confira que os workflows do repo de teste podem rodar antes de iniciar. Workflow sem `workflow_dispatch` verificável e ausência de proteção clássica são `SKIP`; falhas dão código de saída diferente de zero. Em caso de encerramento abrupto, use o identificador `e2e-…` impresso para identificar resíduos.

Se algo falhar, rode `E2E_DEBUG=1 /usr/bin/bash scripts/e2e-github.sh Hats444/ultravil-github-teste`. O modo de diagnóstico mostra até 15 linhas redigidas por falha, além dos status e do resumo; a credencial e a saída bruta não são impressas.

Quando o GitHub informar que proteção clássica ou rulesets exigem GitHub Pro num repositório privado, o runner registra `SKIP` com o motivo. Ele não altera a visibilidade do repositório. Quando rulesets estão disponíveis, só registra `PASS` na criação após reler o ruleset no GitHub.

O runner cria e exclui um gist **não listado** na conta `Hats444` (gists são da conta, não do repositório), define/lista/exclui um secret aleatório `E2E_<timestamp>_<sufixo>` apenas no repositório de teste e consulta Pages sem habilitar o site nem disparar build. A conta/token precisa permitir escrita de gists e de secrets do Actions, além das permissões do teste anterior. Nenhum valor de secret é exibido. Pages não configurado ou indisponível por plano vira `SKIP`.
