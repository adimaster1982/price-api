#!/data/data/com.termux/files/usr/bin/bash
# Dashboard users (stored in .env as DASHBOARD_USERS=name:password,...).
#   ./users.sh list
#   ./users.sh add <name> <password>     (latin letters/digits, no spaces or ':' ',')
#   ./users.sh remove <name>
# Restart the bot afterwards (CTRL+C, then ./start-android.sh).
cd "$(dirname "$0")"
[ -f .env ] || touch .env
grep -q '^DASHBOARD_USERS=' .env || echo 'DASHBOARD_USERS=' >> .env
current=$(grep '^DASHBOARD_USERS=' .env | head -1 | cut -d= -f2- | sed 's/[[:space:]]*#.*$//' | tr -d ' ')
save() { sed -i "s|^DASHBOARD_USERS=.*|DASHBOARD_USERS=$1|" .env; }

case "$1" in
  list)
    echo "admin (DASHBOARD_PASS)"
    echo "$current" | tr ',' '\n' | grep ':' | cut -d: -f1
    ;;
  add)
    name="$2"; pass="$3"
    if ! [[ "$name" =~ ^[A-Za-z0-9._-]+$ && "$pass" =~ ^[A-Za-z0-9._-]{4,}$ ]]; then
      echo "usage: ./users.sh add <name> <password>  (latin letters/digits, password 4+ chars)"; exit 1
    fi
    rest=$(echo "$current" | tr ',' '\n' | grep ':' | grep -v "^$name:" | paste -sd, -)
    save "${rest:+$rest,}$name:$pass"
    echo "✅ $name added – restart the bot to apply"
    ;;
  remove)
    rest=$(echo "$current" | tr ',' '\n' | grep ':' | grep -v "^$2:" | paste -sd, -)
    save "$rest"
    echo "✅ $2 removed – restart the bot to apply"
    ;;
  *) sed -n '2,7p' "$0" ;;
esac
