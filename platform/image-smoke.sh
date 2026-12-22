#!/usr/bin/env bash
set -euo pipefail
project="gemas-v2-smoke-$(openssl rand -hex 6)"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export JWT_SECRET="$(openssl rand -hex 32)"
compose() {
  docker compose -p "$project" -f - "$@" <<'YAML'
services:
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?}
      POSTGRES_DB: gemas_smoke
    tmpfs:
      - /var/lib/postgresql/data
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "postgres", "-d", "gemas_smoke"]
      interval: 2s
      retries: 20
  web:
    image: gemas-v2-readiness:local
    init: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    depends_on:
      db:
        condition: service_healthy
    environment:
      DATABASE_URL: postgresql://postgres:${POSTGRES_PASSWORD:?}@db:5432/gemas_smoke
      JWT_SECRET: ${JWT_SECRET:?}
      CLIENT_ORIGIN: https://smoke.gemas-v2.test
      FINANCE_ORG_ID: gemas-v2-smoke
      CHURCH_SLUG: gemas-v2-smoke
      OTP_PROVIDER: disabled
    healthcheck:
      interval: 3s
      timeout: 3s
      retries: 12
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:3000/api/health"]
networks:
  default:
    internal: true
YAML
}
trap 'compose down -v' EXIT
compose up --wait --wait-timeout 75 --pull never
compose exec -T web node -e "
 const assert=require('node:assert/strict')
 assert.notEqual(process.getuid(),0)
 const base='http://127.0.0.1:3000'
 ;(async()=>{
   const health=await (await fetch(base+'/api/health')).json()
   assert.equal(health.database,'connected')
   for(const route of ['/','/jemaat/']){
     const res=await fetch(base+route)
     assert.equal(res.status,200)
     assert.match(await res.text(),/<html/i)
   }
   console.log('Docker smoke OK · PostgreSQL, staff, jemaat')
 })()"
