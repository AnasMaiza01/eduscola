#!/usr/bin/env bash
# The off-site backup tests: a throwaway container with its own PostgreSQL and a local
# S3 server. No network, no real R2, no access to this machine's databases.
#   npm run test:offsite-backup            every part: isolation backup outage objects queue repository corruption loss
#   npm run test:offsite-backup -- loss    one part
set -euo pipefail
cd "$(dirname "$0")/../../.."
NODE_DIR=$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")
MINIO=${MINIO_BIN:-$(command -v minio)}
docker build -q -t eduscola-backup-test deploy/backup/test >/dev/null
DUMP=$(ls test-results/db-templates/*.dump 2>/dev/null | head -1 || true)
# Each part has its own container and its own world, so they run side by side.
one() {
  docker run --rm --init --network none --shm-size 256m --user root --entrypoint /bin/sh -e NODE_EXTRA_CA_CERTS=/tls/cert.pem \
    -v "$NODE_DIR:/node:ro" -v "$MINIO:/usr/local/bin/minio:ro" \
    -v "$PWD/deploy:/repo/deploy:ro" -v "$PWD/node_modules:/repo/node_modules:ro" \
    ${DUMP:+-v "$PWD/$DUMP:/template.dump:ro"} \
    eduscola-backup-test -c 'mkdir /tls && openssl req -x509 -newkey rsa:2048 -nodes -keyout /tls/key.pem -out /tls/cert.pem -days 2 \
        -subj /CN=r2.test -addext subjectAltName=DNS:r2.test 2>/dev/null && chmod 644 /tls/cert.pem && exec /node/bin/node /repo/deploy/backup/test/e2e.mjs "$1"' sh "$1"
}
PARTS=("$@")
[ $# -gt 0 ] || PARTS=(isolation backup outage objects queue repository corruption loss)
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
pids=()
for part in "${PARTS[@]}"; do one "$part" >"$OUT/$part" 2>&1 & pids+=($!); done
code=0
for i in "${!PARTS[@]}"; do
  wait "${pids[$i]}" || code=1
  echo "== ${PARTS[$i]}"
  cat "$OUT/${PARTS[$i]}"
done
exit $code
