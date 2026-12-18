mod crypto;
mod json;
mod sqlite;

use crypto::{
    base32_encode, b64url_decode, b64url_encode, ct_eq, fill_random, hash_password, hmac_sha256,
    random_hex, sha256_hex, verify_password, verify_totp,
};
use json::{obj, Json};
use sqlite::{DbConn, Param};
use std::collections::HashMap;
use std::env;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const ADMIN_HTML: &str = include_str!("../static/admin123.html");
const ADMIN_CSS: &str = include_str!("../static/admin123.css");
const ADMIN_JS: &str = include_str!("../static/admin123.js");
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
const ALLOWED_SCOPES: [&str; 4] = [
    "full_access",
    "files:write",
    "routes:manage",
    "storage:manage",
];

struct AppState {
    db: Mutex<DbConn>,
    session_secret: Vec<u8>,
    public_html_dir: PathBuf,
}

struct HttpRequest {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

struct HttpResponse {
    status: u16,
    reason: &'static str,
    content_type: &'static str,
    body: Vec<u8>,
    no_store: bool,
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn is_valid_email(email: &str) -> bool {
    let trimmed = email.trim();
    if trimmed.len() < 3 || trimmed.len() > 254 || trimmed.chars().any(|c| c.is_whitespace()) {
        return false;
    }
    let parts: Vec<&str> = trimmed.split('@').collect();
    parts.len() == 2 && !parts[0].is_empty() && !parts[1].is_empty()
}

fn sign_session(email: &str, jti: &str, exp: i64, secret: &[u8]) -> String {
    let payload = obj(vec![
        ("email", Json::Str(email.to_string())),
        ("jti", Json::Str(jti.to_string())),
        ("exp", Json::Int(exp)),
    ])
    .encode();
    let encoded = b64url_encode(payload.as_bytes());
    let mac = hmac_sha256(secret, encoded.as_bytes());
    let sig = b64url_encode(&mac);
    format!("{}.{}", encoded, sig)
}

fn verify_session(token: &str, secret: &[u8]) -> Option<(String, String, i64)> {
    let (encoded, sig_b64) = token.split_once('.')?;
    let expected = hmac_sha256(secret, encoded.as_bytes());
    let provided = b64url_decode(sig_b64)?;
    if !ct_eq(&expected, &provided) {
        return None;
    }
    let raw = b64url_decode(encoded)?;
    let raw_str = std::str::from_utf8(&raw).ok()?;
    let val = Json::parse(raw_str).ok()?;
    let email = val.get("email")?.as_str()?.to_string();
    let jti = val.get("jti")?.as_str()?.to_string();
    let exp = val.get("exp")?.as_i64()?;
    if exp <= now_secs() {
        return None;
    }
    Some((email, jti, exp))
}

fn confine_path(base: &Path, rel: &str) -> Result<PathBuf, &'static str> {
    if rel.is_empty() || rel.contains('\0') || Path::new(rel).is_absolute() {
        return Err("Invalid relative path");
    }
    let mut out = base.to_path_buf();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(p) => out.push(p),
            Component::CurDir => {}
            _ => return Err("Path traversal is not permitted"),
        }
    }
    if !out.starts_with(base) {
        return Err("Escapes public_html boundary");
    }
    Ok(out)
}

fn reason_phrase(status: u16) -> &'static str {
    match status {
        200 => "OK",
        201 => "Created",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        409 => "Conflict",
        413 => "Payload Too Large",
        500 => "Internal Server Error",
        _ => "OK",
    }
}

fn json_resp(status: u16, body: Json) -> HttpResponse {
    HttpResponse {
        status,
        reason: reason_phrase(status),
        content_type: "application/json; charset=utf-8",
        body: body.encode().into_bytes(),
        no_store: true,
    }
}

fn text_resp(status: u16, content_type: &'static str, body: &str) -> HttpResponse {
    HttpResponse {
        status,
        reason: reason_phrase(status),
        content_type,
        body: body.as_bytes().to_vec(),
        no_store: false,
    }
}

fn read_bearer(req: &HttpRequest) -> Option<String> {
    let val = req.headers.get("authorization")?;
    let trimmed = val.trim();
    if trimmed.len() > 7 && trimmed[..7].eq_ignore_ascii_case("bearer ") {
        Some(trimmed[7..].trim().to_string())
    } else {
        None
    }
}

fn parse_json_body(req: &HttpRequest) -> Result<Json, String> {
    let text = std::str::from_utf8(&req.body).map_err(|_| "Body is not valid UTF-8".to_string())?;
    Json::parse(text)
}

fn init_db(db: &DbConn) {
    db.exec_batch(
        "PRAGMA journal_mode = WAL;
         CREATE TABLE IF NOT EXISTS owner (
           id INTEGER PRIMARY KEY CHECK (id = 1),
           email TEXT NOT NULL,
           password_hash TEXT NOT NULL,
           totp_enabled INTEGER NOT NULL DEFAULT 0,
           totp_secret TEXT,
           totp_pending_secret TEXT,
           claimed_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS sessions (
           jti TEXT PRIMARY KEY,
           email TEXT NOT NULL,
           expires_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS api_keys (
           id TEXT PRIMARY KEY,
           name TEXT NOT NULL,
           prefix TEXT NOT NULL,
           key_hash TEXT NOT NULL UNIQUE,
           scopes_json TEXT NOT NULL,
           created_at TEXT NOT NULL,
           revoked_at TEXT
         );
         CREATE TABLE IF NOT EXISTS mcp_extensions (
           id TEXT PRIMARY KEY,
           name TEXT NOT NULL UNIQUE,
           kind TEXT NOT NULL,
           description TEXT NOT NULL,
           config_json TEXT NOT NULL,
           created_at TEXT NOT NULL
         );",
    )
    .expect("initialize sqlite schema");
}

fn load_or_create_secret(data_dir: &Path) -> Vec<u8> {
    if let Ok(s) = env::var("WJF_SESSION_SECRET") {
        if s.len() >= 16 {
            return s.into_bytes();
        }
    }
    let secret_path = data_dir.join(".session_secret");
    if let Ok(existing) = fs::read(&secret_path) {
        if existing.len() >= 32 {
            return existing;
        }
    }
    let mut buf = vec![0u8; 32];
    fill_random(&mut buf);
    let _ = fs::write(&secret_path, &buf);
    buf
}

fn main() {
    let port = env::var("WJF_PORT").unwrap_or_else(|_| "8080".to_string());
    let data_dir = PathBuf::from(env::var("WJF_DATA_DIR").unwrap_or_else(|_| "./data".into()));
    let public_html =
        PathBuf::from(env::var("WJF_PUBLIC_HTML").unwrap_or_else(|_| "./public_html".into()));
    fs::create_dir_all(&data_dir).expect("create data dir");
    fs::create_dir_all(&public_html).expect("create public_html dir");

    let db = DbConn::open(&data_dir.join("wjf-lite.db")).expect("open sqlite db");
    init_db(&db);
    let secret = load_or_create_secret(&data_dir);

    let state = Arc::new(AppState {
        db: Mutex::new(db),
        session_secret: secret,
        public_html_dir: public_html,
    });

    let addr = format!("0.0.0.0:{}", port);
    let listener = TcpListener::bind(&addr).expect("bind WJF-lite HTTP server");
    println!("WJF-lite listening on http://{}/admin123", addr);

    for stream_res in listener.incoming() {
        let Ok(stream) = stream_res else {
            continue;
        };
        let st = Arc::clone(&state);
        thread::spawn(move || {
            handle_connection(stream, &st);
        });
    }
}

fn read_http_request(stream: &mut TcpStream) -> Result<HttpRequest, u16> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));
    let mut reader = BufReader::new(stream);

    let mut request_line = String::new();
    let n = reader.read_line(&mut request_line).map_err(|_| 400u16)?;
    if n == 0 {
        return Err(400);
    }
    let mut parts = request_line.trim_end_matches(&['\r', '\n'][..]).split_whitespace();
    let method = parts.next().ok_or(400u16)?.to_ascii_uppercase();
    let target = parts.next().ok_or(400u16)?;
    let path = target.split('?').next().unwrap_or("/").to_string();

    let mut headers = HashMap::new();
    let mut header_bytes = 0usize;
    loop {
        let mut line = String::new();
        let bytes_read = reader.read_line(&mut line).map_err(|_| 400u16)?;
        header_bytes += bytes_read;
        if bytes_read == 0 || header_bytes > 65536 {
            return Err(400);
        }
        let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let content_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    if content_len > MAX_BODY_BYTES {
        return Err(413);
    }

    let mut body = vec![0u8; content_len];
    if content_len > 0 {
        reader.read_exact(&mut body).map_err(|_| 400u16)?;
    }

    Ok(HttpRequest {
        method,
        path,
        headers,
        body,
    })
}

fn write_http_response(stream: &mut TcpStream, resp: HttpResponse) {
    let cache_hdr = if resp.no_store {
        "Cache-Control: no-store\r\n"
    } else {
        ""
    };
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nX-Content-Type-Options: nosniff\r\n{}Connection: close\r\n\r\n",
        resp.status,
        resp.reason,
        resp.content_type,
        resp.body.len(),
        cache_hdr
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(&resp.body);
    let _ = stream.flush();
}

fn handle_connection(mut stream: TcpStream, state: &AppState) {
    let req = match read_http_request(&mut stream) {
        Ok(r) => r,
        Err(code) => {
            let resp = json_resp(
                code,
                obj(vec![("error", Json::Str(reason_phrase(code).to_string()))]),
            );
            write_http_response(&mut stream, resp);
            return;
        }
    };

    let resp = dispatch(&req, state);
    write_http_response(&mut stream, resp);
}

fn mime_for_path(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn dispatch(req: &HttpRequest, state: &AppState) -> HttpResponse {
    match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/") => {
            let index_path = state.public_html_dir.join("index.html");
            if let Ok(html) = fs::read_to_string(&index_path) {
                text_resp(200, "text/html; charset=utf-8", &html)
            } else {
                text_resp(
                    200,
                    "text/html; charset=utf-8",
                    "<!doctype html><html><body><h1>WJF-lite</h1><p><a href=\"/admin123\">Open /admin123</a></p></body></html>",
                )
            }
        }
        ("GET", "/admin123") | ("GET", "/admin123/") => {
            text_resp(200, "text/html; charset=utf-8", ADMIN_HTML)
        }
        ("GET", "/admin123/style.css") => text_resp(200, "text/css; charset=utf-8", ADMIN_CSS),
        ("GET", "/admin123/app.js") => {
            text_resp(200, "application/javascript; charset=utf-8", ADMIN_JS)
        }
        ("GET", "/api/admin/status") => handle_status(req, state),
        ("POST", "/api/admin/claim") => handle_claim(req, state),
        ("POST", "/api/admin/login") => handle_login(req, state),
        ("POST", "/api/admin/logout") => handle_logout(req, state),
        ("GET", "/api/admin/keys") => handle_list_keys(req, state),
        ("POST", "/api/admin/keys") => handle_create_key(req, state),
        ("DELETE", "/api/admin/keys") => handle_revoke_key(req, state),
        ("POST", "/api/admin/totp") => handle_totp_setup(req, state),
        ("DELETE", "/api/admin/totp") => handle_totp_disable(req, state),
        ("GET", "/api/admin/extensions") => handle_list_extensions(req, state),
        ("POST", "/api/mcp") => handle_mcp(req, state),
        ("GET", p) if !p.starts_with("/api/") && !p.starts_with("/admin123") => {
            let rel = p.trim_start_matches('/');
            if let Ok(target) = confine_path(&state.public_html_dir, rel) {
                if let Ok(bytes) = fs::read(&target) {
                    return HttpResponse {
                        status: 200,
                        reason: "OK",
                        content_type: mime_for_path(&target),
                        body: bytes,
                        no_store: false,
                    };
                }
            }
            json_resp(404, obj(vec![("error", Json::Str("Not found".into()))]))
        }
        _ => json_resp(404, obj(vec![("error", Json::Str("Not found".into()))])),
    }
}

fn require_auth(req: &HttpRequest, state: &AppState) -> Option<String> {
    let token = read_bearer(req)?;
    let (email, jti, _) = verify_session(&token, &state.session_secret)?;
    let db = state.db.lock().ok()?;
    let now = now_secs();
    let exists = db
        .query_one(
            "SELECT jti FROM sessions WHERE jti = ?1 AND expires_at > ?2",
            &[Param::Text(&jti), Param::Int(now)],
            |r| r.get_text(0),
        )
        .ok()
        .flatten()
        .flatten();
    exists.map(|_| email)
}

fn handle_status(req: &HttpRequest, state: &AppState) -> HttpResponse {
    let owner = {
        let db = state.db.lock().unwrap();
        db.query_one(
            "SELECT email, totp_enabled FROM owner WHERE id = 1",
            &[],
            |r| {
                (
                    r.get_text(0).unwrap_or_default(),
                    r.get_int(1).unwrap_or(0),
                )
            },
        )
        .ok()
        .flatten()
    };

    match owner {
        None => json_resp(
            200,
            obj(vec![
                ("claimed", Json::Bool(false)),
                ("authenticated", Json::Bool(false)),
            ]),
        ),
        Some((email, totp)) => {
            let authed = require_auth(req, state).is_some();
            json_resp(
                200,
                obj(vec![
                    ("claimed", Json::Bool(true)),
                    ("authenticated", Json::Bool(authed)),
                    (
                        "email",
                        if authed {
                            Json::Str(email)
                        } else {
                            Json::Null
                        },
                    ),
                    ("totpEnabled", Json::Bool(totp == 1)),
                ]),
            )
        }
    }
}

fn handle_claim(req: &HttpRequest, state: &AppState) -> HttpResponse {
    let Ok(body) = parse_json_body(req) else {
        return json_resp(400, obj(vec![("error", Json::Str("Invalid JSON body".into()))]));
    };
    let email = body.get("email").and_then(|v| v.as_str()).unwrap_or("").trim();
    let password = body.get("password").and_then(|v| v.as_str()).unwrap_or("");
    let confirm = body
        .get("confirmPassword")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    if !is_valid_email(email) {
        return json_resp(
            400,
            obj(vec![("error", Json::Str("Email must include @".into()))]),
        );
    }
    if password.len() < 6 || password != confirm {
        return json_resp(
            400,
            obj(vec![(
                "error",
                Json::Str("Passwords must match (min 6 chars)".into()),
            )]),
        );
    }

    let hash = hash_password(password);
    let db = state.db.lock().unwrap();
    let exists = db
        .query_one("SELECT id FROM owner WHERE id = 1", &[], |r| r.get_int(0))
        .ok()
        .flatten();
    if exists.is_some() {
        return json_resp(
            409,
            obj(vec![("error", Json::Str("Ownership already claimed".into()))]),
        );
    }

    let ts = now_secs().to_string();
    if db
        .execute(
            "INSERT INTO owner (id, email, password_hash, totp_enabled, claimed_at) VALUES (1, ?1, ?2, 0, ?3)",
            &[Param::Text(email), Param::Text(&hash), Param::Text(&ts)],
        )
        .is_err()
    {
        return json_resp(500, obj(vec![("error", Json::Str("Failed to save owner".into()))]));
    }

    json_resp(201, obj(vec![("claimed", Json::Bool(true))]))
}

fn handle_login(req: &HttpRequest, state: &AppState) -> HttpResponse {
    let Ok(body) = parse_json_body(req) else {
        return json_resp(400, obj(vec![("error", Json::Str("Invalid JSON body".into()))]));
    };
    let req_email = body.get("email").and_then(|v| v.as_str()).unwrap_or("").trim();
    let req_pw = body.get("password").and_then(|v| v.as_str()).unwrap_or("");
    let req_totp = body.get("totpCode").and_then(|v| v.as_str()).unwrap_or("");

    let db = state.db.lock().unwrap();
    let row = db
        .query_one(
            "SELECT email, password_hash, totp_enabled, totp_secret FROM owner WHERE id = 1",
            &[],
            |r| {
                (
                    r.get_text(0).unwrap_or_default(),
                    r.get_text(1).unwrap_or_default(),
                    r.get_int(2).unwrap_or(0),
                    r.get_text(3),
                )
            },
        )
        .ok()
        .flatten();

    let Some((email, hash, totp_enabled, totp_secret)) = row else {
        return json_resp(
            400,
            obj(vec![("error", Json::Str("Ownership not claimed yet".into()))]),
        );
    };

    if !req_email.eq_ignore_ascii_case(&email) || !verify_password(req_pw, &hash) {
        return json_resp(
            401,
            obj(vec![("error", Json::Str("Invalid credentials".into()))]),
        );
    }

    let now = now_secs();
    if totp_enabled == 1 {
        let secret = totp_secret.unwrap_or_default();
        if !verify_totp(&secret, req_totp, now) {
            return json_resp(
                401,
                obj(vec![("error", Json::Str("Invalid TOTP code".into()))]),
            );
        }
    }

    let jti = random_hex(16);
    let exp = now + 43200;
    let _ = db.execute(
        "INSERT INTO sessions (jti, email, expires_at) VALUES (?1, ?2, ?3)",
        &[Param::Text(&jti), Param::Text(&email), Param::Int(exp)],
    );
    let token = sign_session(&email, &jti, exp, &state.session_secret);
    json_resp(
        200,
        obj(vec![
            ("token", Json::Str(token)),
            ("email", Json::Str(email)),
            ("totpEnabled", Json::Bool(totp_enabled == 1)),
        ]),
    )
}

fn handle_logout(req: &HttpRequest, state: &AppState) -> HttpResponse {
    if let Some(token) = read_bearer(req) {
        if let Some((_, jti, _)) = verify_session(&token, &state.session_secret) {
            let db = state.db.lock().unwrap();
            let _ = db.execute("DELETE FROM sessions WHERE jti = ?1", &[Param::Text(&jti)]);
        }
    }
    json_resp(200, obj(vec![("ok", Json::Bool(true))]))
}

fn handle_list_keys(req: &HttpRequest, state: &AppState) -> HttpResponse {
    if require_auth(req, state).is_none() {
        return json_resp(401, obj(vec![("error", Json::Str("Unauthorized".into()))]));
    }
    let db = state.db.lock().unwrap();
    let rows = db
        .query_all(
            "SELECT id, name, prefix, scopes_json, created_at, revoked_at FROM api_keys ORDER BY created_at DESC",
            &[],
            |r| {
                let scopes_str = r.get_text(3).unwrap_or_else(|| "[]".into());
                let scopes_val = Json::parse(&scopes_str).unwrap_or_else(|_| Json::Arr(Vec::new()));
                let revoked = match r.get_text(5) {
                    Some(s) => Json::Str(s),
                    None => Json::Null,
                };
                obj(vec![
                    ("id", Json::Str(r.get_text(0).unwrap_or_default())),
                    ("name", Json::Str(r.get_text(1).unwrap_or_default())),
                    ("prefix", Json::Str(r.get_text(2).unwrap_or_default())),
                    ("scopes", scopes_val),
                    ("createdAt", Json::Str(r.get_text(4).unwrap_or_default())),
                    ("revokedAt", revoked),
                ])
            },
        )
        .unwrap_or_default();

    json_resp(200, obj(vec![("keys", Json::Arr(rows))]))
}

fn handle_create_key(req: &HttpRequest, state: &AppState) -> HttpResponse {
    if require_auth(req, state).is_none() {
        return json_resp(401, obj(vec![("error", Json::Str("Unauthorized".into()))]));
    }
    let Ok(body) = parse_json_body(req) else {
        return json_resp(400, obj(vec![("error", Json::Str("Invalid JSON body".into()))]));
    };
    let name = body
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("API Key")
        .trim();
    if name.is_empty() || name.len() > 80 {
        return json_resp(
            400,
            obj(vec![("error", Json::Str("Key name must be 1-80 characters".into()))]),
        );
    }

    let mut scopes: Vec<Json> = Vec::new();
    if let Some(arr) = body.get("scopes").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(s) = item.as_str() {
                if ALLOWED_SCOPES.contains(&s) {
                    scopes.push(Json::Str(s.to_string()));
                }
            }
        }
    }
    if scopes.is_empty() {
        scopes.push(Json::Str("full_access".into()));
    }

    let raw = format!("wjfl_{}", random_hex(24));
    let prefix = raw[..12].to_string();
    let hash = sha256_hex(&raw);
    let id = random_hex(12);
    let created_at = now_secs().to_string();
    let scopes_json = Json::Arr(scopes).encode();

    let db = state.db.lock().unwrap();
    let _ = db.execute(
        "INSERT INTO api_keys (id, name, prefix, key_hash, scopes_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        &[
            Param::Text(&id),
            Param::Text(name),
            Param::Text(&prefix),
            Param::Text(&hash),
            Param::Text(&scopes_json),
            Param::Text(&created_at),
        ],
    );

    json_resp(
        201,
        obj(vec![
            ("rawKey", Json::Str(raw)),
            ("id", Json::Str(id)),
            ("prefix", Json::Str(prefix)),
        ]),
    )
}

fn handle_revoke_key(req: &HttpRequest, state: &AppState) -> HttpResponse {
    if require_auth(req, state).is_none() {
        return json_resp(401, obj(vec![("error", Json::Str("Unauthorized".into()))]));
    }
    let Ok(body) = parse_json_body(req) else {
        return json_resp(400, obj(vec![("error", Json::Str("Invalid JSON".into()))]));
    };
    let id = body.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let ts = now_secs().to_string();
    let db = state.db.lock().unwrap();
    let _ = db.execute(
        "UPDATE api_keys SET revoked_at = ?1 WHERE id = ?2",
        &[Param::Text(&ts), Param::Text(id)],
    );
    json_resp(200, obj(vec![("revoked", Json::Bool(true))]))
}

fn handle_totp_setup(req: &HttpRequest, state: &AppState) -> HttpResponse {
    if require_auth(req, state).is_none() {
        return json_resp(401, obj(vec![("error", Json::Str("Unauthorized".into()))]));
    }
    if let Ok(body) = parse_json_body(req) {
        if let Some(code) = body.get("code").and_then(|v| v.as_str()) {
            let db = state.db.lock().unwrap();
            let pending = db
                .query_one(
                    "SELECT totp_pending_secret FROM owner WHERE id = 1",
                    &[],
                    |r| r.get_text(0),
                )
                .ok()
                .flatten()
                .flatten();
            if let Some(secret) = pending {
                if verify_totp(&secret, code, now_secs()) {
                    let _ = db.execute(
                        "UPDATE owner SET totp_enabled = 1, totp_secret = ?1, totp_pending_secret = NULL WHERE id = 1",
                        &[Param::Text(&secret)],
                    );
                    return json_resp(200, obj(vec![("totpEnabled", Json::Bool(true))]));
                }
            }
            return json_resp(
                400,
                obj(vec![(
                    "error",
                    Json::Str("Invalid TOTP verification code".into()),
                )]),
            );
        }
    }

    let mut raw = [0u8; 20];
    fill_random(&mut raw);
    let secret = base32_encode(&raw);
    let db = state.db.lock().unwrap();
    let _ = db.execute(
        "UPDATE owner SET totp_pending_secret = ?1 WHERE id = 1",
        &[Param::Text(&secret)],
    );
    json_resp(200, obj(vec![("secret", Json::Str(secret))]))
}

fn handle_totp_disable(req: &HttpRequest, state: &AppState) -> HttpResponse {
    if require_auth(req, state).is_none() {
        return json_resp(401, obj(vec![("error", Json::Str("Unauthorized".into()))]));
    }
    let db = state.db.lock().unwrap();
    let _ = db.execute(
        "UPDATE owner SET totp_enabled = 0, totp_secret = NULL, totp_pending_secret = NULL WHERE id = 1",
        &[],
    );
    json_resp(200, obj(vec![("totpEnabled", Json::Bool(false))]))
}

fn handle_list_extensions(req: &HttpRequest, state: &AppState) -> HttpResponse {
    if require_auth(req, state).is_none() {
        return json_resp(401, obj(vec![("error", Json::Str("Unauthorized".into()))]));
    }
    let db = state.db.lock().unwrap();
    let rows = db
        .query_all(
            "SELECT id, name, kind, description, config_json, created_at FROM mcp_extensions ORDER BY created_at DESC",
            &[],
            |r| {
                let cfg_str = r.get_text(4).unwrap_or_else(|| "{}".into());
                let cfg = Json::parse(&cfg_str).unwrap_or_else(|_| obj(vec![]));
                obj(vec![
                    ("id", Json::Str(r.get_text(0).unwrap_or_default())),
                    ("name", Json::Str(r.get_text(1).unwrap_or_default())),
                    ("kind", Json::Str(r.get_text(2).unwrap_or_default())),
                    ("description", Json::Str(r.get_text(3).unwrap_or_default())),
                    ("config", cfg),
                    ("createdAt", Json::Str(r.get_text(5).unwrap_or_default())),
                ])
            },
        )
        .unwrap_or_default();
    json_resp(200, obj(vec![("extensions", Json::Arr(rows))]))
}

fn has_scope(scopes: &[String], allowed: &[&str]) -> bool {
    scopes.iter().any(|s| s == "full_access" || allowed.contains(&s.as_str()))
}

fn handle_mcp(req: &HttpRequest, state: &AppState) -> HttpResponse {
    let Some(raw_key) = read_bearer(req) else {
        return json_resp(401, obj(vec![("error", Json::Str("Missing API key".into()))]));
    };
    let hash = sha256_hex(&raw_key);
    let scopes_opt = {
        let db = state.db.lock().unwrap();
        db.query_one(
            "SELECT scopes_json FROM api_keys WHERE key_hash = ?1 AND revoked_at IS NULL",
            &[Param::Text(&hash)],
            |r| r.get_text(0).unwrap_or_default(),
        )
        .ok()
        .flatten()
    };

    let Some(scopes_str) = scopes_opt else {
        return json_resp(
            401,
            obj(vec![("error", Json::Str("Invalid or revoked API key".into()))]),
        );
    };

    let scopes: Vec<String> = Json::parse(&scopes_str)
        .ok()
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter_map(|v| v.as_str().map(|s| s.to_string()))
        .collect();

    let Ok(rpc) = parse_json_body(req) else {
        return json_resp(
            400,
            obj(vec![("error", Json::Str("Invalid JSON-RPC payload".into()))]),
        );
    };
    if rpc.get("jsonrpc").and_then(|v| v.as_str()) != Some("2.0") {
        return json_resp(
            400,
            obj(vec![("error", Json::Str("Invalid JSON-RPC version".into()))]),
        );
    }

    let id = rpc.get("id").cloned().unwrap_or(Json::Null);
    let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");

    match method {
        "initialize" => json_resp(
            200,
            obj(vec![
                ("jsonrpc", Json::Str("2.0".into())),
                ("id", id),
                (
                    "result",
                    obj(vec![
                        ("protocolVersion", Json::Str("2024-11-05".into())),
                        ("capabilities", obj(vec![("tools", obj(vec![]))])),
                        (
                            "serverInfo",
                            obj(vec![
                                ("name", Json::Str("wjf-lite-rust".into())),
                                ("version", Json::Str("0.1.0".into())),
                            ]),
                        ),
                    ]),
                ),
            ]),
        ),
        "tools/list" => json_resp(
            200,
            obj(vec![
                ("jsonrpc", Json::Str("2.0".into())),
                ("id", id),
                (
                    "result",
                    obj(vec![(
                        "tools",
                        Json::Arr(vec![
                            obj(vec![
                                ("name", Json::Str("system_status".into())),
                                (
                                    "description",
                                    Json::Str("Inspect WJF-lite runtime & public_html path".into()),
                                ),
                            ]),
                            obj(vec![
                                ("name", Json::Str("deploy_public_html".into())),
                                (
                                    "description",
                                    Json::Str("Write file into confined public_html".into()),
                                ),
                            ]),
                            obj(vec![
                                ("name", Json::Str("register_module".into())),
                                (
                                    "description",
                                    Json::Str(
                                        "Register OAuth, object storage, or custom backend function module"
                                            .into(),
                                    ),
                                ),
                            ]),
                            obj(vec![
                                ("name", Json::Str("list_modules".into())),
                                (
                                    "description",
                                    Json::Str("List registered WJF-lite backend modules".into()),
                                ),
                            ]),
                        ]),
                    )]),
                ),
            ]),
        ),
        "tools/call" => {
            let params = rpc.get("params").cloned().unwrap_or_else(|| obj(vec![]));
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| obj(vec![]));

            match name {
                "system_status" => json_resp(
                    200,
                    obj(vec![
                        ("jsonrpc", Json::Str("2.0".into())),
                        ("id", id),
                        (
                            "result",
                            obj(vec![
                                ("engine", Json::Str("wjf-lite-rust".into())),
                                (
                                    "publicHtml",
                                    Json::Str(state.public_html_dir.to_string_lossy().into_owned()),
                                ),
                                (
                                    "scopes",
                                    Json::Arr(scopes.into_iter().map(Json::Str).collect()),
                                ),
                            ]),
                        ),
                    ]),
                ),
                "deploy_public_html" => {
                    if !has_scope(&scopes, &["files:write"]) {
                        return rpc_err(id, -32003, "Insufficient API key scope");
                    }
                    let rel = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
                    let content = args.get("content").and_then(|v| v.as_str()).unwrap_or("");
                    match confine_path(&state.public_html_dir, rel) {
                        Ok(target) => {
                            if let Some(parent) = target.parent() {
                                let _ = fs::create_dir_all(parent);
                            }
                            if let Err(e) = fs::write(&target, content.as_bytes()) {
                                return rpc_err(id, -32603, &format!("Write failed: {}", e));
                            }
                            json_resp(
                                200,
                                obj(vec![
                                    ("jsonrpc", Json::Str("2.0".into())),
                                    ("id", id),
                                    ("result", obj(vec![("deployed", Json::Str(rel.into()))])),
                                ]),
                            )
                        }
                        Err(msg) => rpc_err(id, -32602, msg),
                    }
                }
                "register_module" => {
                    if !has_scope(&scopes, &["routes:manage", "storage:manage"]) {
                        return rpc_err(id, -32003, "Insufficient API key scope");
                    }
                    let mod_name = args.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
                    let kind = args
                        .get("kind")
                        .and_then(|v| v.as_str())
                        .unwrap_or("function")
                        .trim();
                    let desc = args
                        .get("description")
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    if mod_name.is_empty() {
                        return rpc_err(id, -32602, "Module name is required");
                    }
                    let mod_id = random_hex(12);
                    let cfg_json = args
                        .get("config")
                        .map(|v| v.encode())
                        .unwrap_or_else(|| "{}".into());
                    let ts = now_secs().to_string();

                    let db = state.db.lock().unwrap();
                    let res = db.execute(
                        "INSERT INTO mcp_extensions (id, name, kind, description, config_json, created_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                         ON CONFLICT(name) DO UPDATE SET kind = excluded.kind, description = excluded.description, config_json = excluded.config_json",
                        &[
                            Param::Text(&mod_id),
                            Param::Text(mod_name),
                            Param::Text(kind),
                            Param::Text(desc),
                            Param::Text(&cfg_json),
                            Param::Text(&ts),
                        ],
                    );
                    if let Err(e) = res {
                        return rpc_err(id, -32603, &e);
                    }
                    json_resp(
                        200,
                        obj(vec![
                            ("jsonrpc", Json::Str("2.0".into())),
                            ("id", id),
                            (
                                "result",
                                obj(vec![
                                    ("registered", Json::Bool(true)),
                                    ("name", Json::Str(mod_name.into())),
                                    ("kind", Json::Str(kind.into())),
                                ]),
                            ),
                        ]),
                    )
                }
                "list_modules" => {
                    let db = state.db.lock().unwrap();
                    let rows = db
                        .query_all(
                            "SELECT id, name, kind, description, config_json, created_at FROM mcp_extensions ORDER BY created_at DESC",
                            &[],
                            |r| {
                                let cfg_str = r.get_text(4).unwrap_or_else(|| "{}".into());
                                let cfg = Json::parse(&cfg_str).unwrap_or_else(|_| obj(vec![]));
                                obj(vec![
                                    ("id", Json::Str(r.get_text(0).unwrap_or_default())),
                                    ("name", Json::Str(r.get_text(1).unwrap_or_default())),
                                    ("kind", Json::Str(r.get_text(2).unwrap_or_default())),
                                    ("description", Json::Str(r.get_text(3).unwrap_or_default())),
                                    ("config", cfg),
                                    ("createdAt", Json::Str(r.get_text(5).unwrap_or_default())),
                                ])
                            },
                        )
                        .unwrap_or_default();
                    json_resp(
                        200,
                        obj(vec![
                            ("jsonrpc", Json::Str("2.0".into())),
                            ("id", id),
                            ("result", obj(vec![("modules", Json::Arr(rows))])),
                        ]),
                    )
                }
                _ => rpc_err(id, -32601, "Unknown MCP tool"),
            }
        }
        _ => rpc_err(id, -32601, "Method not found"),
    }
}

fn rpc_err(id: Json, code: i64, message: &str) -> HttpResponse {
    json_resp(
        200,
        obj(vec![
            ("jsonrpc", Json::Str("2.0".into())),
            ("id", id),
            (
                "error",
                obj(vec![
                    ("code", Json::Int(code)),
                    ("message", Json::Str(message.into())),
                ]),
            ),
        ]),
    )
}
