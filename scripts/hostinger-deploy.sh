#!/usr/bin/env bash
set -Eeuo pipefail

APP_PATH="${HOSTINGER_APP_PATH:-$(pwd)}"
DEPLOY_ARCHIVE="${HOSTINGER_DEPLOY_ARCHIVE:-$APP_PATH/release.tar.gz}"
NODE_BIN_DIR="${HOSTINGER_NODE_BIN:-/home/saytwist/.nvm/versions/node/v24.20.0/bin}"
PM2_PROCESS="${HOSTINGER_PM2_PROCESS:-saytwist}"
PM2_CLI="${HOSTINGER_PM2_CLI:-}"
PM2_HOME_DIR="${HOSTINGER_PM2_HOME:-/home/saytwist/.pm2}"
EXPECTED_PM2_HOME="/home/saytwist/.pm2"
EXPECTED_PM2_VERSION="${HOSTINGER_EXPECTED_PM2_VERSION:-7.0.4}"
EXPECTED_PORT="${HOSTINGER_EXPECTED_PORT:-3001}"
PM2_CONTRACT_SCRIPT="${HOSTINGER_PM2_CONTRACT_SCRIPT:-$APP_PATH/scripts/pm2-process-contract.mjs}"
PG_DUMP_BIN="/usr/lib/postgresql/18/bin/pg_dump"
PG_RESTORE_BIN="/usr/lib/postgresql/18/bin/pg_restore"
EXPECTED_POSTGRESQL_BACKUP_MAJOR="18"
HEALTH_BASE_URL=""
PRODUCTION_ENV_FILE="${HOSTINGER_ENV_FILE:-$APP_PATH/.env}"
EXPECT_NO_PENDING_MIGRATIONS="${HOSTINGER_EXPECT_NO_PENDING_MIGRATIONS:-1}"
RELEASE_SHA="${HOSTINGER_RELEASE_SHA:-unknown}"
OLD_RELEASE_SHA=""
GROWTH_TIMER_COORDINATOR_STARTED=0
GROWTH_TIMER_COORDINATOR="/usr/local/sbin/saytwist-growth-deploy-coordinator"
LOCK_DIR="$APP_PATH/.deploy-lock"
RELEASE_ID="$(date +%Y%m%d%H%M%S)-${RELEASE_SHA:0:12}"
STAGING_DIR="$APP_PATH/.deploy-stage-$RELEASE_ID"
ROLLBACK_ROOT="$APP_PATH/.deploy-releases"
ROLLBACK_DIR="$ROLLBACK_ROOT/$RELEASE_ID"
BACKUP_ROOT="$APP_PATH/.deploy-backups"
DATABASE_BACKUP="$BACKUP_ROOT/saytwist-$RELEASE_ID.dump"
CURRENT_STEP="bootstrap"
DEPLOY_STATUS="failed"
PUBLISH_STARTED=0
OLD_WEB_PID=""
OLD_RESTART_COUNT=""
PM2_DAEMON_PID=""

RELEASE_PATHS=(
  ".next"
  "public"
  "prisma"
  "lib"
  "workers"
  "ecosystem.config.cjs"
  "tsconfig.json"
  "node_modules"
  "package.json"
  "package-lock.json"
  "next.config.ts"
  "server.js"
  "next-env.d.ts"
)
BACKED_UP_PATHS=()
PUBLISHED_PATHS=()

timestamp() {
  date +"%Y-%m-%dT%H:%M:%S%z"
}

log() {
  echo "[hostinger][$(timestamp)][${CURRENT_STEP}] $*"
}

warn() {
  echo "[hostinger][$(timestamp)][${CURRENT_STEP}][WARN] $*" >&2
}

fail() {
  echo "[hostinger][$(timestamp)][${CURRENT_STEP}][ERROR] $*" >&2
  trap - ERR
  set +e
  rollback_application
  recover_growth_timers
  exit 1
}

step() {
  CURRENT_STEP="$1"
  log "Starting step."
}

ensure_command_exists() {
  local command_name="$1"
  command -v "$command_name" >/dev/null 2>&1 || fail "Required command '$command_name' is not available."
}

ensure_file_exists() {
  local file_path="$1"
  [[ -f "$file_path" ]] || fail "Required file missing: $file_path"
}

ensure_directory_exists() {
  local dir_path="$1"
  [[ -d "$dir_path" ]] || fail "Required directory missing: $dir_path"
}

ensure_directory_writable() {
  local dir_path="$1"
  [[ -w "$dir_path" ]] || fail "Directory is not writable: $dir_path"
}

validate_safe_app_path() {
  [[ "$APP_PATH" == /* ]] || fail "HOSTINGER_APP_PATH must be absolute."
  [[ "$APP_PATH" != "/" && "$APP_PATH" != "$HOME" ]] || fail "Refusing unsafe application path."
}

bootstrap_runtime() {
  step "runtime"
  ensure_file_exists "$NODE_BIN_DIR/node"
  ensure_file_exists "$NODE_BIN_DIR/npm"
  PATH="$NODE_BIN_DIR:$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
  export PATH

  [[ "$(command -v node)" == "$NODE_BIN_DIR/node" ]] || fail "The approved production Node.js binary was not selected."
  [[ "$(command -v npm)" == "$NODE_BIN_DIR/npm" ]] || fail "The approved production npm binary was not selected."
  ensure_command_exists curl
  ensure_command_exists tar

  ensure_file_exists "$PM2_CONTRACT_SCRIPT"
  log "node=$(node --version), npm=$(npm --version), node_path=$(command -v node)"
}

validate_postgresql_backup_tools() {
  step "validate-postgresql-backup-tools"
  local binary label version major

  for binary in "$PG_DUMP_BIN" "$PG_RESTORE_BIN"; do
    label="$(basename "$binary")"
    [[ -f "$binary" && -x "$binary" ]] || fail "Required PostgreSQL 18 backup executable is missing or not executable: $binary"
    version="$("$binary" --version)" || fail "Could not read the version of $binary"
    if [[ "$version" =~ PostgreSQL\)\ ([0-9]+)(\.|$) ]]; then
      major="${BASH_REMATCH[1]}"
    else
      fail "Could not parse the PostgreSQL client version reported by $binary"
    fi
    [[ "$major" == "$EXPECTED_POSTGRESQL_BACKUP_MAJOR" ]] \
      || fail "$label must be PostgreSQL major $EXPECTED_POSTGRESQL_BACKUP_MAJOR; refusing incompatible client version $major."
    log "Validated $label major $major at $binary."
  done
}

run_pm2() {
  PM2_HOME="$PM2_HOME_DIR" "$PM2_CLI" "$@"
}

read_pm2_daemon_pid() {
  local daemon_pid
  ensure_file_exists "$PM2_HOME_DIR/pm2.pid"
  daemon_pid="$(tr -d '[:space:]' < "$PM2_HOME_DIR/pm2.pid")"
  [[ "$daemon_pid" =~ ^[1-9][0-9]*$ ]] || fail "The existing PM2 daemon PID file is invalid."
  kill -0 "$daemon_pid" >/dev/null 2>&1 || fail "The existing PM2 daemon is not running."
  printf '%s' "$daemon_pid"
}

validate_pm2_cli() {
  step "validate-pm2-cli"
  [[ -n "$PM2_CLI" ]] || fail "HOSTINGER_PM2_CLI must provide the existing absolute PM2 CLI path."
  [[ "$PM2_CLI" == /* ]] || fail "HOSTINGER_PM2_CLI must be absolute."
  [[ -x "$PM2_CLI" ]] || fail "The operator-supplied PM2 CLI is missing or not executable: $PM2_CLI"
  [[ "$PM2_HOME_DIR" == /* ]] || fail "HOSTINGER_PM2_HOME must be absolute."
  [[ "$PM2_HOME_DIR" == "$EXPECTED_PM2_HOME" ]] || fail "HOSTINGER_PM2_HOME does not match the verified production daemon home."
  ensure_directory_exists "$PM2_HOME_DIR"
  [[ -S "$PM2_HOME_DIR/rpc.sock" ]] || fail "The existing PM2 RPC socket is unavailable."
  [[ -S "$PM2_HOME_DIR/pub.sock" ]] || fail "The existing PM2 publish socket is unavailable."
  PM2_DAEMON_PID="$(read_pm2_daemon_pid)"

  local reported_version daemon_pid_after
  reported_version="$(run_pm2 --version)" || fail "The supplied PM2 CLI could not connect using PM2_HOME=$PM2_HOME_DIR."
  [[ "$reported_version" == "$EXPECTED_PM2_VERSION" ]] || fail "Expected PM2 $EXPECTED_PM2_VERSION but the supplied CLI reported $reported_version."
  daemon_pid_after="$(read_pm2_daemon_pid)"
  [[ "$daemon_pid_after" == "$PM2_DAEMON_PID" ]] || fail "PM2 daemon identity changed during CLI validation; refusing to continue."
  run_pm2 jlist >/dev/null || fail "The supplied PM2 CLI could not query the existing daemon."
  daemon_pid_after="$(read_pm2_daemon_pid)"
  [[ "$daemon_pid_after" == "$PM2_DAEMON_PID" ]] || fail "PM2 daemon identity changed while querying the process list."
  log "Connected PM2 CLI $PM2_CLI (version=$reported_version) to the existing daemon pid=$PM2_DAEMON_PID."
}

acquire_lock() {
  step "lock"
  if mkdir "$LOCK_DIR" >/dev/null 2>&1; then
    log "Acquired deploy lock."
    return
  fi
  fail "Another deployment appears to be running."
}

validate_environment() {
  step "environment"
  validate_safe_app_path
  ensure_directory_exists "$APP_PATH"
  ensure_directory_writable "$APP_PATH"
  [[ "$EXPECT_NO_PENDING_MIGRATIONS" == "1" ]] || fail "This release only permits an already up-to-date migration state."
  [[ "$RELEASE_SHA" =~ ^[0-9a-f]{40}$ ]] || fail "HOSTINGER_RELEASE_SHA must be the full Git commit SHA."
  cd "$APP_PATH"

  ensure_file_exists "$APP_PATH/.deployed-release"
  OLD_RELEASE_SHA="$(tr -d '[:space:]' < "$APP_PATH/.deployed-release")"
  [[ "$OLD_RELEASE_SHA" =~ ^[0-9a-f]{40}$ && "$OLD_RELEASE_SHA" != "$RELEASE_SHA" ]] \
    || fail "The currently deployed release identity is missing, invalid, or already equals this release."
  [[ -x "$GROWTH_TIMER_COORDINATOR" ]] \
    || fail "The root-owned Growth timer release coordinator is not installed."
  sudo -n -l "$GROWTH_TIMER_COORDINATOR" hold "$RELEASE_SHA" >/dev/null 2>&1 \
    || fail "The deployment account is not authorized to hold Growth timers."
  sudo -n -l "$GROWTH_TIMER_COORDINATOR" restore "$RELEASE_SHA" >/dev/null 2>&1 \
    || fail "The deployment account is not authorized to restore Growth timers."
  sudo -n -l "$GROWTH_TIMER_COORDINATOR" recover "$OLD_RELEASE_SHA" >/dev/null 2>&1 \
    || fail "The deployment account is not authorized to recover Growth timers on rollback."

  if [[ ! -f "$PRODUCTION_ENV_FILE" ]]; then
    PRODUCTION_ENV_FILE="$STAGING_DIR/.production-runtime.env"
    (
      umask 077
      # shellcheck disable=SC2016
      run_pm2 jlist | node -e '
        const fs = require("node:fs");
        let input = "";
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (chunk) => { input += chunk; });
        process.stdin.on("end", () => {
          const item = JSON.parse(input).find((entry) => entry.name === process.argv[1]);
          const value = item?.pm2_env?.DATABASE_URL;
          if (!value) process.exit(2);
          fs.writeFileSync(process.argv[2], `DATABASE_URL=${JSON.stringify(value)}\n`, { mode: 0o600 });
        });
      ' "$PM2_PROCESS" "$PRODUCTION_ENV_FILE"
    ) || fail "DATABASE_URL was not available from the application .env or existing PM2 process."
    log "Using the existing PM2 process database configuration."
  else
    log "Using the existing application environment file."
  fi

  node --env-file="$PRODUCTION_ENV_FILE" -e '
    const value = process.env.DATABASE_URL;
    if (!value) throw new Error("DATABASE_URL is missing from the production environment file");
    const url = new URL(value);
    if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") throw new Error("DATABASE_URL must use PostgreSQL");
    if (url.hostname !== "127.0.0.1" || url.port !== "5433") throw new Error("Production PostgreSQL must remain private on 127.0.0.1:5433");
    if (decodeURIComponent(url.pathname.slice(1)) !== "saytwist") throw new Error("Unexpected production database name");
  '
  log "Production configuration is present and targets the approved private PostgreSQL endpoint."
}

configure_genz_generation() {
  step "genz-generation-config"
  ensure_file_exists "$PRODUCTION_ENV_FILE"
  [[ "$PRODUCTION_ENV_FILE" != "$STAGING_DIR/.production-runtime.env" ]] \
    || fail "A persistent application environment file is required to enable Gen-Z generation."
  local env_file temp_file
  env_file="$PRODUCTION_ENV_FILE"
  if [[ -L "$env_file" ]]; then
    env_file="$(readlink -f -- "$env_file")" || fail "Could not resolve the production environment file symlink."
  fi
  temp_file="$(mktemp "${env_file}.genz.XXXXXXXX")"
  python3 - "$env_file" "$temp_file" <<'PY'
import pathlib
import os
import stat
import sys

source, target = map(pathlib.Path, sys.argv[1:])
lines = source.read_text().splitlines()
settings = {
    "GROWTH_GENZ_AI_IMAGE_ENABLED": "true",
    "GROWTH_MAIN_PIN_DESIGN_STYLE": "genz_editorial",
}
for key, value in settings.items():
    lines = [line for line in lines if not line.lstrip().startswith(key + "=")]
    lines.append(f"{key}={value}")
target.write_text("\n".join(lines) + "\n")
os.chmod(target, stat.S_IMODE(source.stat().st_mode))
if os.geteuid() == 0:
    source_stat = source.stat()
    os.chown(target, source_stat.st_uid, source_stat.st_gid)
PY
  mv -- "$temp_file" "$env_file"
  log "Enabled only Gen-Z paid image generation; generic AI generation remains unchanged."
}

validate_archive() {
  step "validate-archive"
  ensure_file_exists "$DEPLOY_ARCHIVE"
  tar -tzf "$DEPLOY_ARCHIVE" >/dev/null
  log "Release archive is readable."
}

extract_archive() {
  step "extract"
  mkdir -p "$STAGING_DIR"
  ensure_directory_writable "$STAGING_DIR"
  tar -xzf "$DEPLOY_ARCHIVE" -C "$STAGING_DIR"
}

validate_staging_layout() {
  step "validate-staging"
  ensure_file_exists "$STAGING_DIR/.release-sha"
  [[ "$(tr -d '[:space:]' < "$STAGING_DIR/.release-sha")" == "$RELEASE_SHA" ]] \
    || fail "Release archive identity does not match HOSTINGER_RELEASE_SHA."
  ensure_file_exists "$STAGING_DIR/.next/BUILD_ID"
  ensure_directory_exists "$STAGING_DIR/public"
  ensure_directory_exists "$STAGING_DIR/prisma/migrations"
  ensure_directory_exists "$STAGING_DIR/lib"
  ensure_directory_exists "$STAGING_DIR/workers"
  ensure_directory_exists "$STAGING_DIR/node_modules"
  ensure_file_exists "$STAGING_DIR/package.json"
  ensure_file_exists "$STAGING_DIR/package-lock.json"
  ensure_file_exists "$STAGING_DIR/server.js"
  ensure_file_exists "$STAGING_DIR/ecosystem.config.cjs"
  ensure_file_exists "$STAGING_DIR/next.config.ts"
  ensure_file_exists "$STAGING_DIR/next-env.d.ts"
  ensure_file_exists "$STAGING_DIR/tsconfig.json"
  ensure_file_exists "$STAGING_DIR/workers/editorial-worker.ts"
  ensure_file_exists "$STAGING_DIR/workers/growth-worker.ts"
  ensure_file_exists "$STAGING_DIR/node_modules/prisma/build/index.js"
  ensure_file_exists "$STAGING_DIR/node_modules/tsx/dist/cli.mjs"
  ensure_file_exists "$STAGING_DIR/node_modules/.prisma/client/libquery_engine-debian-openssl-1.1.x.so.node"
  ensure_file_exists "$STAGING_DIR/node_modules/.prisma/client/libquery_engine-debian-openssl-3.0.x.so.node"

  node -e '
    const config = require(process.argv[1]);
    const app = config?.apps?.find((candidate) => candidate.name === process.argv[2]);
    const expectedNpm = process.argv[3];
    const expectedCwd = process.argv[4];
    const expectedPort = process.argv[5];
    if (!app || app.script !== expectedNpm || app.args !== "start" || app.cwd !== expectedCwd || app.instances !== 1 || app.exec_mode !== "fork" || String(app.env?.PORT) !== expectedPort || app.env?.NODE_ENV !== "production") process.exit(1);
  ' "$STAGING_DIR/ecosystem.config.cjs" "$PM2_PROCESS" "$NODE_BIN_DIR/npm" "$APP_PATH" "$EXPECTED_PORT" || fail "Artifact PM2 configuration does not document the existing SayTwist npm start contract."
  log "Artifact layout and PM2 configuration are valid."
}

get_pm2_process_info() {
  run_pm2 jlist | node "$PM2_CONTRACT_SCRIPT" \
    "$PM2_PROCESS" "$NODE_BIN_DIR/npm" "$APP_PATH" "$PM2_HOME_DIR" "$EXPECTED_PORT"
}

validate_pm2_process() {
  step "validate-pm2"
  local info status exec_path cwd runtime_port daemon_pid_after
  info="$(get_pm2_process_info)" || fail "The existing PM2 process '$PM2_PROCESS' failed its npm start runtime contract."
  IFS=$'\t' read -r OLD_WEB_PID status exec_path cwd OLD_RESTART_COUNT runtime_port <<<"$info"
  daemon_pid_after="$(read_pm2_daemon_pid)"
  [[ "$daemon_pid_after" == "$PM2_DAEMON_PID" ]] || fail "The PM2 daemon identity changed during process validation."
  HEALTH_BASE_URL="http://127.0.0.1:$runtime_port"
  log "Verified existing PM2 npm start process '$PM2_PROCESS' (pid=$OLD_WEB_PID, restarts=$OLD_RESTART_COUNT, port=$runtime_port, cwd=$cwd)."
  log "Only '$PM2_PROCESS' will be restarted; all other PM2 processes, including an editorial worker, are left untouched."
}

create_database_backup() {
  step "database-backup"
  mkdir -p "$BACKUP_ROOT"
  chmod 700 "$BACKUP_ROOT"
  [[ ! -e "$DATABASE_BACKUP" ]] || fail "Refusing to overwrite an existing database backup."

  node --env-file="$PRODUCTION_ENV_FILE" -e '
    const { spawnSync } = require("node:child_process");
    const url = new URL(process.env.DATABASE_URL);
    const env = { ...process.env };
    delete env.DATABASE_URL;
    env.PGHOST = url.hostname;
    env.PGPORT = url.port;
    env.PGUSER = decodeURIComponent(url.username);
    env.PGPASSWORD = decodeURIComponent(url.password);
    env.PGDATABASE = decodeURIComponent(url.pathname.slice(1));
    const result = spawnSync(process.argv[2], ["--format=custom", "--file", process.argv[1]], { env, stdio: "inherit" });
    process.exit(result.status ?? 1);
  ' "$DATABASE_BACKUP" "$PG_DUMP_BIN"

  chmod 600 "$DATABASE_BACKUP"
  [[ -s "$DATABASE_BACKUP" ]] || fail "The production database backup is empty."
  "$PG_RESTORE_BIN" --list "$DATABASE_BACKUP" >/dev/null
  log "Verified production database backup: $DATABASE_BACKUP"
}

run_prisma() {
  (
    cd "$STAGING_DIR"
    node --env-file="$PRODUCTION_ENV_FILE" node_modules/prisma/build/index.js "$@"
  )
}

validate_no_pending_migrations() {
  step "migration-status"
  if ! run_prisma migrate status; then
    fail "Migration status is not up to date. Production migrations require a separate operator-approved backup and pre-migration procedure, so deployment stopped before changing application files."
  fi
  log "Migration state is current. This deployment script never executes production migrations."
}

preserve_generated_assets() {
  step "preserve-generated-assets"
  local existing_generated_dir="$APP_PATH/public/generated"
  local staging_generated_dir="$STAGING_DIR/public/generated"

  if [[ ! -d "$existing_generated_dir" ]]; then
    log "No existing generated asset directory to preserve."
    return
  fi

  mkdir -p "$staging_generated_dir"
  cp -a "$existing_generated_dir/." "$staging_generated_dir/"
  log "Copied persistent generated assets into the staged release."
}

backup_current_release() {
  step "backup-current-release"
  local rel_path target_path backup_path
  PUBLISH_STARTED=1
  mkdir -p "$ROLLBACK_DIR"

  for rel_path in "${RELEASE_PATHS[@]}"; do
    target_path="$APP_PATH/$rel_path"
    backup_path="$ROLLBACK_DIR/$rel_path"
    if [[ -e "$target_path" || -L "$target_path" ]]; then
      mkdir -p "$(dirname "$backup_path")"
      mv "$target_path" "$backup_path"
      BACKED_UP_PATHS+=("$rel_path")
    fi
  done
  log "Saved the previous application release at $ROLLBACK_DIR"
}

hold_growth_timers() {
  step "growth-timer-hold"
  ensure_command_exists sudo
  # Several Growth services run for a few seconds every minute or two. The coordinator
  # refuses to hold timers while any is active (sometimes after it has already recorded a hold),
  # so waiting a few seconds and asking again is safe. Any other refusal is final.
  local attempt output max_attempts=10 saw_active=0
  for attempt in $(seq 1 "$max_attempts"); do
    if output="$(sudo -n "$GROWTH_TIMER_COORDINATOR" hold "$RELEASE_SHA" 2>&1)"; then
      printf '%s\n' "$output"
      GROWTH_TIMER_COORDINATOR_STARTED=1
      log "Held the existing Growth timers before replacing the application release."
      return
    fi
    printf '%s\n' "$output"
    # A service can start between the coordinator's first check and the point where it has
    # disabled the timers. It then leaves a FAILED_HELD record behind, so release that
    # record (timers go back exactly as they were) before asking again.
    if [[ "$output" == *"BLOCKED RECOVERY_STATE_EXISTS"* && "$saw_active" == "1" && "$attempt" -lt "$max_attempts" ]]; then
      if sudo -n "$GROWTH_TIMER_COORDINATOR" recover "$OLD_RELEASE_SHA"; then
        log "Released the previous attempt's timer hold; asking again."
      else
        log "Previous hold could not be released yet (attempt $attempt of $max_attempts); retrying in 12 seconds."
        sleep 12
      fi
      continue
    fi
    if [[ "$output" == *"GROWTH_DEPLOY_COORDINATOR=BLOCKED GROWTH_SERVICE_ACTIVE"* ]]; then
      saw_active=1
      if [[ "$attempt" -lt "$max_attempts" ]]; then
        log "A Growth service is running right now (attempt $attempt of $max_attempts); retrying in 12 seconds."
        sleep 12
        continue
      fi
      GROWTH_TIMER_COORDINATOR_STARTED=1
      fail "A Growth service stayed active for the whole retry window."
    fi
    GROWTH_TIMER_COORDINATOR_STARTED=1
    fail "Could not safely hold the Growth timers for the exact release."
  done
}

publish_release() {
  step "publish"
  local rel_path source_path target_path

  for rel_path in "${RELEASE_PATHS[@]}"; do
    source_path="$STAGING_DIR/$rel_path"
    target_path="$APP_PATH/$rel_path"
    [[ -e "$source_path" || -L "$source_path" ]] || fail "Staged release path disappeared before publish: $rel_path"
    mkdir -p "$(dirname "$target_path")"
    mv "$source_path" "$target_path"
    PUBLISHED_PATHS+=("$rel_path")
  done
  log "Published all validated release paths. Persistent storage was not replaced."
}

wait_for_health() {
  local attempt
  for attempt in $(seq 1 30); do
    if curl --fail --silent --show-error --max-time 5 "$HEALTH_BASE_URL/api/healthz" >/dev/null 2>&1 \
      && curl --fail --silent --show-error --max-time 5 "$HEALTH_BASE_URL/api/readyz" >/dev/null 2>&1; then
      log "Health and readiness checks passed on attempt $attempt."
      return 0
    fi
    sleep 2
  done
  return 1
}

restart_web_process() {
  step "restart-web"
  local info new_pid status exec_path cwd restart_count runtime_port daemon_pid_after
  run_pm2 restart "$PM2_PROCESS" >/dev/null || fail "PM2 failed to restart the existing web process."

  info="$(get_pm2_process_info)" || fail "PM2 process disappeared after restart."
  IFS=$'\t' read -r new_pid status exec_path cwd restart_count runtime_port <<<"$info"
  [[ "$new_pid" != "$OLD_WEB_PID" ]] || fail "PM2 retained the old web PID; refusing to report the new release as active."
  [[ "$restart_count" =~ ^[0-9]+$ && "$OLD_RESTART_COUNT" =~ ^[0-9]+$ && "$restart_count" -gt "$OLD_RESTART_COUNT" ]] \
    || fail "PM2 did not record a restart of the existing process."
  daemon_pid_after="$(read_pm2_daemon_pid)"
  [[ "$daemon_pid_after" == "$PM2_DAEMON_PID" ]] || fail "The PM2 daemon changed during application restart."
  HEALTH_BASE_URL="http://127.0.0.1:$runtime_port"
  wait_for_health || fail "The restarted web process failed health or readiness checks."
  log "PM2 restarted '$PM2_PROCESS' from pid=$OLD_WEB_PID to pid=$new_pid (restarts=$restart_count)."
}

rollback_application() {
  [[ "$PUBLISH_STARTED" == "1" ]] || return 0
  CURRENT_STEP="rollback"
  warn "Restoring the previous application release. Database rollback is intentionally not automatic."
  local failed_dir="$STAGING_DIR/failed-release"
  local rel_path target_path backup_path failed_path rollback_info rollback_port
  mkdir -p "$failed_dir"

  for rel_path in "${PUBLISHED_PATHS[@]}"; do
    target_path="$APP_PATH/$rel_path"
    failed_path="$failed_dir/$rel_path"
    if [[ -e "$target_path" || -L "$target_path" ]]; then
      mkdir -p "$(dirname "$failed_path")"
      mv "$target_path" "$failed_path"
    fi
  done

  for rel_path in "${BACKED_UP_PATHS[@]}"; do
    target_path="$APP_PATH/$rel_path"
    backup_path="$ROLLBACK_DIR/$rel_path"
    if [[ -e "$backup_path" || -L "$backup_path" ]]; then
      mkdir -p "$(dirname "$target_path")"
      mv "$backup_path" "$target_path"
    fi
  done

  run_pm2 restart "$PM2_PROCESS" >/dev/null 2>&1 || warn "PM2 restart of the restored npm start process failed; operator intervention is required."
  if rollback_info="$(get_pm2_process_info)"; then
    IFS=$'\t' read -r _ _ _ _ _ rollback_port <<<"$rollback_info"
    HEALTH_BASE_URL="http://127.0.0.1:$rollback_port"
  else
    warn "The restored process no longer matches the original npm start runtime contract."
  fi
  wait_for_health || warn "The restored release did not become healthy; operator intervention is required."
  if [[ -n "$OLD_RELEASE_SHA" ]]; then
    local marker_tmp="$APP_PATH/.deployed-release.rollback.$$"
    printf '%s\n' "$OLD_RELEASE_SHA" > "$marker_tmp" \
      && chmod 0644 "$marker_tmp" \
      && mv -f -- "$marker_tmp" "$APP_PATH/.deployed-release" \
      || warn "Could not restore the previous deployed-release marker."
  fi
}

recover_growth_timers() {
  [[ "$GROWTH_TIMER_COORDINATOR_STARTED" == "1" ]] || return 0
  if sudo -n "$GROWTH_TIMER_COORDINATOR" recover "$OLD_RELEASE_SHA"; then
    GROWTH_TIMER_COORDINATOR_STARTED=0
    log "Restored the previous Growth timer release after application rollback."
  else
    warn "Growth timer recovery did not complete; timers remain held for safe operator recovery."
  fi
}

finalize_release() {
  step "finalize"
  printf '%s\n' "$RELEASE_SHA" > "$APP_PATH/.deployed-release"
  sudo -n "$GROWTH_TIMER_COORDINATOR" restore "$RELEASE_SHA" \
    || fail "The new release is healthy, but Growth timer pins could not be restored. Application rollback will be attempted."
  GROWTH_TIMER_COORDINATOR_STARTED=0
  PUBLISH_STARTED=0
  # Rename first (instant, and frees the path the next fetch checks), then
  # delete the 400+ MB archive in the background.
  local archive_trash="$APP_PATH/.release-trash-$RELEASE_ID.tar.gz"
  if mv -f -- "$DEPLOY_ARCHIVE" "$archive_trash" 2>/dev/null; then
    nohup rm -f -- "$archive_trash" >/dev/null 2>&1 </dev/null &
    disown 2>/dev/null || true
  fi
  log "Recorded deployed release $RELEASE_SHA and removed the uploaded archive."
}

remove_historical_release_dir() {
  # Renaming inside the same directory is instant. The slow recursive delete
  # (hundreds of MB of node_modules) runs detached so it never delays the
  # deploy result; leftovers from an interrupted delete are swept next time.
  local target="$1" trash
  trash="$ROLLBACK_ROOT/.deleting-${target##*/}-$$"
  mv -- "$target" "$trash" || return 1
  nohup rm -rf -- "$trash" >/dev/null 2>&1 </dev/null &
  disown 2>/dev/null || true
  return 0
}

prune_release_history() {
  local expected_root canonical_app canonical_root candidate name pm2_processes in_use
  local removed=0
  expected_root="$APP_PATH/.deploy-releases"

  if [[ "$ROLLBACK_ROOT" != "$expected_root" || "$APP_PATH" != /* || "$APP_PATH" == "/" \
    || ! -d "$APP_PATH" || -L "$APP_PATH" || ! -d "$ROLLBACK_ROOT" || -L "$ROLLBACK_ROOT" \
    || ! -d "$LOCK_DIR" || -L "$LOCK_DIR" ]]; then
    warn "Release history cleanup skipped: application, rollback root, or deployment lock is unsafe."
    return 0
  fi

  canonical_app="$(cd -P -- "$APP_PATH" && pwd -P)" || {
    warn "Release history cleanup skipped: could not resolve the application path."
    return 0
  }
  canonical_root="$(cd -P -- "$ROLLBACK_ROOT" && pwd -P)" || {
    warn "Release history cleanup skipped: could not resolve the rollback root."
    return 0
  }
  if [[ "$canonical_root" != "$canonical_app/.deploy-releases" ]]; then
    warn "Release history cleanup skipped: rollback root does not resolve directly under the application."
    return 0
  fi

  if ! pm2_processes="$(run_pm2 jlist 2>/dev/null)"; then
    warn "Release history cleanup skipped: active PM2 working directories could not be inspected."
    return 0
  fi
  if ! node -e 'JSON.parse(require("node:fs").readFileSync(0, "utf8"))' <<<"$pm2_processes" >/dev/null 2>&1; then
    warn "Release history cleanup skipped: PM2 returned an unreadable process list."
    return 0
  fi

  shopt -s nullglob
  for candidate in "$ROLLBACK_ROOT"/*; do
    [[ -d "$candidate" || -L "$candidate" ]] || continue
    name="${candidate##*/}"
    if [[ ! "$name" =~ ^[0-9]{14}-[[:xdigit:]]{12}$ ]]; then
      warn "Preserving unexpected rollback-root entry: $name"
      continue
    fi
    if [[ -L "$candidate" ]]; then
      warn "Preserving symlinked release entry: $name"
      continue
    fi

    in_use=0
    if node -e '
      const fs = require("node:fs");
      const path = require("node:path");
      const candidate = path.resolve(process.argv[1]);
      const processes = JSON.parse(fs.readFileSync(0, "utf8"));
      if (!Array.isArray(processes)) process.exit(2);
      for (const proc of processes) {
        const env = proc?.pm2_env ?? {};
        for (const value of [env.pm_cwd, env.pm_exec_path, proc?.pm_exec_path]) {
          if (typeof value !== "string" || !path.isAbsolute(value)) continue;
          const resolved = path.resolve(value);
          if (resolved === candidate || resolved.startsWith(candidate + path.sep)) process.exit(10);
        }
      }
    ' "$candidate" <<<"$pm2_processes"; then
      :
    else
      local node_status=$?
      if [[ "$node_status" == "10" ]]; then
        in_use=1
      else
        warn "Preserving release $name: unable to establish that no PM2 process depends on it."
        continue
      fi
    fi
    if [[ "$in_use" == "1" ]]; then
      warn "Preserving release $name because an active PM2 process uses it."
      continue
    fi

    if remove_historical_release_dir "$candidate"; then
      if [[ ! -e "$candidate" && ! -L "$candidate" ]]; then
        removed=$((removed + 1))
      else
        warn "Could not fully remove historical release directory: $name"
      fi
    else
      warn "Could not remove historical release directory: $name"
    fi
  done
  shopt -u nullglob
  log "Removed $removed historical rollback release director$( [[ "$removed" == "1" ]] && printf 'y' || printf 'ies' )."
  return 0
}

cleanup() {
  local exit_code="$?"
  rm -rf "$STAGING_DIR" >/dev/null 2>&1 || true
  rmdir "$LOCK_DIR" >/dev/null 2>&1 || true
  log "Cleanup complete (status=$DEPLOY_STATUS)."
  return "$exit_code"
}

on_error() {
  local exit_code="$?"
  local line_no="${BASH_LINENO[0]:-unknown}"
  local cmd="${BASH_COMMAND:-unknown}"
  trap - ERR
  set +e
  echo "[hostinger][$(timestamp)][${CURRENT_STEP}][ERROR] Command failed with exit ${exit_code} at line ${line_no}: ${cmd}" >&2
  rollback_application
  recover_growth_timers
  exit "$exit_code"
}

main() {
  trap on_error ERR
  trap cleanup EXIT
  trap 'exit 130' INT TERM

  validate_safe_app_path
  bootstrap_runtime
  validate_postgresql_backup_tools
  acquire_lock
  validate_archive
  extract_archive
  validate_staging_layout
  validate_pm2_cli
  validate_pm2_process
  validate_environment
  create_database_backup
  validate_no_pending_migrations
  preserve_generated_assets
  hold_growth_timers
  backup_current_release
  publish_release
  configure_genz_generation
  restart_web_process
  finalize_release

  DEPLOY_STATUS="success"
  prune_release_history || warn "Release history cleanup encountered an unexpected error; deployment remains successful."
  step "done"
  log "Deployment complete."
}

if [[ "${HOSTINGER_DEPLOY_SOURCE_ONLY:-0}" != "1" ]]; then
  main "$@"
fi
