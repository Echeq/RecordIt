#!/usr/bin/env bash
#
# Local development orchestrator for the Expo dev server and companion proxy.
# Keeps PID files and logs under .run/ and never prints .env secrets.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"

RUN_DIR="$ROOT/.run"
LOG_DIR="$RUN_DIR/logs"
SERVER_PID_FILE="$RUN_DIR/server.pid"
APP_PID_FILE="$RUN_DIR/app.pid"

# Load local development settings before applying port defaults. Values in
# .env are not echoed; only the file's existence is ever reported.
if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT/.env"
  set +a
fi

PORT="${PORT:-8787}"
METRO_PORT="${METRO_PORT:-8081}"

if [[ -t 1 ]]; then
  C_RESET=$'\033[0m'
  C_RED=$'\033[31m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_BLUE=$'\033[34m'
  C_DIM=$'\033[2m'
else
  C_RESET=""
  C_RED=""
  C_GREEN=""
  C_YELLOW=""
  C_BLUE=""
  C_DIM=""
fi

info()  { printf '%s[dev]%s %s\n' "$C_BLUE" "$C_RESET" "$*"; }
ok()    { printf '%s[dev]%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn()  { printf '%s[dev]%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
error() { printf '%s[dev]%s %s\n' "$C_RED" "$C_RESET" "$*" >&2; }
die()   { error "$*"; exit 1; }

# ---------------------------------------------------------------------------
# Process and port helpers
# ---------------------------------------------------------------------------

is_alive() {
  [[ -n "${1:-}" ]] && kill -0 "$1" 2>/dev/null
}

read_pid() {
  local file="${1:-}" pid
  [[ -n "$file" && -f "$file" ]] || return 1
  pid="$(tr -d '[:space:]' < "$file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  printf '%s' "$pid"
}

proc_cmd() {
  local pid="${1:-}"
  [[ -n "$pid" ]] || return 1
  ps -p "$pid" -o command= 2>/dev/null | sed 's/^[[:space:]]*//'
}

# Return the listening PID for a port. Prefer lsof (macOS and most Linux),
# then fall back to parsing ss (Linux).
port_pid() {
  local port="${1:-}" pid=""
  if command -v lsof >/dev/null 2>&1; then
    pid="$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null | head -n 1 || true)"
  fi
  if [[ -z "$pid" ]] && command -v ss >/dev/null 2>&1; then
    pid="$(ss -ltnp 2>/dev/null \
      | awk -v p=":$port" '$4 ~ p "$" { print }' \
      | sed -n 's/.*pid=\([0-9][0-9]*\).*/\1/p' \
      | head -n 1 || true)"
  fi
  printf '%s' "$pid"
  return 0
}

port_listening() {
  local port="${1:-}"
  if [[ -n "$(port_pid "$port")" ]]; then
    return 0
  fi
  # Last resort when neither lsof nor ss is available or permitted.
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    return 0
  fi
  return 1
}

pid_matches_component() {
  local pid="${1:-}" comp="${2:-}" cmd
  cmd="$(proc_cmd "$pid")" || return 1
  [[ -n "$cmd" ]] || return 1
  case "$comp" in
    proxy)
      [[ "$cmd" == *"tsx"*"src/server/main.ts"* || "$cmd" == *"npm"*"run server"* ]]
      ;;
    app)
      [[ "$cmd" == *"expo start"* || "$cmd" == *"npx expo"* || "$cmd" =~ node.*expo ]]
      ;;
    *)
      return 1
      ;;
  esac
}

# Print a PID and all of its descendants, children first.
collect_tree() {
  local pid="${1:-}" child
  if command -v pgrep >/dev/null 2>&1; then
    for child in $(pgrep -P "$pid" 2>/dev/null || true); do
      collect_tree "$child"
    done
  fi
  printf '%s\n' "$pid"
}

stop_tree() {
  local pid="${1:-}" pids p i
  [[ -n "$pid" ]] || return 0
  pids="$(collect_tree "$pid")"

  while IFS= read -r p; do
    [[ -n "$p" ]] || continue
    kill -TERM "$p" 2>/dev/null || true
  done <<< "$pids"

  i=0
  while is_alive "$pid" && (( i < 30 )); do
    sleep 0.1
    i=$((i + 1))
  done

  if is_alive "$pid"; then
    while IFS= read -r p; do
      [[ -n "$p" ]] || continue
      kill -KILL "$p" 2>/dev/null || true
    done <<< "$pids"
    sleep 0.3
  fi
}

wait_port_free() {
  local port="${1:-}" i=0
  while port_listening "$port" && (( i < 50 )); do
    sleep 0.1
    i=$((i + 1))
  done
  ! port_listening "$port"
}

# ---------------------------------------------------------------------------
# Health checks
# ---------------------------------------------------------------------------

proxy_health() {
  local body
  body="$(curl -fsS --max-time 2 "http://localhost:$PORT/health" 2>/dev/null)" || return 1
  grep -q '"ok"[[:space:]]*:[[:space:]]*true' <<< "$body"
}

metro_health() {
  local body
  body="$(curl -fsS --max-time 2 "http://localhost:$METRO_PORT/status" 2>/dev/null)" || return 1
  grep -q 'packager-status:running' <<< "$body"
}

# ---------------------------------------------------------------------------
# Start
# ---------------------------------------------------------------------------

start_proxy() {
  local pid existing i

  if pid="$(read_pid "$SERVER_PID_FILE")" && is_alive "$pid"; then
    info "Proxy already running (pid $pid); skipping."
    return 0
  fi
  rm -f "$SERVER_PID_FILE"

  existing="$(port_pid "$PORT")"
  if [[ -n "$existing" ]]; then
    if pid_matches_component "$existing" proxy; then
      info "Proxy already listening on port $PORT (pid $existing); skipping."
      printf '%s\n' "$existing" > "$SERVER_PID_FILE"
      return 0
    fi
    warn "Port $PORT is already in use by PID $existing ($(proc_cmd "$existing" || echo unknown)); not starting the proxy."
    return 1
  fi

  : > "$LOG_DIR/server.log"
  info "Starting proxy on port $PORT (log: .run/logs/server.log)..."
  nohup npm run server >>"$LOG_DIR/server.log" 2>&1 &
  pid=$!
  printf '%s\n' "$pid" > "$SERVER_PID_FILE"

  i=0
  while (( i < 300 )); do
    if proxy_health; then
      ok "Proxy ready at http://localhost:$PORT"
      return 0
    fi
    if ! is_alive "$pid"; then
      error "Proxy exited during startup. Last log lines:"
      tail -n 20 "$LOG_DIR/server.log" >&2 || true
      rm -f "$SERVER_PID_FILE"
      return 1
    fi
    sleep 0.1
    i=$((i + 1))
  done

  error "Proxy did not become healthy within 30s. See .run/logs/server.log"
  stop_tree "$pid" || true
  rm -f "$SERVER_PID_FILE"
  return 1
}

start_app() {
  local pid existing i

  if pid="$(read_pid "$APP_PID_FILE")" && is_alive "$pid"; then
    info "Expo already running (pid $pid); skipping."
    return 0
  fi
  rm -f "$APP_PID_FILE"

  existing="$(port_pid "$METRO_PORT")"
  if [[ -n "$existing" ]]; then
    if pid_matches_component "$existing" app; then
      info "Metro already listening on port $METRO_PORT (pid $existing); skipping."
      printf '%s\n' "$existing" > "$APP_PID_FILE"
      return 0
    fi
    warn "Port $METRO_PORT is already in use by PID $existing ($(proc_cmd "$existing" || echo unknown)); not starting Expo."
    return 0
  fi

  : > "$LOG_DIR/app.log"
  info "Starting Expo on port $METRO_PORT (log: .run/logs/app.log)..."
  nohup npx expo start --dev-client --port "$METRO_PORT" >>"$LOG_DIR/app.log" 2>&1 &
  pid=$!
  printf '%s\n' "$pid" > "$APP_PID_FILE"

  i=0
  while (( i < 600 )); do
    if metro_health; then
      ok "Metro ready at http://localhost:$METRO_PORT"
      return 0
    fi
    if ! is_alive "$pid"; then
      warn "Expo exited during startup. See .run/logs/app.log"
      rm -f "$APP_PID_FILE"
      return 0
    fi
    sleep 0.1
    i=$((i + 1))
  done

  warn "Metro did not report ready within 60s; it may still be starting. See .run/logs/app.log"
  return 0
}

cmd_up() {
  local mock=false start_server=true start_app=true

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --mock) mock=true ;;
      --no-server) start_server=false ;;
      --no-app) start_app=false ;;
      -h|--help) cmd_help; return 0 ;;
      *) die "Unknown option for up: $1" ;;
    esac
    shift
  done

  mkdir -p "$LOG_DIR"

  if [[ "$mock" == true ]]; then
    export EXPO_PUBLIC_MOCK_MODE=true
    export STUB_MODE=true
    info "Mock mode enabled (EXPO_PUBLIC_MOCK_MODE=true, STUB_MODE=true)."
  fi

  if [[ "$start_server" == true ]]; then
    start_proxy || die "Proxy failed to start. See .run/logs/server.log."
  else
    info "Skipping proxy (--no-server)."
  fi

  if [[ "$start_app" == true ]]; then
    start_app
  else
    info "Skipping Expo (--no-app)."
  fi

  if [[ "$start_server" == true && "$start_app" == true ]]; then
    ok "Up. Proxy: http://localhost:$PORT  Metro: http://localhost:$METRO_PORT"
  elif [[ "$start_server" == true ]]; then
    ok "Up. Proxy: http://localhost:$PORT"
  elif [[ "$start_app" == true ]]; then
    ok "Up. Metro: http://localhost:$METRO_PORT"
  else
    ok "Up. Nothing started (--no-server --no-app)."
  fi
  info "Inspect with './scripts/dev.sh status'; stop with './scripts/dev.sh down'."
}

# ---------------------------------------------------------------------------
# Stop
# ---------------------------------------------------------------------------

stop_component() {
  local label="${1:-}" pid_file="${2:-}" port="${3:-}" comp="${4:-}"
  local pid="" owner acted=false

  if pid="$(read_pid "$pid_file")"; then
    if is_alive "$pid"; then
      if pid_matches_component "$pid" "$comp"; then
        info "Stopping $label (pid $pid)..."
        stop_tree "$pid"
        acted=true
      else
        warn "$label PID $pid does not look like our process ($(proc_cmd "$pid" || echo unknown)); leaving it alone."
      fi
    else
      info "Removing stale $label PID file (pid $pid is not running)."
    fi
  fi
  rm -f "$pid_file"

  if port_listening "$port"; then
    owner="$(port_pid "$port")"
    if [[ -n "$owner" ]]; then
      if pid_matches_component "$owner" "$comp"; then
        info "Port $port is held by $label (pid $owner); stopping it."
        stop_tree "$owner"
        acted=true
      else
        warn "Port $port is in use by PID $owner ($(proc_cmd "$owner" || echo unknown)), which is not our $label; leaving it alone."
      fi
    else
      warn "Port $port is listening but its owner could not be identified; leaving it alone."
    fi
  elif [[ "$acted" == false ]]; then
    info "$label is not running."
  fi

  return 0
}

cmd_down() {
  info "Stopping Expo..."
  stop_component "Expo" "$APP_PID_FILE" "$METRO_PORT" "app"

  info "Stopping proxy..."
  stop_component "proxy" "$SERVER_PID_FILE" "$PORT" "proxy"

  if wait_port_free "$METRO_PORT"; then
    ok "Port $METRO_PORT is free."
  else
    warn "Port $METRO_PORT is still in use; inspect with: lsof -i :$METRO_PORT"
  fi

  if wait_port_free "$PORT"; then
    ok "Port $PORT is free."
  else
    warn "Port $PORT is still in use; inspect with: lsof -i :$PORT"
  fi

  ok "Down."
}

# ---------------------------------------------------------------------------
# Restart
# ---------------------------------------------------------------------------

cmd_restart() {
  local mock=false

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --mock) mock=true ;;
      -h|--help) cmd_help; return 0 ;;
      *) die "Unknown option for restart: $1" ;;
    esac
    shift
  done

  cmd_down
  if [[ "$mock" == true ]]; then
    cmd_up --mock
  else
    cmd_up
  fi
}

# ---------------------------------------------------------------------------
# Status
# ---------------------------------------------------------------------------

cmd_status() {
  local spid="-" apid="-" spid_value apid_value
  local plisten="no" mlisten="no" phealth="down" mhealth="down"

  if spid_value="$(read_pid "$SERVER_PID_FILE")" && is_alive "$spid_value"; then
    spid="$spid_value"
  fi
  if apid_value="$(read_pid "$APP_PID_FILE")" && is_alive "$apid_value"; then
    apid="$apid_value"
  fi

  if port_listening "$PORT"; then plisten="yes"; fi
  if port_listening "$METRO_PORT"; then mlisten="yes"; fi
  if proxy_health; then phealth="ok"; fi
  if metro_health; then mhealth="ok"; fi

  printf '%-10s %-8s %-6s %-7s %-7s %s\n' \
    "COMPONENT" "PID" "PORT" "LISTEN" "HEALTH" "LOG"
  printf '%-10s %-8s %-6s %-7s %-7s %s\n' \
    "proxy" "$spid" "$PORT" "$plisten" "$phealth" ".run/logs/server.log"
  printf '%-10s %-8s %-6s %-7s %-7s %s\n' \
    "app" "$apid" "$METRO_PORT" "$mlisten" "$mhealth" ".run/logs/app.log"

  if [[ -f "$SERVER_PID_FILE" && "$spid" == "-" ]]; then
    warn "Stale proxy PID file: .run/server.pid"
  fi
  if [[ -f "$APP_PID_FILE" && "$apid" == "-" ]]; then
    warn "Stale app PID file: .run/app.pid"
  fi

  if [[ "$phealth" == "ok" && "$mhealth" == "ok" ]]; then
    return 0
  fi
  return 1
}

# ---------------------------------------------------------------------------
# Logs
# ---------------------------------------------------------------------------

cmd_logs() {
  local target="app" follow=false arg file

  for arg in "$@"; do
    case "$arg" in
      app|server) target="$arg" ;;
      -f|--follow) follow=true ;;
      -h|--help) cmd_help; return 0 ;;
      *) die "Unknown logs option: $arg" ;;
    esac
  done

  if [[ "$target" == "server" ]]; then
    file="$LOG_DIR/server.log"
  else
    file="$LOG_DIR/app.log"
  fi

  if [[ ! -f "$file" ]]; then
    warn "No log file at ${file#"$ROOT"/} yet. Start it with './scripts/dev.sh up'."
    return 1
  fi

  if [[ "$follow" == true ]]; then
    tail -n 80 -f "$file"
  else
    tail -n 80 "$file"
  fi
}

# ---------------------------------------------------------------------------
# Native rebuild
# ---------------------------------------------------------------------------

cmd_rebuild() {
  local platform="${1:-}"

  case "$platform" in
    ios|android|both) ;;
    *)
      die "Usage: ./scripts/dev.sh rebuild [ios|android|both]"
      ;;
  esac

  warn "Native config changes need a fresh development build; a Metro reload is not enough."
  info "Stopping the Expo dev server before rebuilding..."
  stop_component "Expo" "$APP_PID_FILE" "$METRO_PORT" "app"

  info "Running: npx expo prebuild --clean"
  npx expo prebuild --clean

  case "$platform" in
    ios)
      info "Running: npx expo run:ios"
      npx expo run:ios
      ;;
    android)
      info "Running: npx expo run:android"
      npx expo run:android
      ;;
    both)
      info "Running: npx expo run:ios"
      npx expo run:ios
      info "Running: npx expo run:android"
      npx expo run:android
      ;;
  esac
}

# ---------------------------------------------------------------------------
# Doctor
# ---------------------------------------------------------------------------

cmd_doctor() {
  local node_version npm_version env_state spid="-" apid="-" spid_value apid_value
  local plisten="no" mlisten="no" phealth="down" mhealth="down" next_step

  if command -v node >/dev/null 2>&1; then
    node_version="$(node -v 2>/dev/null || echo unknown)"
  else
    node_version="not found"
  fi
  if command -v npm >/dev/null 2>&1; then
    npm_version="$(npm -v 2>/dev/null || echo unknown)"
  else
    npm_version="not found"
  fi
  if [[ -f "$ROOT/.env" ]]; then env_state="present"; else env_state="missing (copy .env.example)"; fi

  if spid_value="$(read_pid "$SERVER_PID_FILE")" && is_alive "$spid_value"; then spid="$spid_value"; fi
  if apid_value="$(read_pid "$APP_PID_FILE")" && is_alive "$apid_value"; then apid="$apid_value"; fi

  if port_listening "$PORT"; then plisten="yes"; fi
  if port_listening "$METRO_PORT"; then mlisten="yes"; fi
  if proxy_health; then phealth="ok"; fi
  if metro_health; then mhealth="ok"; fi

  printf 'node:        %s\n' "$node_version"
  printf 'npm:         %s\n' "$npm_version"
  printf '.env:        %s\n' "$env_state"
  printf 'pid files:   proxy .run/server.pid (%s), app .run/app.pid (%s)\n' \
    "$([[ -f "$SERVER_PID_FILE" ]] && echo present || echo missing)" \
    "$([[ -f "$APP_PID_FILE" ]] && echo present || echo missing)"
  printf 'proxy:       port %s, listening %s, pid %s, health %s, log .run/logs/server.log\n' \
    "$PORT" "$plisten" "$spid" "$phealth"
  printf 'metro:       port %s, listening %s, pid %s, status %s, log .run/logs/app.log\n' \
    "$METRO_PORT" "$mlisten" "$apid" "$mhealth"

  if [[ "$phealth" == "ok" && "$mhealth" == "ok" ]]; then
    next_step="open the dev client, or run ./scripts/dev.sh status"
  elif [[ "$phealth" != "ok" && "$mhealth" != "ok" ]]; then
    next_step="run ./scripts/dev.sh up --mock"
  elif [[ "$phealth" != "ok" ]]; then
    next_step="run ./scripts/dev.sh up --mock --no-app (proxy only)"
  else
    next_step="run ./scripts/dev.sh logs app -f to inspect Metro"
  fi
  printf 'next:        %s\n' "$next_step"
}

# ---------------------------------------------------------------------------
# Help
# ---------------------------------------------------------------------------

cmd_help() {
  cat <<'EOF'
Usage: ./scripts/dev.sh <command> [options]

Commands:
  up [--mock] [--no-server] [--no-app]   Start the proxy and Expo dev server
  down | stop                            Stop Expo, then the proxy
  restart [--mock]                       Stop both, then start them again
  status                                 Show PID, port, health, and log per process
  logs [app|server] [-f|--follow]        Tail 80 log lines (default: app)
  rebuild [ios|android|both]             Prebuild and run a native dev build
  doctor                                 Print environment and health diagnostics
  help                                   Show this help

Options:
  --mock       Export EXPO_PUBLIC_MOCK_MODE=true and STUB_MODE=true
  --no-server  Skip the companion proxy
  --no-app     Skip Expo (useful for a proxy-only smoke test)

Environment:
  PORT         Proxy port (default 8787)
  METRO_PORT   Metro port (default 8081)
  .env         Loaded automatically when present; secrets are never printed

Examples:
  ./scripts/dev.sh up --mock
  ./scripts/dev.sh status
  ./scripts/dev.sh logs server -f
  ./scripts/dev.sh rebuild ios

State:
  PID files and logs live under .run/ and are gitignored.
EOF
}

# ---------------------------------------------------------------------------
# Dispatch
# ---------------------------------------------------------------------------

main() {
  local cmd="${1:-help}"
  if [[ $# -gt 0 ]]; then
    shift
  fi

  case "$cmd" in
    up|start) cmd_up "$@" ;;
    down|stop) cmd_down "$@" ;;
    restart) cmd_restart "$@" ;;
    status) cmd_status "$@" ;;
    logs) cmd_logs "$@" ;;
    rebuild) cmd_rebuild "$@" ;;
    doctor) cmd_doctor "$@" ;;
    help|-h|--help) cmd_help ;;
    *)
      error "Unknown command: $cmd"
      cmd_help >&2
      exit 1
      ;;
  esac
}

main "$@"
