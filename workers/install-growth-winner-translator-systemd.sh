#!/usr/bin/env bash
set -Eeuo pipefail
# Installs and starts the standalone winner translator timer (every 10 minutes).
# Never enables Growth; the worker takes its own short scoped lease per job.
fail() { echo "GROWTH_WINNER_INSTALL=BLOCKED" >&2; exit 1; }
[[ "$(id -u)" == 0 && "$#" == 0 ]] || fail
APP=/home/saytwist/htdocs/saytwist.com
DIR=/etc/systemd/system
SERVICE=saytwist-growth-winner-translator.service
TIMER=saytwist-growth-winner-translator.timer
AI_ENV=/etc/saytwist-growth-ai.env
[[ "$(cat "$APP/.deployed-release")" =~ ^[a-f0-9]{40}$ ]] || fail
[[ -f "$AI_ENV" && ! -L "$AI_ENV" && "$(stat -c '%u:%g:%a' "$AI_ENV")" == "0:0:600" ]] || fail
grep -Eq '^GROWTH_OPENAI_API_KEY=sk-[A-Za-z0-9_-]{12,}$' "$AI_ENV" || fail
grep -Eq '^GROWTH_OPENAI_PROJECT_ID=proj_[A-Za-z0-9_-]{3,128}$' "$AI_ENV" || fail
for name in growth-winner-translator.ts growth-winner-translator-launch.cjs; do
  [[ -f "$APP/workers/$name" && ! -L "$APP/workers/$name" ]] || fail
done
for name in "$SERVICE" "$TIMER"; do
  [[ ! -e "$DIR/$name" && ! -L "$DIR/$name" ]] || fail
done
STAGE="$(mktemp -d "$DIR/.growth-winner-install.XXXXXXXX")"
trap 'rm -rf -- "$STAGE"' EXIT
cat > "$STAGE/$SERVICE" <<EOS
[Unit]
Description=SayTwist winner Pin translator: create and swap link as soon as a Pin qualifies
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=saytwist
Group=saytwist
WorkingDirectory=$APP
Environment=GROWTH_WINNER_TRANSLATOR_LAUNCH=true
EnvironmentFile=$AI_ENV
ExecStart=/home/saytwist/.nvm/versions/node/v24.20.0/bin/node $APP/workers/growth-winner-translator-launch.cjs
TimeoutStartSec=700
NoNewPrivileges=true
UMask=0077
EOS
cat > "$STAGE/$TIMER" <<EOT
[Unit]
Description=SayTwist winner Pin translator check every 10 minutes

[Timer]
OnActiveSec=1min
OnUnitInactiveSec=10min
AccuracySec=1s
RandomizedDelaySec=0
Unit=$SERVICE

[Install]
WantedBy=timers.target
EOT
chown root:root "$STAGE/$SERVICE" "$STAGE/$TIMER"
chmod 0644 "$STAGE/$SERVICE" "$STAGE/$TIMER"
systemd-analyze verify "$STAGE/$SERVICE" "$STAGE/$TIMER" || fail
for name in "$SERVICE" "$TIMER"; do
  install -o root -g root -m 0644 "$STAGE/$name" "$DIR/$name"
done
systemctl daemon-reload
systemctl enable --now "$TIMER"
echo "GROWTH_WINNER_INSTALL=INSTALLED_AND_STARTED"
