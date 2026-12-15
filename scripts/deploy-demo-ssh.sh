#!/bin/bash
# Deploy / update stack demo-gemas-v2 lewat SSH.
# Jalankan dari Mac: bash scripts/deploy-demo-ssh.sh
# Atau langsung di server: bash deploy-demo-ssh.sh
#
# Pertama kali: buat compose + env di server lalu jalankan stack.
# Selanjutnya : pull image baru + restart app saja (DB tidak disentuh).

set -euo pipefail

VPS_HOST="123.176.120.78"
VPS_PORT="1880"
VPS_USER="${VPS_USER:-root}"
VPS_PASS="${VPS_PASS:-P@ssw0rd123\$}"  # override: VPS_PASS=xxx bash scripts/deploy-demo-ssh.sh
STACK_DIR="/opt/stacks/demo-gemas-v2"
IMAGE="ghcr.io/pipi2303/gemas-v2:latest"

SSH="sshpass -p '${VPS_PASS}' ssh -p $VPS_PORT -o StrictHostKeyChecking=no -o PreferredAuthentications=password $VPS_USER@$VPS_HOST"

echo "==> Connecting to $VPS_USER@$VPS_HOST:$VPS_PORT"

eval "$SSH" bash -s << 'REMOTE'
set -euo pipefail

STACK_DIR="/opt/stacks/demo-gemas-v2"
IMAGE="ghcr.io/pipi2303/gemas-v2:latest"

# ── Bootstrap compose + env (hanya pertama kali) ──────────────────────────────
mkdir -p "$STACK_DIR"

if [ ! -f "$STACK_DIR/docker-compose.yml" ]; then
  echo "==> Membuat docker-compose.yml..."
  cat > "$STACK_DIR/docker-compose.yml" << 'COMPOSE'
services:

  demo_gemas_v2_db:
    image: postgres:16-alpine
    container_name: demo_gemas_v2_db
    restart: unless-stopped
    environment:
      POSTGRES_DB: ${POSTGRES_DB}
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    volumes:
      - demo_gemas_v2_postgres_data:/var/lib/postgresql/data
    networks:
      - demo_gemas_v2_net
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-gemas}"]
      interval: 10s
      timeout: 5s
      retries: 5

  demo_gemas_v2:
    image: ghcr.io/pipi2303/gemas-v2:${IMAGE_TAG:-latest}
    pull_policy: if_not_present
    container_name: demo_gemas_v2
    ports:
      - "8096:3000"
    restart: unless-stopped
    environment:
      DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@demo_gemas_v2_db:5432/${POSTGRES_DB}
      JWT_SECRET: ${JWT_SECRET}
      CLIENT_ORIGIN: ${CLIENT_ORIGIN:-http://123.176.120.78:8096}
      NODE_ENV: production
      OTP_PROVIDER: ${OTP_PROVIDER:-disabled}
      CHURCH_NAME: ${CHURCH_NAME:-GEMAS Demo v2}
      CHURCH_SLUG: ${CHURCH_SLUG:-gemas}
    volumes:
      - demo_gemas_v2_backups:/app/backups
    networks:
      - demo_gemas_v2_net
    depends_on:
      demo_gemas_v2_db:
        condition: service_healthy

networks:
  demo_gemas_v2_net:
    driver: bridge

volumes:
  demo_gemas_v2_postgres_data:
  demo_gemas_v2_backups:
COMPOSE
fi

if [ ! -f "$STACK_DIR/.env" ]; then
  echo "==> Membuat .env..."
  cat > "$STACK_DIR/.env" << 'ENV'
POSTGRES_DB=demo_gemas_v2
POSTGRES_USER=demo_gemas_v2
POSTGRES_PASSWORD=af841ad129d0d141b9e0fb7ef2051a61fed333775875599b
JWT_SECRET=hLJ4Pb3hh13LITLvJ8oiIOgy6JC8haemPLlIfRsoC3QdopibV2Gk7btdDfFRSef1
CLIENT_ORIGIN=http://123.176.120.78:8096
IMAGE_TAG=latest
ENV
  chmod 600 "$STACK_DIR/.env"
fi

# ── Pull image terbaru ─────────────────────────────────────────────────────────
echo "==> Pulling $IMAGE ..."
docker pull "$IMAGE"

# ── Restart app saja (DB tidak disentuh) ──────────────────────────────────────
echo "==> Restarting demo_gemas_v2 ..."
cd "$STACK_DIR"
docker compose stop demo_gemas_v2
docker compose rm -f demo_gemas_v2
docker compose up -d demo_gemas_v2

# ── Health check ──────────────────────────────────────────────────────────────
echo "==> Menunggu healthy..."
for i in $(seq 1 24); do
  STATUS=$(docker inspect --format='{{.State.Health.Status}}' demo_gemas_v2 2>/dev/null || echo "starting")
  if [ "$STATUS" = "healthy" ]; then
    echo "==> Healthy setelah $((i * 5)) detik."
    exit 0
  fi
  echo "   ($i/24) $STATUS..."
  sleep 5
done

echo "==> TIMEOUT: container belum healthy setelah 2 menit. Cek: docker logs demo_gemas_v2"
exit 1
REMOTE
