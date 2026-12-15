#!/usr/bin/env bash
# Make sure the shared dev Postgres is running on localhost:5432.
#
# Every checkout, worktree and agent uses this one server. If something already
# answers on 5432 the script does nothing. Otherwise it starts the container from
# docker-compose.yml, or the same container with Podman when the Docker daemon
# is not reachable (agents often cannot use the Docker socket).
set -euo pipefail

cd "$(dirname "$0")/.."

port_open() { (exec 3<>/dev/tcp/127.0.0.1/5432) 2>/dev/null; }

ready() {
  if command -v pg_isready >/dev/null 2>&1; then
    pg_isready -q -h localhost -p 5432
  else
    port_open
  fi
}

if port_open; then
  echo "Shared dev Postgres is already running on localhost:5432."
  exit 0
fi

if docker info >/dev/null 2>&1; then
  # -V: never hand an older Postgres container's data volume to this one.
  docker compose up -d -V postgres
elif command -v podman >/dev/null 2>&1; then
  if podman container exists rl-one-postgres18; then
    podman start rl-one-postgres18 >/dev/null
  else
    podman run -d --name rl-one-postgres18 -p 5432:5432 \
      -e POSTGRES_USER=rlone -e POSTGRES_PASSWORD=rlone -e POSTGRES_DB=rlone \
      -v rl-one_pgdata18:/var/lib/postgresql \
      docker.io/library/postgres:18 >/dev/null
  fi
else
  echo "Neither Docker nor Podman is available; cannot start Postgres." >&2
  exit 1
fi

for _ in $(seq 1 30); do
  if ready; then
    echo "Shared dev Postgres is up on localhost:5432."
    exit 0
  fi
  sleep 1
done
echo "Postgres did not become ready on localhost:5432 in time." >&2
exit 1
