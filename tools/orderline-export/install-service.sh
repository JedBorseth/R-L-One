#!/usr/bin/env bash
# Run the OrderlineBOX extract as a systemd user service, `orderline-export`.
#
#   tools/orderline-export/install-service.sh [--connector DIR] [--out DIR] [--archive FILE]
#                                             [--delay SECONDS] [--no-start]
#
# The service resumes where it stopped: systemd restarts it two minutes after a crash or a
# network failure, and starts it again after a reboot. It does not restart when a check
# refused the run or OrderlineBOX refused the login (exit codes 2 and 3), since retrying a
# bad login could lock the account. When the extract has finished, the service stops on
# its own; `systemctl --user disable orderline-export` then keeps it from running again at
# the next boot.
#
# Progress:  python3 tools/orderline-export/progress.py <out>
# Log:       journalctl --user -u orderline-export -f
# Stop:      systemctl --user stop orderline-export   (start again: ... start ...)
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
connector="$HOME/orderlineconnector"
out="$HOME/orderline-export/snapshot"
archive="$HOME/orderline-export/orderline-archive.sqlite"
delay=0.4
start=1
unit=orderline-export

while [ $# -gt 0 ]; do
  case "$1" in
    --connector) connector=$2; shift 2 ;;
    --out) out=$2; shift 2 ;;
    --archive) archive=$2; shift 2 ;;
    --delay) delay=$2; shift 2 ;;
    --no-start) start=0; shift ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

die() { echo "install-service: $*" >&2; exit 1; }

uv=$(command -v uv) || die "uv is not on PATH (https://docs.astral.sh/uv/)"
[ -f "$connector/pyproject.toml" ] || die "no OrderlineConnector checkout at $connector"
[ -f "$connector/.env" ] || die "$connector/.env is missing (it holds the OrderlineBOX login)"
connector=$(cd "$connector" && pwd)
mkdir -p "$out" "$(dirname "$archive")"
out=$(cd "$out" && pwd)
archive="$(cd "$(dirname "$archive")" && pwd)/$(basename "$archive")"
chmod 700 "$out" "$(dirname "$archive")"

# Refuse now, not at 2 a.m.: an old connector lacks reads this script uses.
(cd "$here" && "$uv" run --quiet --project "$connector" python -c \
  'import extract; extract.check_read_only()') ||
  die "the connector at $connector is too old; update it: git -C $connector switch main && git -C $connector pull"

mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/$unit.service" <<EOF
[Unit]
Description=OrderlineBOX read-only export (RL One)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$here
Environment=PYTHONUNBUFFERED=1
ExecStart="$uv" run --project "$connector" python "$here/extract.py" --out "$out" --archive "$archive" --delay $delay
Restart=on-failure
RestartSec=120
RestartPreventExitStatus=2 3
KillSignal=SIGINT
TimeoutStopSec=60

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable "$unit" >/dev/null
# Keep user services running after you log out, and start them at boot.
loginctl enable-linger "$USER" 2>/dev/null ||
  echo "note: run 'sudo loginctl enable-linger $USER' so the service survives logout and reboots" >&2

if [ "$start" = 1 ]; then
  systemctl --user restart "$unit"
  echo "started $unit"
else
  echo "installed $unit (start it with: systemctl --user start $unit)"
fi
cat <<EOF

progress:  python3 $here/progress.py "$out"
log:       journalctl --user -u $unit -f
stop:      systemctl --user stop $unit
archive:   $archive (updated after every stage)
EOF
