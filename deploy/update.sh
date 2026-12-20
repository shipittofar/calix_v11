#!/usr/bin/env bash
# Updates the CALIX website to the latest commit on GitHub main (docs/admin-panel-runbook.md §6).
#
#   bash ~/calix-update.sh            update to the latest main
#   bash ~/calix-update.sh rollback   go back to the release that ran before the last update
#
# Run as the service user (calix), never as root: PM2 and the site belong to that user.
#
# What an update does, without touching the running site until the last step:
#   1. finds the release PM2 runs now (for example /srv/calix/releases/2026-11-16-git);
#   2. copies it to a new folder next to it (releases/YYYY-MM-DD-HHMM), git history and
#      node_modules included, and pulls the latest main there;
#   3. installs dependencies (npm ci) and builds with the production environment file, so
#      NOINDEX, SITE_URL, SETTINGS_DIR and the verification codes are baked in as at runtime;
#   4. restarts PM2 from the new folder (a few seconds offline) and checks the site answers;
#   5. if it doesn't, starts the previous release again on its own and says so.
# Old releases are kept for rollback; the script lists them so they can be removed by hand.
#
# Settings (environment variables, all optional):
#   CALIX_ENV_FILE   production environment file (default /etc/calix/calix.env)
#   CALIX_APP_NAME   PM2 app name (default calix)
#   CALIX_BRANCH     branch to deploy (default main)
#
# Each run also copies this script to ~/calix-update.sh, so the newest version is used next time.
set -euo pipefail

ENV_FILE="${CALIX_ENV_FILE:-/etc/calix/calix.env}"
APP="${CALIX_APP_NAME:-calix}"
BRANCH="${CALIX_BRANCH:-main}"

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mStopped: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || fail "run this as the service user, not root:  sudo -iu calix  then  bash ~/calix-update.sh"
command -v pm2 >/dev/null || fail "pm2 not found for user $(whoami). Run as the user that runs the site (calix)."
command -v node >/dev/null || fail "node not found."
[ -r "$ENV_FILE" ] || fail "can't read $ENV_FILE (set CALIX_ENV_FILE if it lives elsewhere)."

# One run at a time.
exec 9>"${TMPDIR:-/tmp}/calix-update.$(id -u).lock"
flock -n 9 || fail "another update is already running."

# The running app: folder and port, read from PM2.
app_info() {
  pm2 jlist 2>/dev/null | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      // PM2 may print notices before the JSON.
      const json = s.slice(Math.max(0, s.indexOf("[")));
      const app = JSON.parse(json || "[]").find((p) => p.name === process.argv[1]);
      if (!app) process.exit(3);
      const args = [].concat(app.pm2_env.args || []);
      const i = args.indexOf("--port");
      console.log(`${app.pm2_env.pm_cwd}\t${i >= 0 ? args[i + 1] : "3000"}\t${app.pm2_env.status}`);
    });' "$APP"
}

start_from() { # folder port
  pm2 delete "$APP" >/dev/null 2>&1 || true
  (cd "$1" && CALIX_ENV_FILE="$ENV_FILE" CALIX_PORT="$2" CALIX_APP_NAME="$APP" pm2 start deploy/ecosystem.config.cjs >/dev/null)
  pm2 save >/dev/null
}

healthy() { # port: robots.txt answers 200 within about 60 s
  node -e '
    const url = `http://127.0.0.1:${process.argv[1]}/robots.txt`;
    const end = Date.now() + 60000;
    (async function poll() {
      try { const r = await fetch(url); if (r.status === 200) process.exit(0); } catch {}
      if (Date.now() > end) process.exit(1);
      setTimeout(poll, 2000);
    })();' "$1"
}

info="$(app_info)" || fail "PM2 has no app named '$APP' for user $(whoami). Is the site running as this user?"
IFS=$'\t' read -r CURRENT PORT STATUS <<<"$info"
RELEASES="$(dirname "$CURRENT")"
PREV_FILE="$RELEASES/.previous"

if [ "${1:-}" = "rollback" ]; then
  [ -s "$PREV_FILE" ] || fail "no previous release recorded in $PREV_FILE."
  PREV="$(cat "$PREV_FILE")"
  [ -d "$PREV" ] || fail "the previous release $PREV no longer exists."
  say "Rolling back: $CURRENT -> $PREV"
  start_from "$PREV" "$PORT"
  healthy "$PORT" || fail "the previous release did not answer on port $PORT either. See: pm2 logs $APP --lines 100"
  echo "$CURRENT" >"$PREV_FILE"
  say "Done. The site runs from $PREV. (Running rollback again returns to $CURRENT.)"
  exit 0
fi
[ -z "${1:-}" ] || fail "unknown option '$1'. Use no option to update, or 'rollback'."

say "Running now: $CURRENT (port $PORT, $STATUS)"
git -C "$CURRENT" rev-parse --git-dir >/dev/null 2>&1 || fail "$CURRENT is not a git checkout; this script needs one."

git -C "$CURRENT" fetch --quiet origin "$BRANCH" || fail "git fetch failed (network, or GitHub access for this user)."
HAVE="$(git -C "$CURRENT" rev-parse HEAD)"
WANT="$(git -C "$CURRENT" rev-parse "origin/$BRANCH")"
if [ "$HAVE" = "$WANT" ]; then
  say "Already up to date ($(git -C "$CURRENT" log -1 --format='%h %s' HEAD)). Nothing to do."
  exit 0
fi
echo "New commits:"
git -C "$CURRENT" log --oneline "$HAVE..$WANT" | sed 's/^/  /'

NEW="$RELEASES/$(date +%Y-%m-%d-%H%M)"
[ ! -e "$NEW" ] || fail "$NEW already exists. Wait a minute and run again, or remove it if it is a leftover."

say "Copying the release to $NEW"
cp -a "$CURRENT" "$NEW"
cleanup() {
  [ "${KEEP_NEW:-}" = 1 ] && return
  echo "Removing the unfinished $NEW"
  rm -rf -- "$NEW"
  printf '\n\033[1;31mStopped: the update did not finish (see the error above). The site was not changed and still runs from %s.\033[0m\n' "$CURRENT" >&2
}
trap cleanup EXIT

say "Updating the code"
[ -z "$(git -C "$NEW" status --porcelain --untracked-files=no)" ] || fail "the running release has local code changes; they would be lost. Check: git -C $CURRENT status"
git -C "$NEW" checkout --quiet "$BRANCH"
git -C "$NEW" merge --ff-only --quiet "origin/$BRANCH" || fail "can't fast-forward to origin/$BRANCH."

say "Installing dependencies (npm ci)"
(cd "$NEW" && npm ci --no-audit --no-fund)

say "Building (the site keeps running meanwhile)"
# Node loads the env file, then runs next build as a child that inherits the variables. Running
# `node --env-file=… next build` directly fails: Next passes the flag on to its build workers through
# NODE_OPTIONS, where Node refuses it.
build_with_env() {
  node --env-file="$ENV_FILE" -e '
    const { spawnSync } = require("node:child_process");
    const r = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { stdio: "inherit" });
    process.exit(r.status ?? 1);'
}
(cd "$NEW" && build_with_env)

say "Switching PM2 to the new release"
start_from "$NEW" "$PORT"
if ! healthy "$PORT"; then
  echo "The new release did not answer on port $PORT. Starting the previous one again."
  start_from "$CURRENT" "$PORT"
  healthy "$PORT" && echo "The previous release is running again." || echo "The previous release did not answer either: pm2 logs $APP --lines 100"
  KEEP_NEW=1 # kept so its logs and build can be inspected
  fail "update failed; the site runs from $CURRENT. The failed release is kept at $NEW."
fi

KEEP_NEW=1
echo "$CURRENT" >"$PREV_FILE"
cp "$NEW/deploy/update.sh" "$HOME/calix-update.sh" 2>/dev/null || true
say "Done. The site runs from $NEW ($(git -C "$NEW" log -1 --format='%h %s'))."
echo "Open Admin > System status to confirm the build ID. To undo: bash ~/calix-update.sh rollback"
echo
echo "Releases on disk (keep at least the previous one for rollback):"
du -sh "$RELEASES"/*/ 2>/dev/null | sed 's/^/  /'
