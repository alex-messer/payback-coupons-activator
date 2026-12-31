#!/bin/sh
# Self-check for send_telegram in payback-activate.sh. Stubs curl and read_env, so no network and no secrets.
# Run: sh scripts/cron/send_telegram.test.sh
WRAPPER="$(dirname "$0")/payback-activate.sh"
eval "$(sed -n '/^send_telegram()/,/^}/p' "$WRAPPER")"

read_env() { echo "TEST_TOKEN"; }
ARGS_FILE=$(mktemp)
STDIN_FILE=$(mktemp)
curl() { printf '%s\n' "$@" > "$ARGS_FILE"; cat > "$STDIN_FILE"; printf '%s\n%s' "$FAKE_BODY" "$FAKE_CODE"; }

FAIL=0
check() { [ "$2" = "$3" ] && echo "ok   $1" || { echo "FAIL $1: expected '$3', got '$2'"; FAIL=1; }; }

FAKE_BODY='{"ok":true,"result":{}}' FAKE_CODE=200
check "success prints only 200" "$(send_telegram 1 hi)" "200"

FAKE_BODY='{"ok":false,"error_code":400,"description":"Bad Request: chat not found"}' FAKE_CODE=400
check "error adds description" "$(send_telegram -100 "a b")" "400 (Bad Request: chat not found)"
check "text with space stays one arg" "$(grep -cx 'text=a b' "$ARGS_FILE")" "1"
check "token is not in the arguments" "$(grep -c TEST_TOKEN "$ARGS_FILE")" "0"
check "url with token comes via stdin" "$(cat "$STDIN_FILE")" 'url = "https://api.telegram.org/botTEST_TOKEN/sendMessage"'

FAKE_BODY='' FAKE_CODE=000
check "network error without body" "$(send_telegram 1 hi)" "000"

rm -f "$ARGS_FILE" "$STDIN_FILE"
exit $FAIL
