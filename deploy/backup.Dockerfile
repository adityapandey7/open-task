# The "backup" service of deploy/compose.yml (E11 S95): PostgreSQL's own tools and
# restic. The version of postgres must be the one the database runs.
FROM restic/restic:0.20.0 AS restic

FROM postgres:18
COPY --from=restic /usr/bin/restic /usr/local/bin/restic
# For https; the postgres image has none.
COPY --from=restic /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --chmod=755 deploy/backup.sh /usr/local/bin/backup
# The first container that uses the new volume decides its owner, and this one can
# be first. 1000 is "node", as whom the app writes its files.
RUN mkdir -p /data/files && chown -R 1000:1000 /data/files && install -d -m 700 /backup
ENTRYPOINT ["backup"]
CMD ["schedule"]
