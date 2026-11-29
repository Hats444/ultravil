#!/usr/bin/env bash
set +x
set -uo pipefail

readonly repo=Hats444/ultravil-github-teste
readonly plan_limitation='GitHub HTTP 403: Upgrade to GitHub Pro or make this repository public'
if (( $# > 1 )) || [[ "${1:-$repo}" != "$repo" ]]; then
  printf 'Este teste só aceita %s.\n' "$repo" >&2
  exit 2
fi
for tool in node git gh; do
  command -v "$tool" >/dev/null || { printf 'Falta %s.\n' "$tool" >&2; exit 2; }
done
node -e 'if (Number(process.versions.node.split(".")[0]) < 20) process.exit(1)' || exit 2

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P) || exit 2
[[ -f "$root/dist/cli.js" && -d "$root/node_modules" ]] || { printf 'Execute npm ci e npm run build.\n' >&2; exit 2; }
tmp=$(mktemp -d) || exit 2
if command -v cygpath >/dev/null 2>&1; then
  native_root=$(cygpath -m "$root") || exit 2
  native_tmp=$(cygpath -m "$tmp") || exit 2
else
  native_root=$root
  native_tmp=$tmp
fi
readonly cli="$native_root/dist/cli.js" repl="$native_root/scripts/e2e-github-repl.cjs"
readonly debug_helper="$native_root/scripts/e2e-github-debug.cjs"
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' GH_PROMPT_DISABLED=1 GIT_TERMINAL_PROMPT=0
export ULTRAVIL_HOME="$native_tmp/home" ULTRAVIL_PRIVADO=0 NO_COLOR=1
unset GITHUB_TOKEN GH_TOKEN GH_HOST GH_REPO GH_DEBUG GIT_TRACE GIT_TRACE_PACKET GIT_TRACE_CURL GIT_CURL_VERBOSE
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_CONFIG_PARAMETERS ULTRAVIL_WORKSPACE ULTRAVIL_STATE_PASSWORD
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL="$native_tmp/gitconfig"
export GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=credential.helper GIT_CONFIG_VALUE_0=''
export GIT_CONFIG_KEY_1=credential.helper GIT_CONFIG_VALUE_1='!gh auth git-credential'

passes=0 fails=0 skips=0 identity_ok=0 ready=0
base_started=0 head_started=0 issue_started=0 pr_started=0 tag_started=0 release_started=0 ruleset_started=0
issue='' pr='' ruleset='' label='' base='' head='' workflow='' reason='' gh_token=''
gist='' secret='' gist_started=0 secret_started=0 gist_ok=0 secret_ok=0
rulesets_unavailable=0
status() {
  printf '%s %s%s\n' "$1" "$2" "${3:+ — $3}"
  case $1 in PASS) ((passes+=1));; FAIL) ((fails+=1));; SKIP) ((skips+=1));; esac
}
show_debug() {
  local input="$tmp/debug-input"
  if [[ -s "$tmp/expected-output" ]]; then
    input="$tmp/expected-output"
  elif [[ -s "$tmp/cli-err" || -s "$tmp/cli-out" ]]; then
    cat "$tmp/cli-err" "$tmp/cli-out" >"$input"
  else
    cat "$tmp/stderr" "$tmp/stdout" >"$input"
  fi
  if ! GH_TOKEN="$gh_token" node "$debug_helper" <"$input" 2>/dev/null; then
    printf '  [debug] Não foi possível redigir a saída; detalhes omitidos.\n'
  fi
}
step() {
  local name=$1 enabled=$2 result
  shift 2
  reason=''
  if [[ $enabled != 1 ]]; then status SKIP "$name" 'pré-requisito não concluído'; return; fi
  if [[ ${E2E_DEBUG:-} == 1 ]]; then
    : >"$tmp/expected-output"
    : >"$tmp/cli-err"
    : >"$tmp/cli-out"
  fi
  "$@" >"$tmp/stdout" 2>"$tmp/stderr"
  result=$?
  case $result in
    0) status PASS "$name";;
    77) status SKIP "$name" "${reason:-não aplicável}";;
    *)
      status FAIL "$name" "${reason:-não confirmado; saída bruta omitida}"
      if [[ ${E2E_DEBUG:-} == 1 ]]; then show_debug; fi
      ;;
  esac
  return 0
}
api() {
  gh api --hostname github.com "$1" "${@:2}"
}
repo_api() {
  api "repos/$repo${1}" "${@:2}"
}
run_cli() {
  local result
  if [[ ${E2E_DEBUG:-} != 1 ]]; then GH_TOKEN="$gh_token" "$@"; return; fi
  GH_TOKEN="$gh_token" "$@" >"$tmp/cli-out" 2>"$tmp/cli-err"
  result=$?
  cat "$tmp/cli-out"
  cat "$tmp/cli-err" >&2
  return "$result"
}
uv() {
  run_cli node "$cli" --mode ask --yes --sem-auto-validar "$@"
}
expect() {
  local marker=$1 output result
  shift
  "$@" >"$tmp/expected-output" 2>&1
  result=$?
  output=$(<"$tmp/expected-output")
  if (( result != 0 )) || [[ $output != *"$marker"* ]]; then
    if [[ $output =~ GitHub\ HTTP\ ([45][0-9]{2}) ]]; then
      reason="GitHub HTTP ${BASH_REMATCH[1]}"
    elif (( result != 0 )); then
      reason="CLI terminou com código $result"
    else
      reason='CLI terminou sem a confirmação esperada'
    fi
    return 1
  fi
}
typed() {
  local output
  if output=$(run_cli node "$repl" "$1" "$2" 2>&1); then
    if [[ -n $output ]]; then printf '%s\n' "$output"; fi
    return 0
  fi
  [[ $output =~ GitHub\ HTTP\ ([45][0-9]{2}) ]] && reason="GitHub HTTP ${BASH_REMATCH[1]}"
  return 1
}
is_number() { [[ $1 =~ ^[1-9][0-9]*$ ]]; }
preflight() {
  local details
  if ! gh_token=$(gh auth token --hostname github.com); then
    reason='faça gh auth login no github.com'; return 1
  fi
  gh_token=${gh_token//$'\r'/}
  if [[ -z $gh_token || $gh_token == *[[:space:]]* ]]; then
    reason='gh auth token retornou um valor vazio ou inválido'; return 1
  fi
  details=$(repo_api '' --jq '[.full_name,.private,.default_branch,.permissions.admin,.archived] | @tsv') || { reason='sem acesso ao repositório de teste'; return 1; }
  [[ $details == "$repo"$'\ttrue\tmain\ttrue\tfalse' ]] || { reason='repo deve ser privado, não arquivado, com main e acesso admin'; return 1; }
  label=e2e-$(date -u +%Y%m%d%H%M%S)-$(node -p 'require("node:crypto").randomBytes(6).toString("hex")')
  [[ $label =~ ^e2e-[0-9]{14}-[a-f0-9]{12}$ ]] || return 1
  base=$label-base
  head=$label-head
  mkdir "$tmp/setup" && cd "$tmp/setup" || return 1
  identity_ok=1
}
check_cli_access() {
  expect "$repo" uv github repo "$repo" && ready=1
}
delete_resource() {
  local output
  output=$(repo_api "$1" --method DELETE --include 2>&1) || missing "$output"
}
missing() {
  [[ $1 =~ HTTP(/[0-9.]+)?[[:space:]]404([^0-9]|$) ]]
}
delete_ref() {
  local ref=$1 output
  if ! output=$(repo_api "/git/ref/$ref" --include --jq .ref 2>&1); then
    missing "$output"; return
  fi
  [[ $output == *"refs/$ref" ]] || return 1
  if ! delete_resource "/git/refs/$ref"; then
    output=$(repo_api "/git/ref/$ref" --include 2>&1) || missing "$output"
    missing "$output"
  fi
}
find_issue() {
  local rows id title
  rows=$(repo_api '/issues?state=all&per_page=100' --paginate --jq '.[] | select(.pull_request == null) | [.number,.title] | @tsv') || return 1
  while IFS=$'\t' read -r id title; do
    if [[ ${title%$'\r'} == "$label" ]]; then printf '%s\n' "$id"; return; fi
  done <<<"$rows"
}
find_pr() {
  repo_api '/pulls' --method GET -f state=all -f "head=Hats444:$head" -f "base=$base" --jq ".[] | select(.title == \"$label\") | .number"
}
close_pr() {
  local number=$pr state
  [[ -n $number ]] || number=$(find_pr) || return 1
  [[ -n $number ]] || return 0
  is_number "$number" || return 1
  state=$(repo_api "/pulls/$number" --jq .state) || return 1
  [[ $state == closed ]] || repo_api "/pulls/$number" --method PATCH -f state=closed >/dev/null
}
close_issue() {
  local number=$issue details
  [[ -n $number ]] || number=$(find_issue) || return 1
  [[ -n $number ]] || return 0
  is_number "$number" || return 1
  details=$(repo_api "/issues/$number" --jq '[.state,.title] | @tsv') || return 1
  details=${details%$'\r'}
  [[ ${details#*$'\t'} == "$label" ]] || return 1
  [[ $details == closed$'\t'* ]] || repo_api "/issues/$number" --method PATCH -f state=closed >/dev/null
}
delete_release() {
  local id
  id=$(repo_api '/releases?per_page=100' --paginate --jq ".[] | select(.tag_name == \"$label\") | .id") || return 1
  [[ -z $id ]] || { is_number "$id" && delete_resource "/releases/$id"; }
}
find_ruleset() {
  local rows id name
  rows=$(repo_api '/rulesets?includes_parents=false&per_page=100' --paginate --jq '.[] | [.id,.name] | @tsv') || return 1
  while IFS=$'\t' read -r id name; do
    if [[ ${name%$'\r'} == "$label" ]]; then printf '%s\n' "$id"; return; fi
  done <<<"$rows"
}
delete_ruleset() {
  local id=$ruleset
  [[ -n $id ]] || id=$(find_ruleset) || return 1
  [[ -z $id ]] || { is_number "$id" && delete_resource "/rulesets/$id"; }
}
find_gist() {
  local rows id description found=''
  rows=$(api '/gists?per_page=100' --paginate --jq '.[] | select(.public == false) | [.id,.description] | @tsv') || return 1
  while IFS=$'\t' read -r id description; do
    if [[ ${description%$'\r'} == "$label" ]]; then
      [[ -z $found && $id =~ ^[0-9a-f]{1,64}$ ]] || return 1
      found=$id
    fi
  done <<<"$rows"
  printf '%s' "$found"
}
cleanup_gist() {
  local id output
  id=$(find_gist) || return 1
  [[ -n $id ]] || return 0
  if ! output=$(api "gists/$id" --method DELETE --include 2>&1); then missing "$output" || return 1; fi
  output=$(api "gists/$id" --include 2>&1) && return 1
  missing "$output"
}
cleanup_secret() {
  local output
  [[ $secret =~ ^E2E_[0-9]{14}_[A-F0-9]{12}$ ]] || return 1
  if ! output=$(repo_api "/actions/secrets/$secret" --include 2>&1); then missing "$output"; return; fi
  delete_resource "/actions/secrets/$secret" || return 1
  output=$(repo_api "/actions/secrets/$secret" --include 2>&1) && return 1
  missing "$output"
}
finish() {
  local code=$?
  trap - EXIT
  trap '' INT TERM
  [[ $secret_started == 0 ]] || step 'limpeza secret do Actions' 1 cleanup_secret
  [[ $gist_started == 0 ]] || step 'limpeza gist secreto' 1 cleanup_gist
  [[ $ruleset_started == 0 ]] || step 'limpeza ruleset' 1 delete_ruleset
  [[ $release_started == 0 ]] || step 'limpeza release' 1 delete_release
  [[ $tag_started == 0 ]] || step 'limpeza tag' 1 delete_ref "tags/$label"
  [[ $pr_started == 0 ]] || step 'limpeza PR (fechar se aberto)' 1 close_pr
  [[ $issue_started == 0 ]] || step 'limpeza issue (fechar se aberta)' 1 close_issue
  [[ $head_started == 0 ]] || step 'limpeza branch head' 1 delete_ref "heads/$head"
  [[ $base_started == 0 ]] || step 'limpeza branch base' 1 delete_ref "heads/$base"
  cd "$root" && rm -rf -- "$tmp"
  unset gh_token
  printf 'Resumo: PASS=%s FAIL=%s SKIP=%s\n' "$passes" "$fails" "$skips"
  if (( code != 0 )); then exit "$code"; fi
  if (( fails > 0 )); then exit 1; fi
  exit 0
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
step 'acesso e identidade do repo' 1 preflight
step 'acesso ao repo pelo CLI Node' "$identity_ok" check_cli_access
[[ $identity_ok == 0 ]] || printf 'Execução: %s (%s)\n' "$label" "$repo"

base_ok=0 head_ok=0 file_ok=0 clone_ok=0 push_ok=0 pr_ok=0 merge_ok=0 tag_ok=0 release_ok=0 issue_ok=0
make_base() {
  base_started=1
  expect "verificado: branch $base" uv github mutation branch-create "$repo" "$base" main && base_ok=1
}
make_head() {
  head_started=1
  expect "verificado: branch $head" uv github mutation branch-create "$repo" "$head" "$base" && head_ok=1
}
write_file() {
  expect ' aplicado em ' uv github mutation upsert-file "$repo" "$head" "$label.txt" "\"test: $label\"" "$label" && file_ok=1
}
clone_head() {
  git clone --quiet --no-tags --branch "$head" "https://github.com/$repo.git" "$native_tmp/work" &&
    cd "$tmp/work" && [[ $(git remote get-url --push origin) == "https://github.com/$repo.git" ]] &&
    [[ $(git branch --show-current) == "$head" ]] && clone_ok=1
}
check_dirty_push() {
  local dirty_file result
  dirty_file=$(mktemp ./e2e-dirty.XXXXXXXX) || return 1
  uv git push origin "$head" >"$tmp/expected-output" 2>&1
  result=$?
  rm -- "$dirty_file" || return 1
  if (( result == 0 )); then reason='push com árvore suja não retornou erro'; return 1; fi
  [[ $(<"$tmp/expected-output") == *'árvore limpa'* ]]
}
push_clean() {
  if [[ ! -e package.json && ! -L package.json ]]; then
    printf '%s\n' '{"scripts":{"test":"node --version"}}' > package.json &&
      git add -- package.json || return 1
  fi
  git -c user.name=Ultravil-E2E -c user.email=ultravil-e2e@example.invalid commit --quiet --allow-empty -m "test: gate $label" || return 1
  local remote_sha
  uv git push origin "$head" >/dev/null &&
    remote_sha=$(repo_api "/git/ref/heads/$head" --jq .object.sha) &&
    [[ ${remote_sha%$'\r'} == "$(git rev-parse HEAD)" ]] && push_ok=1
}
open_pr() {
  pr_started=1
  local output
  output=$(uv github mutation pr-create "$repo" "$head" "$base" "$label") || return 1
  [[ $output == *'verificado: PR #'*' aberto'* ]] || return 1
  pr=$(find_pr) && is_number "$pr" && pr_ok=1
}
merge_pr() {
  local state attempt
  for ((attempt=0; attempt<8; attempt++)); do
    state=$(repo_api "/pulls/$pr" --jq .mergeable) || return 1
    [[ $state == true ]] && break
    sleep 2
  done
  [[ $state == true ]] || { reason='PR não ficou mergeável'; return 1; }
  typed "/github mutation pr-merge $repo $pr squash" ' mergeado' &&
    [[ $(repo_api "/pulls/$pr" --jq .merged) == true ]] && merge_ok=1
}
create_tag() {
  local sha
  sha=$(repo_api "/git/ref/heads/$base" --jq .object.sha) && [[ $sha =~ ^[a-f0-9]{40}$ ]] || return 1
  tag_started=1
  repo_api '/git/refs' --method POST -f "ref=refs/tags/$label" -f "sha=$sha" >/dev/null && tag_ok=1
}
create_release() {
  expect 'DRY-RUN' uv github release-create "$repo" "$label" "$label" --dry-run || return 1
  release_started=1
  typed "/github release-create $repo $label $label" 'Release criado:' && release_ok=1
}
plan_unavailable() {
  if [[ $1 == *"$plan_limitation"* ]]; then
    reason="$plan_limitation to enable this feature."
    return 0
  fi
  return 1
}
protection() {
  local output
  output=$(uv github branch-protection "$repo" main 2>&1) && [[ $output == *'proteção clássica'* ]] && return 0
  if plan_unavailable "$output"; then return 77; fi
  if [[ $output == *'GitHub HTTP 404'* ]] && [[ $output == *'Branch not protected'* || $(repo_api '/branches/main' --jq .protected) == false ]]; then
    reason='main sem proteção clássica (HTTP 404 esperado)'; return 77
  fi
  return 1
}
list_rulesets() {
  if expect '[' uv github rulesets "$repo"; then return 0; fi
  if plan_unavailable "$(<"$tmp/expected-output")"; then
    rulesets_unavailable=1
    return 77
  fi
  return 1
}
create_ruleset() {
  local name
  if (( rulesets_unavailable )); then
    plan_unavailable "$plan_limitation"
    return 77
  fi
  if ! expect 'DRY-RUN' uv github ruleset-create "$repo" "$label" "$base" --dry-run; then
    if plan_unavailable "$(<"$tmp/expected-output")"; then return 77; fi
    return 1
  fi
  ruleset_started=1
  typed "/github ruleset-create $repo $label $base" 'Ruleset criado:' || return 1
  ruleset=$(find_ruleset) && is_number "$ruleset" || return 1
  name=$(repo_api "/rulesets/$ruleset" --jq .name) || return 1
  [[ ${name%$'\r'} == "$label" ]]
}
dispatch_workflow() {
  local ids id definition
  local inline='(^|[[:space:]])on:[[:blank:]]*(workflow_dispatch([[:blank:]#]|$)|\[[^]]*workflow_dispatch[^]]*\])'
  ids=$(repo_api '/actions/workflows?per_page=100' --jq '.workflows[] | select(.state == "active") | .id') || return 1
  for id in $ids; do
    is_number "$id" || return 1
    definition=$(gh workflow view "$id" --repo "github.com/$repo" --ref "$head" --yaml) || continue
    if [[ $definition =~ (^|$'\n')[[:blank:]]*workflow_dispatch[[:blank:]]*: || $definition =~ $inline ]]; then workflow=$id; break; fi
  done
  [[ -n $workflow ]] || { reason='nenhum workflow ativo com workflow_dispatch verificável'; return 77; }
  expect 'DRY-RUN' uv github workflow-dispatch "$repo" "$workflow" "$head" --dry-run &&
    typed "/github workflow-dispatch $repo $workflow $head" 'Dispatch aceito'
}
create_issue() {
  local output title receipt='verificado: issue #([1-9][0-9]*) criada'
  issue_started=1
  expect 'verificado: issue #' uv github mutation issue-create "$repo" "$label" "$label" || return 1
  output=$(<"$tmp/expected-output")
  [[ $output =~ $receipt ]] || return 1
  issue=${BASH_REMATCH[1]}
  title=$(repo_api "/issues/$issue" --jq .title) || return 1
  [[ ${title%$'\r'} == "$label" ]] && issue_ok=1
}
create_gist() {
  local login output receipt='Gist secreto criado: ([0-9a-f]{1,64})'
  login=$(api user --jq .login) || return 1
  [[ ${login%$'\r'} == Hats444 ]] || { reason='gist é da conta; o E2E exige Hats444'; return 77; }
  output=$(find_gist) && [[ -z $output ]] || return 1
  gist_started=1
  expect 'Gist secreto criado:' typed "/github gist-create $label e2e.txt $label" 'Gist secreto criado:' || return 1
  output=$(<"$tmp/expected-output")
  [[ $output =~ $receipt ]] || return 1
  gist=${BASH_REMATCH[1]}
  [[ $(find_gist) == "$gist" ]] && gist_ok=1
}
delete_gist() {
  local output
  [[ $gist =~ ^[0-9a-f]{1,64}$ && $(find_gist) == "$gist" ]] || return 1
  typed "/github gist-delete $gist --expect-description $label" 'Gist excluído:' || return 1
  output=$(api "gists/$gist" --include 2>&1) && return 1
  missing "$output"
}
set_action_secret() {
  local output value
  secret=${label#e2e-}
  secret=E2E_${secret//-/_}
  secret=${secret^^}
  [[ $secret =~ ^E2E_[0-9]{14}_[A-F0-9]{12}$ ]] || return 1
  output=$(repo_api "/actions/secrets/$secret" --include 2>&1) && return 1
  missing "$output" || return 1
  value=$(node -p 'require("node:crypto").randomBytes(16).toString("hex")') &&
    [[ $value =~ ^[a-f0-9]{32}$ ]] || return 1
  secret_started=1
  E2E_ACTION_VALUE="$value" typed \
    "/github actions-secret-set $repo $secret --from-env E2E_ACTION_VALUE" 'Secret do Actions definido:' &&
    expect "$secret" uv github actions-secrets "$repo" && secret_ok=1
}
delete_action_secret() {
  local output
  typed "/github actions-secret-delete $repo $secret" 'Secret do Actions excluído:' || return 1
  output=$(repo_api "/actions/secrets/$secret" --include 2>&1) && return 1
  missing "$output"
}
pages_status() {
  local output
  if expect 'GitHub Pages:' uv github pages "$repo"; then return 0; fi
  output=$(<"$tmp/expected-output")
  if plan_unavailable "$output"; then return 77; fi
  if [[ $output =~ GitHub\ Pages\ (não\ configurado\ ou\ )?indisponível\ \(HTTP\ (403|404|422)\) ]]; then
    reason="${BASH_REMATCH[0]}"; return 77
  fi
  return 1
}

step 'criar branch base isolada' "$ready" make_base
step 'criar branch head isolada' "$base_ok" make_head
step 'commit de arquivo via API' "$head_ok" write_file
step 'clonar e conferir o remoto' "$file_ok" clone_head
step 'push rejeita árvore suja' "$clone_ok" check_dirty_push
step 'push validado e SHA confirmado' "$clone_ok" push_clean
step 'abrir PR entre branches temporárias' "$push_ok" open_pr
step 'comentar no PR' "$pr_ok" expect 'verificado: comentário' uv github mutation issue-comment "$repo" "$pr" "$label"
step 'registrar review no PR' "$pr_ok" typed "/github mutation pr-review $repo $pr COMMENT $label" 'review COMMENTED registrada'
step 'disparar workflow elegível' "$push_ok" dispatch_workflow
step 'merge do PR na base temporária' "$pr_ok" merge_pr
step 'criar tag temporária (gh)' "$merge_ok" create_tag
step 'criar release' "$tag_ok" create_release
step 'listar release criado' "$release_ok" expect "$label" uv github releases "$repo"
step 'ler proteção clássica' "$ready" protection
step 'listar rulesets' "$ready" list_rulesets
step 'criar ruleset na base temporária' "$base_ok" create_ruleset
step 'criar issue' "$ready" create_issue
step 'fechar issue' "$issue_ok" expect ' fechada' uv github mutation issue-close "$repo" "$issue"
step 'backup espelho e metadados' "$ready" expect 'backup espelho atualizado:' uv github backup "$repo"
step 'repo-delete somente dry-run' "$ready" expect 'dry-run: nenhuma escrita remota nem backup executado' uv github repo-delete "$repo" --dry-run
step 'criar gist secreto na conta de teste' "$ready" create_gist
step 'excluir gist secreto' "$gist_ok" delete_gist
step 'definir e listar secret temporário do Actions' "$ready" set_action_secret
step 'excluir secret temporário do Actions' "$secret_ok" delete_action_secret
step 'consultar status de GitHub Pages' "$ready" pages_status
