#!/usr/bin/env bash
set -euo pipefail

# WJF-lite One-Line Installer
# Installs the lightweight Rust + Vanilla JS/HTML/CSS backend on cPanel or Linux VPS.

INSTALL_DIR="${WJF_HOME:-$HOME/wjf-lite}"
PORT="${WJF_PORT:-8080}"
PUBLIC_HTML="${WJF_PUBLIC_HTML:-$HOME/public_html}"
BUNDLE_URL="${WJF_BUNDLE_URL:-http://localhost:3000/api/bundle}"

echo "==> Installing WJF-lite into $INSTALL_DIR"
mkdir -p "$INSTALL_DIR/src" "$INSTALL_DIR/static" "$INSTALL_DIR/data" "$PUBLIC_HTML"

if ! command -v cargo >/dev/null 2>&1; then
  echo "==> Rust toolchain not found; installing rustup (minimal profile)..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  # shellcheck source=/dev/null
  source "$HOME/.cargo/env"
fi

echo "==> Fetching WJF-lite Rust + Vanilla JS/HTML/CSS sources..."
curl -fsSL "$BUNDLE_URL?file=Cargo.toml" -o "$INSTALL_DIR/Cargo.toml"
curl -fsSL "$BUNDLE_URL?file=src/main.rs" -o "$INSTALL_DIR/src/main.rs"
curl -fsSL "$BUNDLE_URL?file=static/admin123.html" -o "$INSTALL_DIR/static/admin123.html"
curl -fsSL "$BUNDLE_URL?file=static/admin123.css" -o "$INSTALL_DIR/static/admin123.css"
curl -fsSL "$BUNDLE_URL?file=static/admin123.js" -o "$INSTALL_DIR/static/admin123.js"

echo "==> Compiling release binary (optimized for minimal RAM footprint)..."
(cd "$INSTALL_DIR" && cargo build --release)

BIN_PATH="$INSTALL_DIR/target/release/wjf-lite"

if [ -d "$HOME/public_html" ] && [ ! -f "$HOME/public_html/.htaccess" ]; then
  cat > "$HOME/public_html/.htaccess" <<EOF
RewriteEngine On
RewriteRule ^admin123(.*)$ http://127.0.0.1:${PORT}/admin123\$1 [P,L]
RewriteRule ^api/(.*)$ http://127.0.0.1:${PORT}/api/\$1 [P,L]
EOF
  echo "==> Configured cPanel public_html/.htaccess reverse proxy for /admin123 and /api/*"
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

DOMAIN="${HOSTNAME:-localhost}"
echo ""
echo "============================================================"
echo "  WJF-lite is installed and running!"
echo "  Admin Dashboard: https://${DOMAIN}/admin123"
echo "  Local Endpoint:  http://127.0.0.1:${PORT}/admin123"
echo "============================================================"
