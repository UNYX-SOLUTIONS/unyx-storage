#!/bin/sh
set -eu

ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)"
cd "$ROOT_DIR"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker no está instalado o no está en el PATH." >&2
  exit 1
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Se creó .env a partir de .env.example. Completa las credenciales y revisa los valores locales."
fi

if [ "${1:-}" = "--no-build" ]; then
  docker compose up -d
else
  docker compose up -d --build
fi

docker compose ps
