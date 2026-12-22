# Invoked only by the host-side controller. The web process has no Docker socket.
ledger(){
  dc exec -T db psql -X -Atq -v ON_ERROR_STOP=1 -U gemas_bootstrap -d gemas_saas \
    -v image="${candidate#gemas-v2-saas:}" -v kind="$kind" -v release="${release:-0}" \
    -v revision="${revision:-}" -v run="${GITHUB_RUN_ID:-}" -v result="${outcome:-failed}" -v previous="${sourceImage:-}" \
    -c 'SET ROLE gemas_runtime' -f -
}
propose(){
  revision=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$candidate")
  if [[ ! $revision =~ ^[0-9a-f]{40}$ ]]; then revision=; fi
  sourceImage=$(docker inspect -f '{{.Image}}' "$(dc ps -q gateway)")
  ledger <<'SQL'
INSERT INTO platform_releases(image,kind,revision,run,previous)
VALUES(:'image',:'kind',nullif(:'revision',''),nullif(:'run',''),:'previous') ON CONFLICT DO NOTHING;
SELECT id,state FROM platform_releases WHERE image=:'image' AND kind=:'kind' ORDER BY id DESC LIMIT 1;
SQL
}
claim(){
  release=$(ledger <<'SQL'
UPDATE platform_releases SET state='running',started=now()
WHERE image=:'image' AND kind=:'kind' AND state='approved' AND previous=:'previous'
 AND decided>now()-interval '24 hours' RETURNING id;
SQL
)
  [[ $release =~ ^[1-9][0-9]*$ ]] || { echo 'Persetujuan owner untuk image dan versi asal ini diperlukan.' >&2; return 1; }
}
finishRelease(){
  ledger <<'SQL'
UPDATE platform_releases SET state=:'result',finished=now() WHERE id=:'release' AND state='running';
SQL
  release=
}
