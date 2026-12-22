FROM restic/restic:0.18.1 AS restic
FROM postgres:16-alpine
COPY --from=restic /usr/bin/restic /usr/local/bin/restic
RUN restic version && pg_verifybackup --version
