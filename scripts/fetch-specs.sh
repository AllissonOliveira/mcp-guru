#!/usr/bin/env bash
# Downloads the official Guru OpenAPI specs into spec/.
#
# NEVER call this at server boot: the client kills servers that take >30s to start, and
# fetching specs at runtime would also let a Guru redeploy silently change our tool
# surface. The snapshot in spec/ is committed on purpose — `--check` turns an upstream
# API change into a reviewable diff instead of a surprise in production.
set -euo pipefail

BASE="https://api.docs.digitalmanager.guru/openapi/referencia-api"
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/spec"
CHECK=false
[[ "${1:-}" == "--check" ]] && CHECK=true

# Resource -> path under $BASE. traffic-cost is nested; the rest are flat.
SPECS=(
  "transactions:transactions"
  "subscriptions:subscriptions"
  "products:products"
  "contacts:contacts"
  "coupons:coupons"
  "blocklists:blocklists"
  "users:users"
  "webhooks:webhooks"
  "affiliations:affiliations"
  "trackings-traffic-cost:trackings/traffic-cost"
)

mkdir -p "$DIR"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

drift=0
for entry in "${SPECS[@]}"; do
  name="${entry%%:*}"
  path="${entry#*:}"
  curl -fsSL "$BASE/${path}.yaml" -o "$tmp/$name.yaml"

  # The docs site is a SPA that serves index.html for unknown paths with a 200,
  # so a successful curl is not proof we got a spec.
  if ! head -c 40 "$tmp/$name.yaml" | grep -q "openapi"; then
    echo "ERROR: $name.yaml is not an OpenAPI document (SPA fallback?)" >&2
    exit 1
  fi

  if $CHECK; then
    if [[ -f "$DIR/$name.yaml" ]] && ! diff -q "$DIR/$name.yaml" "$tmp/$name.yaml" >/dev/null; then
      echo "DRIFT: $name.yaml changed upstream"
      diff -u "$DIR/$name.yaml" "$tmp/$name.yaml" | head -40 || true
      drift=1
    fi
  else
    cp "$tmp/$name.yaml" "$DIR/$name.yaml"
    echo "fetched $name.yaml"
  fi
done

if $CHECK; then
  [[ $drift -eq 0 ]] && echo "No drift: local specs match upstream."
  exit $drift
fi
