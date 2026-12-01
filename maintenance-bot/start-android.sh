#!/data/data/com.termux/files/usr/bin/bash
# Runs the bot on an Android phone (Termux), keeps it running, and keeps it up to date:
# before every start it pulls the latest code from GitHub and reinstalls dependencies if
# they changed. The bot exits by itself when WhatsApp stays disconnected, so a fix that
# was pushed is picked up without anyone touching the phone.
cd "$(dirname "$0")"
termux-wake-lock 2>/dev/null   # keep running when the screen is off
while true; do
  before=$(git rev-parse HEAD 2>/dev/null)
  git checkout -- package-lock.json 2>/dev/null   # an earlier npm run may have touched it; it must not block the update
  if git pull --ff-only -q 2>/dev/null; then
    after=$(git rev-parse HEAD 2>/dev/null)
    if [ "$before" != "$after" ]; then
      echo "[update] $(git log -1 --format='%h %s' | cut -c1-70)"
      if git diff --name-only "$before" "$after" | grep -q 'package'; then
        echo "[update] installing dependencies…"
        npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 || echo "[update] npm ci failed – starting anyway"
      fi
    fi
  else
    echo "[update] could not check for updates (no internet?) – starting the current version"
  fi
  npm start
  echo "bot stopped – restarting in 10s"
  sleep 10
done
