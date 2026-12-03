#!/bin/bash
# One-command installer (and updater) for the WhatsApp bot on a Mac.
# Run it again any time to update to the latest version.
#
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/ilaid/Ilai-pop/claude/blissful-cannon-ng7jc8/whatsapp-bot/install.sh)"
set -e

REPO="https://github.com/ilaid/Ilai-pop.git"
BRANCH="claude/blissful-cannon-ng7jc8"
DIR="$HOME/Ilai-pop"
BOT="$DIR/whatsapp-bot"

say() { printf "\n\033[1;32m==> %s\033[0m\n" "$1"; }
fail() { printf "\n\033[1;31m✗ %s\033[0m\n" "$1"; exit 1; }

[ "$(uname)" = "Darwin" ] || fail "הסקריפט הזה מיועד ל-Mac בלבד."

# 1. Homebrew
if ! command -v brew >/dev/null 2>&1 && [ ! -x /opt/homebrew/bin/brew ] && [ ! -x /usr/local/bin/brew ]; then
  say "מתקין Homebrew (יבקש את סיסמת המחשב; בזמן ההקלדה לא רואים כלום, זה תקין)"
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
fi
if [ -x /opt/homebrew/bin/brew ]; then eval "$(/opt/homebrew/bin/brew shellenv)"; else eval "$(/usr/local/bin/brew shellenv)"; fi
BREW_BIN="$(brew --prefix)/bin"
export PATH="$BREW_BIN:$PATH" # use Homebrew's node even if an older one is installed

# 2. Node, git, Chrome
say "מתקין Node.js ו-git"
brew list node >/dev/null 2>&1 || brew install node
brew list git >/dev/null 2>&1 || brew install git
if [ ! -d "/Applications/Google Chrome.app" ]; then
  say "מתקין Google Chrome (הבוט משתמש בו בשביל וואטסאפ)"
  brew install --cask google-chrome
fi

# 3. The bot itself
if [ -d "$DIR/.git" ]; then
  say "מעדכן את הבוט לגרסה האחרונה"
  git -C "$DIR" pull --ff-only || fail "העדכון נכשל. אם שינית קבצים בעצמך, הרץ: cd $DIR && git stash ואז את הסקריפט שוב."
else
  say "מוריד את הבוט ל-$DIR"
  git clone -b "$BRANCH" "$REPO" "$DIR"
fi
cd "$BOT"
say "מתקין ספריות (דקה-שתיים)"
"$BREW_BIN/npm" install --no-audit --no-fund

# 4. Claude API key
if [ ! -f .env ] || grep -q "sk-ant-\.\.\." .env; then
  echo
  echo "צריך מפתח API של Claude (מתחיל ב-sk-ant-)."
  echo "יוצרים אותו ב-https://console.anthropic.com ← API Keys ← Create Key"
  echo "הדבק אותו כאן ולחץ Enter (המפתח לא יוצג על המסך):"
  read -rs KEY
  KEY="$(echo "$KEY" | tr -d '[:space:]')"
  case "$KEY" in sk-ant-*) ;; *) fail "זה לא נראה כמו מפתח (צריך להתחיל ב-sk-ant-). הרץ את הסקריפט שוב." ;; esac
  printf "ANTHROPIC_API_KEY=%s\n" "$KEY" > .env
  chmod 600 .env
  echo "✓ המפתח נשמר בקובץ .env במחשב שלך בלבד."
fi

# 5. Keep it running (pm2 restarts it if it crashes and starts it after a reboot)
if ! command -v pm2 >/dev/null 2>&1; then
  say "מתקין pm2"
  "$BREW_BIN/npm" install -g pm2
fi
if pm2 describe wa-bot >/dev/null 2>&1; then
  say "מפעיל את הבוט מחדש"
  pm2 restart wa-bot
else
  say "מפעיל את הבוט"
  pm2 start "caffeinate -is node src/index.js" --name wa-bot
  pm2 save
  say "מגדיר הפעלה אוטומטית אחרי הדלקת המחשב (יבקש סיסמה)"
  STARTUP_CMD="$(pm2 startup 2>/dev/null | grep -E '^[[:space:]]*sudo ' | tail -1 || true)"
  if [ -n "$STARTUP_CMD" ]; then eval "$STARTUP_CMD"; pm2 save; else echo "(דילגתי. אפשר להריץ אחר כך: pm2 startup)"; fi
fi

cat <<'EOF'

========================================================================
 כמעט סיימנו!

 אם זו הפעם הראשונה, יופיע עכשיו ברקוד (QR).
 בטלפון: וואטסאפ ← הגדרות ← מכשירים מקושרים ← קישור מכשיר, וסורקים.

 אחרי כמה שניות תקבל בצ'אט "הודעה לעצמי" הודעה מהבוט,
 והוא ישאל אותך כמה שאלות (עיר, סניפים, קבוצת קניות).
 עונים שם, בוואטסאפ.

 כשמופיע "הבוט פועל" אפשר לסגור את החלון הזה (Ctrl+C). הבוט ימשיך לרוץ.
========================================================================

EOF
sleep 3
pm2 logs wa-bot --lines 40
