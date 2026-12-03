#!/usr/bin/env bash
# Smoke test against the RUNNING Docker stack, over real HTTP: nginx, session cookies, CSRF,
# Redis, MySQL. Complements the PHPUnit suite, which runs in-process.
#
#   docker compose up -d        # and wait until it is healthy
#   ./scripts/smoke-test.sh
#
# Needs only bash and curl. Uses the seed accounts. Writes one interaction to the demo data.
set -uo pipefail

BASE="${BASE:-http://localhost:8080}"
ORIGIN="${ORIGIN:-http://localhost:5173}"   # must be listed in SANCTUM_STATEFUL_DOMAINS
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILED=0

pass() { printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s\n' "$1"; FAILED=1; }

# call <jar> <METHOD> <path> [json-body] [extra header]  -> prints the HTTP status; body in $WORK/body
call() {
  local jar="$1" method="$2" path="$3" body="${4:-}" extra="${5:-}" raw token
  raw="$(awk '$6 == "XSRF-TOKEN" { print $7 }' "$jar" 2>/dev/null | tail -1)"
  token="$(printf '%b' "${raw//%/\\x}")"   # the cookie is URL-encoded; the header must not be
  curl -s --connect-timeout 5 --max-time 20 -o "$WORK/body" -D "$WORK/headers" -w '%{http_code}' -X "$method" \
    -b "$jar" -c "$jar" -H "Origin: $ORIGIN" -H "Referer: $ORIGIN/" \
    -H 'Accept: application/json' -H 'Content-Type: application/json' \
    ${token:+-H "X-XSRF-TOKEN: $token"} ${extra:+-H "$extra"} \
    ${body:+--data "$body"} "$BASE$path"
}

login() {  # login <jar> <email>
  curl -s --connect-timeout 5 --max-time 20 -o /dev/null -b "$1" -c "$1" -H "Origin: $ORIGIN" -H "Referer: $ORIGIN/" "$BASE/sanctum/csrf-cookie"
  call "$1" POST /api/auth/login "{\"email\":\"$2\",\"password\":\"password\"}"
}

first_id() { sed -n 's/^{"data":\[{"id":\([0-9]*\).*/\1/p' "$WORK/body"; }
data_id() { sed -n 's/^{"data":{"id":\([0-9]*\).*/\1/p' "$WORK/body"; }
expect() { [ "$1" = "$2" ] && pass "$3 ($1)" || fail "$3: expected $2, got $1 $(head -c 200 "$WORK/body")"; }

echo "Smoke test against $BASE"
AGENT="$WORK/agent" LEAD="$WORK/lead"

expect "$(login "$LEAD" lead@example.com)" 200 "team lead signs in"
call "$LEAD" GET '/api/contacts?agent_id=unassigned&per_page=1' >/dev/null
FOREIGN="$(first_id)"   # unassigned: visible to team leads only
[ -n "$FOREIGN" ] || { echo "Could not find an unassigned contact (is the demo data seeded?)"; exit 1; }

expect "$(login "$AGENT" agent@example.com)" 200 "agent signs in"
expect "$(call "$AGENT" GET /api/auth/me)" 200 "session identifies the agent"
expect "$(call "$AGENT" GET '/api/contacts?per_page=5')" 200 "agent lists contacts"
OWN="$(first_id)"
[ -n "$OWN" ] || { echo "The agent has no contacts (is the demo data seeded?)"; exit 1; }

KEY="$(cat /proc/sys/kernel/random/uuid 2>/dev/null || uuidgen)"
NOTE="{\"type\":\"phone\",\"note\":\"Smoke test call $KEY\"}"   # unique, so copies can be counted
expect "$(call "$AGENT" POST "/api/contacts/$OWN/interactions" "$NOTE" "Idempotency-Key: $KEY")" 201 "interaction created"
FIRST="$(data_id)"
expect "$(call "$AGENT" POST "/api/contacts/$OWN/interactions" "$NOTE" "Idempotency-Key: $KEY")" 200 "same key replayed"
grep -qi '^idempotent-replayed: true' "$WORK/headers" && pass "Idempotent-Replayed header" || fail "Idempotent-Replayed header missing"
[ -n "$FIRST" ] && [ "$(data_id)" = "$FIRST" ] && pass "replay returns the original interaction (id $FIRST)" || fail "replay returned a different interaction"
expect "$(call "$AGENT" GET "/api/contacts/$OWN/interactions?per_page=100")" 200 "timeline loads"
COPIES="$(grep -o "Smoke test call $KEY" "$WORK/body" | wc -l)"
[ "$COPIES" = 1 ] && pass "exactly one interaction with that note in the timeline" || fail "expected 1 interaction with the note, found $COPIES"
expect "$(call "$AGENT" POST "/api/contacts/$OWN/interactions" '{"type":"phone","note":"different"}' "Idempotency-Key: $KEY")" 422 "same key, different request refused"

expect "$(call "$AGENT" GET "/api/contacts/$FOREIGN")" 404 "agent cannot read a contact that is not theirs"
expect "$(call "$AGENT" PATCH "/api/contacts/$FOREIGN" '{"version":1,"name":"x"}')" 404 "agent cannot edit it either"
expect "$(call "$AGENT" PUT "/api/contacts/$OWN/assignment" '{"agent_id":null,"version":1}')" 403 "agent cannot reassign"
expect "$(call "$AGENT" DELETE "/api/contacts/$OWN")" 403 "agent cannot archive"
expect "$(call "$AGENT" PATCH "/api/contacts/$OWN" '{"version":1,"company":"x"}' "X-Expected-User: 999999")" 409 "write for a user who is not the session's user refused"

expect "$(curl -s --connect-timeout 5 --max-time 20 -o /dev/null -w '%{http_code}' -X POST -b "$AGENT" -H "Origin: $ORIGIN" -H "Referer: $ORIGIN/" \
  -H 'Accept: application/json' -H 'Content-Type: application/json' --data '{}' "$BASE/api/auth/logout")" 419 "write without CSRF token refused"

expect "$(call "$AGENT" POST /api/auth/logout)" 204 "agent signs out"
expect "$(call "$AGENT" GET /api/auth/me)" 401 "old session no longer works"

[ "$FAILED" = 0 ] && echo "All checks passed." || { echo "Some checks FAILED."; exit 1; }
