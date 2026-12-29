#!/bin/sh
set -eu

ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$ROOT_DIR"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker no está instalado o no está en el PATH." >&2
  exit 1
fi

# Detiene y elimina contenedores y red del proyecto. Los volúmenes se conservan.
docker compose down
echo "UNYX Storage detenido. Los volúmenes de datos se conservaron."
