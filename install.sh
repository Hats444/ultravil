#!/bin/sh
set -eu

cd "$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"

if [ -n "${PREFIX:-}" ] && printf '%s' "$PREFIX" | grep -q 'com.termux'; then
  echo "Instalando dependências do Termux..."
  pkg install -y nodejs git ripgrep gh sqlite
else
  echo "Aviso: este instalador foi feito para Termux. Em Linux comum, garanta Node.js >= 20, git e ripgrep."
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Erro: node não encontrado." >&2
  exit 1
fi

NODE_MAJOR=$(node -e 'process.stdout.write(String(process.versions.node.split(".")[0]))')
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Erro: Node.js >= 20 é obrigatório; encontrado $(node --version)." >&2
  exit 1
fi

if [ "${ULTRAVIL_DEV_INSTALL:-0}" = "1" ]; then
  echo "Instalando dependências de desenvolvimento e compilando TypeScript..."
  npm ci --no-audit --no-fund
  npm run build
  npm prune --omit=dev --no-audit --no-fund
else
  if [ ! -f dist/cli.js ]; then
    echo "Erro: dist/cli.js ausente. Rode com ULTRAVIL_DEV_INSTALL=1 para compilar do TypeScript." >&2
    exit 1
  fi
  echo "Instalando apenas dependência de runtime SQLite/WASM..."
  npm ci --omit=dev --no-audit --no-fund
fi

# sql.js publica várias variantes browser/worker/debug. O fallback do Ultravil usa
# somente sql-wasm.js + sql-wasm.wasm; remover o restante mantém o celular leve.
if [ -d node_modules/sql.js/dist ]; then
  find node_modules/sql.js/dist -type f ! -name 'sql-wasm.js' ! -name 'sql-wasm.wasm' -delete
fi

mkdir -p "${ULTRAVIL_HOME:-$HOME/.ultravil}"

if [ -n "${PREFIX:-}" ] && [ -w "$PREFIX/bin" ]; then
  ln -sf "$(pwd)/bin/ultravil" "$PREFIX/bin/ultravil"
  echo "Comando instalado: ultravil"
  echo "Pronto. Rode: ultravil doctor"
else
  printf 'Pronto. Rode: "%s/bin/ultravil" doctor\n' "$(pwd)"
fi
