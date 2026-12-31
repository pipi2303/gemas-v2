#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
project=gemas-v2-ci-$(openssl rand -hex 5)
dir=.gemas-saas/$project
export GEMAS_HTTPS_PORT=29443 GEMAS_ZONE=demo.gemas-v2.test GEMAS_SINGLE_DOMAIN=1
export GEMAS_APP_IMAGE="${1:?local QA image required}" GEMAS_SAAS_KEYS="$PWD/$dir"
ops=platform/deploy
dc(){ docker compose --env-file /dev/null -p "$project" -f "$ops/compose.yml" -f "$ops/qa-mail/commerce.yml" "$@"; }
mkdir -p .gemas-saas
bash "$ops/setup.sh" "$project"
trap 'dc -f "$ops/qa-mail/mail.yml" down -v' EXIT
dc up --no-build --pull never -d --wait --wait-timeout 180
node "$ops/commercial-qa.mjs" ".gemas-saas/$project"
node "$ops/onboarding-qa.mjs" "$dir" --conversion
# Advance only the disposable Starter fixture beyond the grace period.
dc exec -T db psql -X -v ON_ERROR_STOP=1 -U gemas_bootstrap -d gemas_saas -c \
 "UPDATE tenants SET until=(now() AT TIME ZONE 'Asia/Jakarta')::date-35, grace_until=NULL WHERE slug='qa-starter' AND recurring"
node "$ops/renewal-qa.mjs" "$dir"
mkdir "$dir/test-mail"
cp "$dir/cert.pem" "$dir/key.pem" "$ops/qa-mail/smtp.mjs" "$dir/test-mail/"
dc -f "$ops/qa-mail/mail.yml" up --no-build --pull never -d --no-deps --wait --wait-timeout 120 mailtest gateway
node "$ops/qa-mail/verify.mjs" "$dir" --soc
# Synthetic incident only in the disposable project, no failed login traffic.
dc exec -T db psql -X -v ON_ERROR_STOP=1 -U gemas_bootstrap -d gemas_saas -c \
 "INSERT INTO soc_cases(scope,ip,hits,mail) VALUES ('qa-starter','192.0.2.15',5,'queued')"
for i in {1..50}; do
  if [[ -s "$dir/test-mail/message" ]] && grep -q 'SOC GEMAS v2' "$dir/test-mail/message"; then
    grep -qi '^To: owner@example.test' "$dir/test-mail/message"
    echo 'SOC alert received by isolated owner inbox'
    exit 0
  fi
  sleep 1
done
echo 'SOC test alert missing' >&2
exit 1
