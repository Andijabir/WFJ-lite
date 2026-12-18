#!/usr/bin/env bash
set -euo pipefail

# WJF-lite One-Line Installer for Ubuntu Linux & cPanel
# Repo: https://github.com/Andijabir/WFJ-lite

INSTALL_DIR="${WJF_HOME:-$HOME/wjf-lite}"
PORT="${WJF_PORT:-8080}"
PUBLIC_HTML="${WJF_PUBLIC_HTML:-$HOME/public_html}"
GITHUB_REPO="${WJF_GITHUB_REPO:-Andijabir/WFJ-lite}"
GITHUB_BRANCH="${WJF_GITHUB_BRANCH:-main}"
RAW_BASE="https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}"
BUNDLE_URL="${WJF_BUNDLE_URL:-}"

echo "==> Installing WJF-lite into $INSTALL_DIR"
mkdir -p "$INSTALL_DIR/src" "$INSTALL_DIR/static" "$INSTALL_DIR/data" "$PUBLIC_HTML"

SUDO_CMD=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO_CMD="sudo"
fi

curl_dl() {
  local url="$1"
  local out="${2:-}"
  if [ -n "$out" ]; then
    curl -4 -fsSL --connect-timeout 15 --max-time 120 "$url" -o "$out" || \
      curl -fsSL --connect-timeout 15 --max-time 120 "$url" -o "$out"
  else
    curl -4 -fsSL --connect-timeout 15 --max-time 120 "$url" || \
      curl -fsSL --connect-timeout 15 --max-time 120 "$url"
  fi
}

install_system_deps() {
  local need_pkg=0
  command -v curl >/dev/null 2>&1 || need_pkg=1
  command -v cc >/dev/null 2>&1 || need_pkg=1
  if [ "$need_pkg" -eq 0 ]; then
    return 0
  fi

  echo "==> Installing system build dependencies (curl, gcc/build-essential)..."
  if command -v apt-get >/dev/null 2>&1; then
    $SUDO_CMD apt-get update -y
    $SUDO_CMD apt-get install -y build-essential curl pkg-config ca-certificates
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO_CMD dnf install -y gcc make curl pkgconf-pkg-config ca-certificates
  elif command -v yum >/dev/null 2>&1; then
    $SUDO_CMD yum install -y gcc make curl pkgconfig ca-certificates
  else
    echo "ERROR: Please install curl and a C compiler (gcc/build-essential) and re-run." >&2
    exit 1
  fi
}

install_rust_toolchain() {
  export PATH="$HOME/.cargo/bin:$PATH"
  if command -v cargo >/dev/null 2>&1; then
    return 0
  fi

  echo "==> Installing Rust toolchain (trying IPv4 rustup, direct binary, then OS packages)..."

  # 1. Try sh.rustup.rs over IPv4 with fast timeout
  if curl -4 --proto '=https' --tlsv1.2 --connect-timeout 15 --max-time 90 -sSf https://sh.rustup.rs \
      | sh -s -- -y --profile minimal; then
    export PATH="$HOME/.cargo/bin:$PATH"
    [ -f "$HOME/.cargo/env" ] && source "$HOME/.cargo/env"
    if command -v cargo >/dev/null 2>&1; then
      return 0
    fi
  fi

  # 2. Fallback: download rustup-init directly from static.rust-lang.org
  local arch rust_target rustup_tmp
  arch="$(uname -m)"
  case "$arch" in
    x86_64|amd64) rust_target="x86_64-unknown-linux-gnu" ;;
    aarch64|arm64) rust_target="aarch64-unknown-linux-gnu" ;;
    *) rust_target="" ;;
  esac

  if [ -n "$rust_target" ]; then
    rustup_tmp="$(mktemp)"
    if curl -4 --proto '=https' --tlsv1.2 --connect-timeout 15 --max-time 120 -sSf \
        "https://static.rust-lang.org/rustup/dist/${rust_target}/rustup-init" -o "$rustup_tmp"; then
      chmod +x "$rustup_tmp"
      if "$rustup_tmp" -y --profile minimal; then
        rm -f "$rustup_tmp"
        export PATH="$HOME/.cargo/bin:$PATH"
        [ -f "$HOME/.cargo/env" ] && source "$HOME/.cargo/env"
        if command -v cargo >/dev/null 2>&1; then
          return 0
        fi
      fi
    fi
    rm -f "$rustup_tmp"
  fi

  # 3. Fallback: OS package manager (Ubuntu/Debian rustup or cargo+rustc)
  if command -v apt-get >/dev/null 2>&1; then
    echo "==> Falling back to Ubuntu APT Rust packages..."
    $SUDO_CMD apt-get update -y
    if $SUDO_CMD apt-get install -y rustup 2>/dev/null; then
      rustup default stable
    else
      $SUDO_CMD apt-get install -y cargo rustc
    fi
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO_CMD dnf install -y rust cargo
  elif command -v yum >/dev/null 2>&1; then
    $SUDO_CMD yum install -y rust cargo
  fi

  export PATH="$HOME/.cargo/bin:$PATH"
  if ! command -v cargo >/dev/null 2>&1; then
    echo "ERROR: Could not install Rust/Cargo automatically. Please install rustc & cargo and re-run." >&2
    exit 1
  fi
}

install_system_deps
install_rust_toolchain

fetch_file() {
  local rel_path="$1"
  local dest="$2"
  if [ -n "$BUNDLE_URL" ]; then
    curl_dl "${BUNDLE_URL}?file=${rel_path}" "$dest"
    return 0
  fi
  if curl_dl "${RAW_BASE}/${rel_path}" "$dest" 2>/dev/null; then
    return 0
  fi
  if curl_dl "${RAW_BASE}/wjf-lite/${rel_path}" "$dest" 2>/dev/null; then
    return 0
  fi
  echo "ERROR: Could not download ${rel_path} from ${RAW_BASE}." >&2
  exit 1
}

echo "==> Fetching WJF-lite Rust + Vanilla JS/HTML/CSS sources..."
fetch_file "Cargo.toml" "$INSTALL_DIR/Cargo.toml"
fetch_file "src/main.rs" "$INSTALL_DIR/src/main.rs"
fetch_file "static/admin123.html" "$INSTALL_DIR/static/admin123.html"
fetch_file "static/admin123.css" "$INSTALL_DIR/static/admin123.css"
fetch_file "static/admin123.js" "$INSTALL_DIR/static/admin123.js"

echo "==> Compiling release binary (this takes ~1-2 minutes on first run)..."
(cd "$INSTALL_DIR" && CARGO_HTTP_TIMEOUT=60 CARGO_NET_RETRY=3 cargo build --release)

BIN_PATH="$INSTALL_DIR/target/release/wjf-lite"

if [ -f "$INSTALL_DIR/wjf-lite.pid" ]; then
  OLD_PID="$(cat "$INSTALL_DIR/wjf-lite.pid" 2>/dev/null || true)"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    kill "$OLD_PID" || true
    sleep 1
  fi
fi

if [ -d "$HOME/public_html" ] && [ ! -f "$HOME/public_html/.htaccess" ] && [ -w "$HOME/public_html" ]; then
  cat > "$HOME/public_html/.htaccess" <<EOF
RewriteEngine On
RewriteRule ^admin123(.*)$ http://127.0.0.1:${PORT}/admin123\$1 [P,L]
RewriteRule ^api/(.*)$ http://127.0.0.1:${PORT}/api/\$1 [P,L]
EOF
  echo "==> Configured public_html/.htaccess reverse proxy for /admin123 and /api/*"
fi

cat > "$INSTALL_DIR/start-wjf-lite.sh" <<EOF
#!/usr/bin/env bash
export WJF_PORT="${PORT}"
export WJF_DATA_DIR="${INSTALL_DIR}/data"
export WJF_PUBLIC_HTML="${PUBLIC_HTML}"
nohup "${BIN_PATH}" > "${INSTALL_DIR}/wjf-lite.log" 2>&1 &
echo \$! > "${INSTALL_DIR}/wjf-lite.pid"
EOF
chmod +x "$INSTALL_DIR/start-wjf-lite.sh"
"$INSTALL_DIR/start-wjf-lite.sh"

for _ in 1 2 3 4 5; do
  if curl -sf "http://127.0.0.1:${PORT}/api/admin/status" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! curl -sf "http://127.0.0.1:${PORT}/api/admin/status" >/dev/null 2>&1; then
  echo "ERROR: WJF-lite failed to start. Last log lines:" >&2
  tail -n 30 "$INSTALL_DIR/wjf-lite.log" >&2 || true
  exit 1
fi

PUBLIC_IP="$(curl -4 -fsS --max-time 3 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")"

echo ""
echo "============================================================"
echo "  WJF-lite is installed and running!"
echo "  Admin Dashboard: http://${PUBLIC_IP}:${PORT}/admin123"
echo "  Local Endpoint:  http://127.0.0.1:${PORT}/admin123"
echo "  Log file:        ${INSTALL_DIR}/wjf-lite.log"
echo "  Note: If using UFW/cloud firewall, allow TCP port ${PORT}."
echo "============================================================"
