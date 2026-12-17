#!/usr/bin/env bash
# Windows curl (schannel) cannot check revocation for Caddy's local CA: trust that CA only, skip the revocation lookup.
exec /mingw64/bin/curl --ssl-no-revoke --cacert "<scratch>/compose/caddy-root.crt" "$@"
