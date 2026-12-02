#!/bin/sh
# Deploys the latest main branch on the server: update the checkout, rebuild
# the image, restart the container. Run by GitHub Actions over SSH (see
# .github/workflows/deploy-oracle.yml), or by hand.
#
# Expects the repo at ~/openfront/app. First-time setup: see deploy/README.md.
set -eu

ROOT="$HOME/openfront"
APP="$ROOT/app"
BRANCH="${DEPLOY_BRANCH:-main}"

cd "$APP"
echo "==> Updating code ($BRANCH)"
git fetch --quiet origin "$BRANCH"
git reset --quiet --hard "origin/$BRANCH"
echo "    now at $(git log -1 --format='%h %s')"

# The reset may have changed this very script: carry on with the new copy.
if [ -z "${DEPLOY_REEXEC:-}" ]; then
  DEPLOY_REEXEC=1 exec sh "$APP/deploy/deploy.sh" "$@"
fi

# Files that live outside git. Create safe defaults if missing.
mkdir -p "$ROOT/auth-data"
[ -f "$ROOT/local-auth.env" ] || cp local-auth/example.env "$ROOT/local-auth.env"
if [ ! -f "$ROOT/openfront.env" ]; then
  umask 077
  {
    echo "API_KEY=$(openssl rand -hex 24)"
    echo "ADMIN_BOT_API_KEY=$(openssl rand -hex 24)"
    echo "VITE_ALLOWED_HOSTS="
  } > "$ROOT/openfront.env"
fi

echo "==> Building and starting"
GIT_COMMIT="$(git rev-parse --short HEAD)" \
OPENFRONT_UID="$(id -u)" OPENFRONT_GID="$(id -g)" \
  docker compose -f deploy/docker-compose.yml up -d --build --remove-orphans

echo "==> Waiting for the game to answer"
i=0
until curl -fsS -o /dev/null http://127.0.0.1:9000/; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    echo "!! Game did not come up within 5 minutes. Recent logs:"
    docker compose -f deploy/docker-compose.yml logs --tail 50
    exit 1
  fi
  sleep 5
done

docker image prune -f >/dev/null
echo "==> Deployed $(git log -1 --format='%h')"
