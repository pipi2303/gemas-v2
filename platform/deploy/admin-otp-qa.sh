set -euo pipefail
umask 077
project=gemas-v2-ci-$(openssl rand -hex 5)
dir=.gemas-saas/$project
export GEMAS_HTTPS_PORT=29443 GEMAS_ZONE=demo.gemas-v2.test GEMAS_SINGLE_DOMAIN=1 GEMAS_APP_IMAGE=${1:?image} GEMAS_SAAS_KEYS="$PWD/$dir"
ops=platform/deploy
dc(){ docker compose --env-file /dev/null -p "$project" -f "$ops/compose.yml" "$@"; }
mkdir -p .gemas-saas
bash "$ops/setup.sh" "$project"
trap 'dc -f "$ops/qa-mail/mail.yml" down -v >/dev/null' EXIT
dc up --no-build -d --wait --wait-timeout 180
node "$ops/pilot.mjs" --qa-drill "$dir"
mkdir "$dir/test-mail"
cp "$dir/cert.pem" "$dir/key.pem" "$ops/qa-mail/smtp.mjs" "$dir/test-mail/"
dc -f "$ops/qa-mail/mail.yml" up --no-build --pull never -d --no-deps --wait --wait-timeout 120 mailtest gateway
node "$ops/qa-mail/admin-otp.mjs" "$dir"
