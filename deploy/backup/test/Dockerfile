# PostgreSQL 16 with pgBackRest from apt.postgresql.org, for the backup tests only.
FROM postgres:16
RUN apt-get update && apt-get install -y --no-install-recommends pgbackrest openssl ca-certificates gnupg systemd systemd-sysv && rm -rf /var/lib/apt/lists/*
