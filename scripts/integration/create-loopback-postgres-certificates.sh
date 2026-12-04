#!/usr/bin/env bash
# Create a one-day CA and an IP-validated TLS certificate for the disposable
# PostgreSQL browser fixture. The caller owns and removes the output directory.
set -euo pipefail
umask 077
destination=${1:?Supply an empty directory for the disposable database certificates}
test -d "$destination"
cd "$destination"
test -z "$(ls -A)"
trap 'rm -f ca.key server.csr ca.srl server-extensions.cnf' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 1 -subj '/CN=Alpha isolated database test CA' \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -keyout ca.key -out ca.crt >/dev/null 2>&1
openssl req -new -newkey rsa:2048 -nodes -sha256 -subj '/CN=127.0.0.1' \
  -keyout server.key -out server.csr >/dev/null 2>&1
cat > server-extensions.cnf <<'CONF'
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:127.0.0.1,DNS:localhost
CONF
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -sha256 -days 1 \
  -extfile server-extensions.cnf -out server.crt >/dev/null 2>&1
openssl verify -CAfile ca.crt -purpose sslserver -verify_ip 127.0.0.1 server.crt
