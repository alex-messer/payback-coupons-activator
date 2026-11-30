#!/bin/sh
# End-to-end self-check for the retry logic in payback-activate.sh.
# Fakes xvfb-run and curl on PATH, uses a temp HOME and a temp PROJECT with a dummy token: no network, no real run.
# Run: sh scripts/cron/retry.test.sh
WRAPPER="$(dirname "$0")/payback-activate.sh"
FAIL=0
check() { [ "$2" = "$3" ] && echo "ok   $1" || { echo "FAIL $1: expected '$3', got '$2'"; FAIL=1; }; }

# scenario <name> <plan> [<setup>]: plan = one line per attempt, "<exit code> <number of activated coupons>";
# setup runs inside the wrapper state dir before the wrapper starts.
scenario() {
  T=$(mktemp -d)
  mkdir -p "$T/bin" "$T/home" "$T/project"
  printf 'TELEGRAM_BOT_TOKEN=dummy\nTELEGRAM_CHAT_ID=42\n' > "$T/project/.env.local"
  printf '%s\n' "$2" > "$T/plan"
  cat > "$T/bin/xvfb-run" <<EOF
#!/bin/sh
n=\$(( \$(cat "$T/count" 2>/dev/null || echo 0) + 1 )); echo \$n > "$T/count"
set -- \$(sed -n "\${n}p" "$T/plan")
i=0; while [ \$i -lt \$2 ]; do i=\$((i + 1)); echo "Coupon \$i aktiviert (0 übrig): id\$i"; done
[ \$1 -ne 0 ] && echo "Error: Timeout waiting for password step (attempt \$n)"
exit \$1
EOF
  cat > "$T/bin/curl" <<EOF
#!/bin/sh
for a; do case \$a in text=*) printf '%s\n' "\${a#text=}" >> "$T/messages";; esac; done
printf '{"ok":true}\n200'
EOF
  chmod +x "$T/bin/xvfb-run" "$T/bin/curl"
  SD="$T/home/.local/state/payback-activate"
  [ -n "$3" ] && { mkdir -p "$SD" && (cd "$SD" && eval "$3"); }
  HOME="$T/home" PROJECT="$T/project" RETRY_DELAY=0 PATH="$T/bin:$PATH" sh "$WRAPPER"
  RC=$?
  ATTEMPTS=$(cat "$T/count" 2>/dev/null || echo 0)
  MESSAGES=$(cat "$T/messages" 2>/dev/null)
  STATUS=$(cat "$SD/last-run.txt" 2>/dev/null)
  rm -rf "$T"
}

scenario "all fail" "1 0
1 2
1 0
1 0"
check "all fail: 4 attempts" "$ATTEMPTS" "4"
check "all fail: exit 1" "$RC" "1"
check "all fail: one failure message with total and last error" "$MESSAGES" "PAYBACK Coupon-Job: alle 4 Versuche fehlgeschlagen (letzter Exit 1). Bis dahin 2 Coupons aktiviert.
Fehler: Error: Timeout waiting for password step (attempt 4)"
check "all fail: status" "${STATUS#* | }" "fehler: Versuch 4/4, Exit 1, 2 Coupons aktiviert, Bot-Nachricht HTTP 200"

scenario "second succeeds" "1 3
0 5"
check "retry ok: stops after 2 attempts" "$ATTEMPTS" "2"
check "retry ok: exit 0" "$RC" "0"
check "retry ok: success message counts both attempts, no failure message" "$MESSAGES" "8 PAYBACK Coupons wurden aktiviert."
check "retry ok: status" "${STATUS#* | }" "ok: Versuch 2/4, 8 Coupons aktiviert, Bot-Nachricht HTTP 200"

scenario "first ok, nothing to do" "0 0"
check "no coupons: 1 attempt" "$ATTEMPTS" "1"
check "no coupons: no message" "$MESSAGES" ""
check "no coupons: status" "${STATUS#* | }" "ok: Versuch 1/4, keine neuen Coupons aktiviert"

# A late retry ended a few minutes ago, but its attempt started 40 min ago: the hourly run must not be skipped.
scenario "late retry before" "0 0" "touch last-run.txt; touch -d '-40 min' last-attempt"
check "late retry: hourly run starts" "$ATTEMPTS" "1"

# The boot catch-up run started 10 min ago: the next hourly run is skipped.
scenario "recent attempt" "0 0" "touch -d '-10 min' last-attempt"
check "recent attempt: skipped" "$ATTEMPTS" "0"
check "recent attempt: exit 0" "$RC" "0"

exit $FAIL
