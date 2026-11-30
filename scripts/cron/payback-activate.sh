#!/bin/sh
# Cron-Wrapper fuer den PayBack-Coupon-Job.
# - Bis zu 3 Wiederholungen mit 15 min Pause, wenn ein Lauf fehlschlaegt.
# - Telegram an den Activator-Bot (privater Chat): bei Erfolg mit neuen Coupons "<N> PAYBACK Coupons wurden aktiviert.",
#   und erst wenn alle Versuche fehlschlagen eine Fehlermeldung.
# - Status jedes Laufs in ~/.local/state/payback-activate/last-run.txt

STATE_DIR="$HOME/.local/state/payback-activate"
STATUS="$STATE_DIR/last-run.txt"
mkdir -p "$STATE_DIR"

# Nie zwei Laeufe gleichzeitig, und kein Lauf kurz nach dem letzten (PayBack-Bot-Erkennung bei schnellen Logins).
exec 9>"$STATE_DIR/lock"
flock -n 9 || exit 0
# 30 min ab dem Start des letzten Versuchs: stuendliche Laeufe gehen durch, auch nach einem spaeten Retry;
# ein Lauf kurz nach dem Boot-Nachhol-Lauf nicht.
LAST_ATTEMPT="$STATE_DIR/last-attempt"
[ -n "$(find "$LAST_ATTEMPT" -mmin -30 2>/dev/null)" ] && exit 0

TS=$(date '+%F %T')
# PROJECT und RETRY_DELAY sind nur fuer den Test ueberschreibbar.
PROJECT=${PROJECT:-/mnt/c/www/payback-coupons-activator}
MAX_ATTEMPTS=4                     # 1 Lauf + 3 Wiederholungen
RETRY_DELAY=${RETRY_DELAY:-900}    # 15 min Pause: schnelle Re-Logins loesen haertere PayBack-Bot-Pruefungen aus

# Liest Token/Chat-ID aus .env.local (nur im Projekt, nie ausgegeben).
read_env() { grep "^$1=" "$PROJECT/.env.local" | cut -d= -f2- | tr -d '"'; }

# send_telegram <chat_id> <text> -> echo HTTP code, bei Fehler mit Telegram-description: "400 (Bad Request: ...)"
send_telegram() {
  TOKEN=$(read_env TELEGRAM_BOT_TOKEN)
  R=$(curl -s -w '\n%{http_code}' -X POST "https://api.telegram.org/bot${TOKEN}/sendMessage" \
    --data-urlencode "chat_id=$1" --data-urlencode "text=$2")
  CODE=$(printf '%s\n' "$R" | tail -n1)
  [ "$CODE" = "200" ] && { echo 200; return; }
  DESC=$(printf '%s\n' "$R" | grep -o '"description":"[^"]*"' | cut -d'"' -f4)
  echo "$CODE${DESC:+ ($DESC)}"
}

cd "$PROJECT" || { echo "$TS | fehler: Projektpfad nicht erreichbar" > "$STATUS"; exit 1; }

# Bis zu MAX_ATTEMPTS Versuche. OUT_ALL sammelt die Ausgabe aller Versuche,
# denn auch ein abgebrochener Versuch kann schon Coupons aktiviert haben.
ATTEMPT=0
OUT_ALL=""
while :; do
  ATTEMPT=$((ATTEMPT + 1))
  touch "$LAST_ATTEMPT"
  OUT=$(xvfb-run -a npm run activatePaybackCoupons 2>&1)
  RC=$?
  OUT_ALL="$OUT_ALL
$OUT"
  if [ "$RC" -eq 0 ] || [ "$ATTEMPT" -ge "$MAX_ATTEMPTS" ]; then break; fi
  sleep "$RETRY_DELAY"
done

N=$(printf '%s\n' "$OUT_ALL" | grep -cE '^Coupon [0-9]+ aktiviert')
TRY="Versuch $ATTEMPT/$MAX_ATTEMPTS"
CHAT_ID=$(read_env TELEGRAM_CHAT_ID)

if [ "$RC" -ne 0 ]; then
  ERR=$(printf '%s\n' "$OUT" | grep -E 'Error' | tail -n1 | cut -c1-300)
  MSG="PAYBACK Coupon-Job: alle $MAX_ATTEMPTS Versuche fehlgeschlagen (letzter Exit $RC)."
  [ "$N" -gt 0 ] && MSG="$MSG Bis dahin $N Coupons aktiviert."
  [ -n "$ERR" ] && MSG="$MSG
Fehler: $ERR"
  BOT_CODE=$(send_telegram "$CHAT_ID" "$MSG")
  echo "$TS | fehler: $TRY, Exit $RC, $N Coupons aktiviert, Bot-Nachricht HTTP $BOT_CODE" > "$STATUS"
  exit 1
fi

if [ "$N" -eq 0 ]; then
  echo "$TS | ok: $TRY, keine neuen Coupons aktiviert" > "$STATUS"
  exit 0
fi

BOT_CODE=$(send_telegram "$CHAT_ID" "${N} PAYBACK Coupons wurden aktiviert.")
echo "$TS | ok: $TRY, $N Coupons aktiviert, Bot-Nachricht HTTP $BOT_CODE" > "$STATUS"
[ "$BOT_CODE" = "200" ] || exit 1
