#!/usr/bin/env bash
set -euo pipefail

# WJF-lite One-Line Installer for Cloud Ubuntu Linux & cPanel (Zero external crates)
# Repo: https://github.com/Andijabir/WFJ-lite

INSTALL_DIR="${WJF_HOME:-$HOME/wjf-lite}"
PUBLIC_HTML="${WJF_PUBLIC_HTML:-$HOME/public_html}"
GITHUB_REPO="${WJF_GITHUB_REPO:-Andijabir/WFJ-lite}"
GITHUB_BRANCH="${WJF_GITHUB_BRANCH:-main}"
RAW_BASE="https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}"
BUNDLE_URL="${WJF_BUNDLE_URL:-}"
USER_SPECIFIED_PORT="${WJF_PORT:-}"

echo "==> Installing WJF-lite into $INSTALL_DIR"
mkdir -p "$INSTALL_DIR/src" "$INSTALL_DIR/static" "$INSTALL_DIR/data"

PUBLIC_HTML_EXISTED=0
if [ -d "$PUBLIC_HTML" ]; then
  PUBLIC_HTML_EXISTED=1
fi
mkdir -p "$PUBLIC_HTML"

SUDO_CMD=""
CAN_SUDO=0
if [ "$(id -u)" -eq 0 ]; then
  CAN_SUDO=1
elif command -v sudo >/dev/null 2>&1; then
  if sudo -n true 2>/dev/null; then
    SUDO_CMD="sudo"
    CAN_SUDO=1
  elif groups 2>/dev/null | grep -qE '\b(sudo|wheel|admin|root)\b' && [ -e /dev/tty ]; then
    if sudo -v </dev/tty 2>/dev/null; then
      SUDO_CMD="sudo"
      CAN_SUDO=1
    fi
  fi
fi

can_elevate() {
  [ "$CAN_SUDO" -eq 1 ]
}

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

has_working_cargo() {
  command -v cargo >/dev/null 2>&1 && cargo --version >/dev/null 2>&1 && rustc --version >/dev/null 2>&1
}

install_dependencies() {
  export PATH="$HOME/.cargo/bin:$PATH"
  local need_pkg=0
  command -v curl >/dev/null 2>&1 || need_pkg=1
  command -v cc >/dev/null 2>&1 || need_pkg=1
  [ -f /usr/include/sqlite3.h ] || [ -f /usr/local/include/sqlite3.h ] || need_pkg=1
  has_working_cargo || need_pkg=1

  if [ "$need_pkg" -eq 0 ]; then
    return 0
  fi

  echo "==> Installing system dependencies (build tools, SQLite3 dev headers, Rust)..."
  if command -v apt-get >/dev/null 2>&1 && can_elevate; then
    $SUDO_CMD apt-get purge -y rustup >/dev/null 2>&1 || true
    $SUDO_CMD apt-get update -y
    $SUDO_CMD apt-get install -y build-essential curl pkg-config ca-certificates libsqlite3-dev cargo rustc libcap2-bin
  elif command -v dnf >/dev/null 2>&1 && can_elevate; then
    $SUDO_CMD dnf install -y gcc make curl pkgconf-pkg-config ca-certificates sqlite-devel cargo rust libcap || true
  elif command -v yum >/dev/null 2>&1 && can_elevate; then
    $SUDO_CMD yum install -y gcc make curl pkgconfig ca-certificates sqlite-devel cargo rust libcap || true
  elif ! has_working_cargo; then
    echo "==> No root package access; checking user-space rustup..."
  fi

  export PATH="$HOME/.cargo/bin:$PATH"
  if ! has_working_cargo; then
    echo "==> OS package repo lacked cargo/rustc; falling back to rustup..."
    curl -4 --proto '=https' --tlsv1.2 --connect-timeout 15 --max-time 120 -sSf https://sh.rustup.rs \
      | sh -s -- -y --profile minimal
    export PATH="$HOME/.cargo/bin:$PATH"
    [ -f "$HOME/.cargo/env" ] && source "$HOME/.cargo/env"
  fi

  if ! has_working_cargo; then
    echo "ERROR: Could not install a working Rust compiler (cargo + rustc)." >&2
    exit 1
  fi
}

cleanup_stale_cargo_mirror() {
  if [ -f "$HOME/.cargo/config.toml" ] && grep -q "rsproxy-sparse" "$HOME/.cargo/config.toml" 2>/dev/null; then
    rm -f "$HOME/.cargo/config.toml"
  fi
  rm -f "$INSTALL_DIR/Cargo.lock"
}

install_dependencies
cleanup_stale_cargo_mirror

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

echo "==> Fetching WJF-lite zero-crate Rust + Vanilla JS/HTML/CSS sources..."
fetch_file "Cargo.toml" "$INSTALL_DIR/Cargo.toml"
fetch_file "build.rs" "$INSTALL_DIR/build.rs"
fetch_file "src/main.rs" "$INSTALL_DIR/src/main.rs"
fetch_file "src/crypto.rs" "$INSTALL_DIR/src/crypto.rs"
fetch_file "src/json.rs" "$INSTALL_DIR/src/json.rs"
fetch_file "src/sqlite.rs" "$INSTALL_DIR/src/sqlite.rs"
fetch_file "static/admin123.html" "$INSTALL_DIR/static/admin123.html"
fetch_file "static/admin123.css" "$INSTALL_DIR/static/admin123.css"
fetch_file "static/admin123.js" "$INSTALL_DIR/static/admin123.js"

echo "==> Compiling offline release binary (zero crates.io dependencies)..."
(cd "$INSTALL_DIR" && cargo build --release --offline)

BIN_PATH="$INSTALL_DIR/target/release/wjf-lite"

# Stop any previous WJF-lite process before replacing or re-binding ports
if command -v systemctl >/dev/null 2>&1 && [ -f /etc/systemd/system/wjf-lite.service ] && can_elevate; then
  $SUDO_CMD systemctl stop wjf-lite.service >/dev/null 2>&1 || true
fi
if [ -f "$INSTALL_DIR/wjf-lite.pid" ]; then
  OLD_PID="$(cat "$INSTALL_DIR/wjf-lite.pid" 2>/dev/null || true)"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    kill "$OLD_PID" || true
    sleep 1
  fi
fi

port_in_use() {
  local p="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -tlnH 2>/dev/null | grep -qE "[:.]${p}[[:space:]]" && return 0
  elif command -v lsof >/dev/null 2>&1; then
    lsof -iTCP:"${p}" -sTCP:LISTEN -t >/dev/null 2>&1 && return 0
  elif command -v curl >/dev/null 2>&1; then
    curl -s --max-time 1 "http://127.0.0.1:${p}/" >/dev/null 2>&1 && return 0
  fi
  return 1
}

# Decide port: bind 80 directly on bare VPS when free and permitted; else 8080 behind proxy
PORT="${USER_SPECIFIED_PORT:-8080}"
DIRECT_HTTP=0

if [ -z "$USER_SPECIFIED_PORT" ] && ! port_in_use 80 && can_elevate; then
  if [ "$(id -u)" -eq 0 ]; then
    PORT="80"
    DIRECT_HTTP=1
  else
    if ! command -v setcap >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
      $SUDO_CMD apt-get install -y libcap2-bin >/dev/null 2>&1 || true
    fi
    if command -v setcap >/dev/null 2>&1 && $SUDO_CMD setcap 'cap_net_bind_service=+ep' "$BIN_PATH" 2>/dev/null; then
      PORT="80"
      DIRECT_HTTP=1
    fi
  fi
fi

# Start WJF-lite (systemd on VPS if available, else nohup)
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ] && can_elevate; then
  RUN_USER="$(id -un)"
  $SUDO_CMD tee /etc/systemd/system/wjf-lite.service >/dev/null <<EOF
[Unit]
Description=WJF-lite Control Plane & MCP Server
After=network.target

[Service]
Type=simple
User=${RUN_USER}
WorkingDirectory=${INSTALL_DIR}
Environment=WJF_PORT=${PORT}
Environment=WJF_DATA_DIR=${INSTALL_DIR}/data
Environment=WJF_PUBLIC_HTML=${PUBLIC_HTML}
ExecStart=${BIN_PATH}
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
  $SUDO_CMD systemctl daemon-reload
  $SUDO_CMD systemctl enable --now wjf-lite.service
else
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
fi

for _ in 1 2 3 4 5; do
  if curl -sf "http://127.0.0.1:${PORT}/api/admin/status" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! curl -sf "http://127.0.0.1:${PORT}/api/admin/status" >/dev/null 2>&1; then
  echo "ERROR: WJF-lite failed to start. Last log lines:" >&2
  tail -n 30 "$INSTALL_DIR/wjf-lite.log" >&2 || journalctl -u wjf-lite -n 30 --no-pager >&2 || true
  exit 1
fi

# Expose /admin123 and /api/* on standard port 80/443 if Nginx/Apache/cPanel owns port 80
PUBLIC_EXPOSED_VIA="direct"
if [ "$DIRECT_HTTP" -eq 0 ]; then
  # 1. Nginx on Cloud Linux
  if command -v nginx >/dev/null 2>&1 && [ -d /etc/nginx ] && can_elevate && pgrep -x nginx >/dev/null 2>&1; then
    $SUDO_CMD mkdir -p /etc/nginx/snippets
    $SUDO_CMD tee /etc/nginx/snippets/wjf-lite.conf >/dev/null <<EOF
location ^~ /admin123 {
    proxy_pass http://127.0.0.1:${PORT};
    proxy_http_version 1.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
}
location ^~ /api/ {
    proxy_pass http://127.0.0.1:${PORT};
    proxy_http_version 1.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
}
EOF
    NGINX_UPDATED=0
    for conf in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf; do
      [ -f "$conf" ] || continue
      if grep -q "server_name" "$conf" && ! grep -q "wjf-lite.conf" "$conf"; then
        $SUDO_CMD cp "$conf" "${conf}.wjf.bak"
        $SUDO_CMD awk '
          /^[[:space:]]*server[[:space:]]*\{/ { print; print "    include /etc/nginx/snippets/wjf-lite.conf;"; next }
          { print }
        ' "${conf}.wjf.bak" | $SUDO_CMD tee "$conf" >/dev/null
        NGINX_UPDATED=1
      fi
    done
    if [ "$NGINX_UPDATED" -eq 1 ]; then
      if $SUDO_CMD nginx -t >/dev/null 2>&1; then
        $SUDO_CMD systemctl reload nginx >/dev/null 2>&1 || $SUDO_CMD nginx -s reload
        rm -f /etc/nginx/sites-enabled/*.wjf.bak /etc/nginx/conf.d/*.wjf.bak 2>/dev/null || true
        PUBLIC_EXPOSED_VIA="nginx"
        echo "==> Configured Nginx reverse proxy for /admin123 and /api/*"
      else
        for bak in /etc/nginx/sites-enabled/*.wjf.bak /etc/nginx/conf.d/*.wjf.bak; do
          [ -f "$bak" ] && $SUDO_CMD mv "$bak" "${bak%.wjf.bak}"
        done
      fi
    fi
  fi

  # 2. Apache2 / httpd on Cloud Linux
  if [ "$PUBLIC_EXPOSED_VIA" = "direct" ] && command -v apache2ctl >/dev/null 2>&1 && [ -d /etc/apache2 ] && can_elevate && pgrep -x apache2 >/dev/null 2>&1; then
    $SUDO_CMD a2enmod proxy proxy_http rewrite >/dev/null 2>&1 || true
    $SUDO_CMD tee /etc/apache2/conf-available/wjf-lite.conf >/dev/null <<EOF
ProxyPreserveHost On
ProxyPass /admin123 http://127.0.0.1:${PORT}/admin123
ProxyPassReverse /admin123 http://127.0.0.1:${PORT}/admin123
ProxyPass /api/ http://127.0.0.1:${PORT}/api/
ProxyPassReverse /api/ http://127.0.0.1:${PORT}/api/
EOF
    $SUDO_CMD a2enconf wjf-lite >/dev/null 2>&1 || true
    if $SUDO_CMD apache2ctl configtest >/dev/null 2>&1; then
      $SUDO_CMD systemctl reload apache2 >/dev/null 2>&1 || $SUDO_CMD apache2ctl graceful
      PUBLIC_EXPOSED_VIA="apache"
      echo "==> Configured Apache reverse proxy for /admin123 and /api/*"
    fi
  fi

  # 3. Shared cPanel / public_html bridge (works on port 80/443 without root or mod_proxy)
  if [ "$PUBLIC_EXPOSED_VIA" = "direct" ] && { [ -d /usr/local/cpanel ] || [ "$PUBLIC_HTML_EXISTED" -eq 1 ]; } && [ -w "$PUBLIC_HTML" ]; then
    if command -v php >/dev/null 2>&1; then
      cat > "$PUBLIC_HTML/_wjf_proxy.php" <<PHPEOF
<?php
\$uri = \$_SERVER['REQUEST_URI'] ?? '/';
\$path = parse_url(\$uri, PHP_URL_PATH) ?? '/';
if (!preg_match('#^/(admin123(/.*)?|api/.*)\$#', \$path)) {
    http_response_code(404);
    exit('Not found');
}
\$target = 'http://127.0.0.1:${PORT}' . \$uri;
\$headers = [];
foreach (['CONTENT_TYPE' => 'Content-Type', 'HTTP_AUTHORIZATION' => 'Authorization', 'REDIRECT_HTTP_AUTHORIZATION' => 'Authorization'] as \$k => \$h) {
    if (!empty(\$_SERVER[\$k])) \$headers[\$h] = \$h . ': ' . \$_SERVER[\$k];
}
\$body = file_get_contents('php://input');
\$ctx = stream_context_create([
    'http' => [
        'method' => \$_SERVER['REQUEST_METHOD'] ?? 'GET',
        'header' => implode("\r\n", array_values(\$headers)),
        'content' => \$body !== false ? \$body : '',
        'ignore_errors' => true,
        'timeout' => 30,
    ],
]);
\$resp = @file_get_contents(\$target, false, \$ctx);
\$status = 502;
if (!empty(\$http_response_header) && preg_match('#HTTP/\S+\s+(\d+)#', \$http_response_header[0], \$m)) {
    \$status = (int)\$m[1];
}
http_response_code(\$status);
if (!empty(\$http_response_header)) {
    foreach (\$http_response_header as \$hline) {
        if (stripos(\$hline, 'Content-Type:') === 0 || stripos(\$hline, 'Cache-Control:') === 0) {
            header(\$hline);
        }
    }
}
echo \$resp !== false ? \$resp : json_encode(['error' => 'WJF-lite backend unreachable']);
PHPEOF
      cat > "$PUBLIC_HTML/.htaccess" <<'HTEOF'
RewriteEngine On
RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]
RewriteRule ^admin123(/.*)?$ _wjf_proxy.php [L,QSA]
RewriteRule ^api/(.*)$ _wjf_proxy.php [L,QSA]
HTEOF
      PUBLIC_EXPOSED_VIA="cpanel-php"
      echo "==> Configured cPanel public_html PHP bridge for /admin123 and /api/*"
    else
      cat > "$PUBLIC_HTML/.htaccess" <<EOF
RewriteEngine On
RewriteRule ^admin123(.*)$ http://127.0.0.1:${PORT}/admin123\$1 [P,L]
RewriteRule ^api/(.*)$ http://127.0.0.1:${PORT}/api/\$1 [P,L]
EOF
      PUBLIC_EXPOSED_VIA="htaccess-proxy"
      echo "==> Configured public_html/.htaccess reverse proxy for /admin123 and /api/*"
    fi
  fi
fi

# Open firewall port automatically if UFW is active
if command -v ufw >/dev/null 2>&1 && can_elevate; then
  if $SUDO_CMD ufw status 2>/dev/null | grep -q "Status: active"; then
    $SUDO_CMD ufw allow "${PORT}/tcp" >/dev/null 2>&1 || true
    if [ "$PUBLIC_EXPOSED_VIA" = "nginx" ] || [ "$PUBLIC_EXPOSED_VIA" = "apache" ]; then
      $SUDO_CMD ufw allow "80/tcp" >/dev/null 2>&1 || true
    fi
  fi
fi

# Detect best reachable domain or public IPv4
HOST_DOMAIN=""
if [ -r /etc/userdomains ]; then
  HOST_DOMAIN="$(awk -v u="$(id -un)" '$2 == u { gsub(/:$/, "", $1); print $1; exit }' /etc/userdomains 2>/dev/null || true)"
fi
if [ -z "$HOST_DOMAIN" ] && [ -d /etc/nginx ]; then
  HOST_DOMAIN="$(grep -RhoE 'server_name[[:space:]]+[^;]+' /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null | awk '{for(i=2;i<=NF;i++) if($i!="_" && $i!~"localhost") {print $i; exit}}' || true)"
fi

PUBLIC_IP=""
for ip_url in "https://checkip.amazonaws.com" "https://api.ipify.org" "https://icanhazip.com" "https://ifconfig.me/ip"; do
  CANDIDATE="$(curl -4 -fsS --max-time 3 "$ip_url" 2>/dev/null | tr -d '[:space:]' || true)"
  if [[ "$CANDIDATE" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    PUBLIC_IP="$CANDIDATE"
    break
  fi
done
LOCAL_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")"
DISPLAY_HOST="${HOST_DOMAIN:-${PUBLIC_IP:-$LOCAL_IP}}"

URL_PORT_SUFFIX=":${PORT}"
if [ "$PORT" = "80" ] || [ "$PUBLIC_EXPOSED_VIA" = "nginx" ] || [ "$PUBLIC_EXPOSED_VIA" = "apache" ] || [ "$PUBLIC_EXPOSED_VIA" = "cpanel-php" ]; then
  URL_PORT_SUFFIX=""
fi

echo ""
echo "============================================================"
echo "  WJF-lite is installed and running!"
echo "  Admin Dashboard: http://${DISPLAY_HOST}${URL_PORT_SUFFIX}/admin123"
if [ -n "$HOST_DOMAIN" ] && [ -n "$PUBLIC_IP" ]; then
  echo "  By Server IP:    http://${PUBLIC_IP}${URL_PORT_SUFFIX}/admin123"
fi
echo "  Local Endpoint:  http://127.0.0.1:${PORT}/admin123"
if [ -z "$PUBLIC_IP" ] && [[ "$LOCAL_IP" =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.) ]]; then
  echo "  Note: This machine has a private NAT IP (${LOCAL_IP}) and no public IP."
  echo "        If running inside a local VM/sandbox, open localhost via SSH/VM"
  echo "        port-forward: ssh -L ${PORT}:127.0.0.1:${PORT} user@${LOCAL_IP}"
fi
echo "============================================================"
