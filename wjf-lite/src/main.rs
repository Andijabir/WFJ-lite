use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use data_encoding::BASE32_NOPAD;
use hmac::{Hmac, Mac};
use rand::RngCore;
use rusqlite::{params, Connection};
use scrypt::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Scrypt,
};
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use subtle::ConstantTimeEq;
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

type HmacSha256 = Hmac<Sha256>;
type HmacSha1 = Hmac<Sha1>;

const ADMIN_HTML: &str = include_str!("../static/admin123.html");
const ADMIN_CSS: &str = include_str!("../static/admin123.css");
const ADMIN_JS: &str = include_str!("../static/admin123.js");

struct AppState {
    db: Mutex<Connection>,
    session_secret: Vec<u8>,
    public_html_dir: PathBuf,
}

#[derive(Deserialize)]
struct ClaimBody {
    email: String,
    password: String,
    #[serde(rename = "confirmPassword")]
    confirm_password: String,
}

#[derive(Deserialize)]
struct LoginBody {
    email: String,
    password: String,
    #[serde(rename = "totpCode")]
    totp_code: Option<String>,
}

#[derive(Deserialize)]
struct CreateKeyBody {
    name: String,
    scopes: Vec<String>,
}

#[derive(Deserialize)]
struct TotpVerifyBody {
    code: String,
}

#[derive(Deserialize)]
struct JsonRpcReq {
    jsonrpc: String,
    id: Option<serde_json::Value>,
    method: String,
    params: Option<serde_json::Value>,
}

#[derive(Serialize)]
struct ApiKeyView {
    id: String,
    name: String,
    prefix: String,
    scopes: Vec<String>,
    #[serde(rename = "createdAt")]
    created_at: String,
    #[serde(rename = "revokedAt")]
    revoked_at: Option<String>,
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn random_hex(bytes_len: usize) -> String {
    let mut buf = vec![0u8; bytes_len];
    rand::thread_rng().fill_bytes(&mut buf);
    hex::encode(buf)
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

fn is_valid_email(email: &str) -> bool {
    let trimmed = email.trim();
    if trimmed.len() < 3 || trimmed.len() > 254 || trimmed.contains(char::is_whitespace) {
        return false;
    }
    let parts: Vec<&str> = trimmed.split('@').collect();
    parts.len() == 2 && !parts[0].is_empty() && !parts[1].is_empty()
}

fn sign_session(email: &str, jti: &str, exp: i64, secret: &[u8]) -> String {
    let payload = serde_json::json!({ "email": email, "jti": jti, "exp": exp });
    let encoded = URL_SAFE_NO_PAD.encode(payload.to_string().as_bytes());
    let mut mac = HmacSha256::new_from_slice(secret).expect("valid hmac key");
    mac.update(encoded.as_bytes());
    let sig = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    format!("{encoded}.{sig}")
}

fn verify_session(token: &str, secret: &[u8]) -> Option<(String, String, i64)> {
    let (encoded, sig_b64) = token.split_once('.')?;
    let mut mac = HmacSha256::new_from_slice(secret).ok()?;
    mac.update(encoded.as_bytes());
    let expected = mac.finalize().into_bytes();
    let provided = URL_SAFE_NO_PAD.decode(sig_b64).ok()?;
    if expected.len() != provided.len() || expected.as_slice().ct_eq(&provided).unwrap_u8() != 1 {
        return None;
    }
    let raw = URL_SAFE_NO_PAD.decode(encoded).ok()?;
    let v: serde_json::Value = serde_json::from_slice(&raw).ok()?;
    let email = v.get("email")?.as_str()?.to_string();
    let jti = v.get("jti")?.as_str()?.to_string();
    let exp = v.get("exp")?.as_i64()?;
    if exp <= now_secs() {
        return None;
    }
    Some((email, jti, exp))
}

fn verify_totp(secret_b32: &str, code: &str) -> bool {
    let normalized = code.trim();
    if normalized.len() != 6 || !normalized.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    let Ok(key) = BASE32_NOPAD.decode(secret_b32.as_bytes()) else {
        return false;
    };
    let counter = (now_secs() as u64) / 30;
    for delta in -1i64..=1 {
        let step = (counter as i64 + delta) as u64;
        let Ok(mut mac) = HmacSha1::new_from_slice(&key) else {
            return false;
        };
        mac.update(&step.to_be_bytes());
        let hmac = mac.finalize().into_bytes();
        let offset = (hmac[19] & 0x0f) as usize;
        let bin = (((hmac[offset] & 0x7f) as u32) << 24)
            | ((hmac[offset + 1] as u32) << 16)
            | ((hmac[offset + 2] as u32) << 8)
            | (hmac[offset + 3] as u32);
        let candidate = format!("{:06}", bin % 1_000_000);
        if candidate.as_bytes().ct_eq(normalized.as_bytes()).unwrap_u8() == 1 {
            return true;
        }
    }
    false
}

fn confine_path(base: &Path, rel: &str) -> Result<PathBuf, &'static str> {
    if rel.is_empty() || rel.contains('\0') || Path::new(rel).is_absolute() {
        return Err("Invalid relative path");
    }
    let mut out = base.to_path_buf();
    for comp in Path::new(rel).components() {
        match comp {
            std::path::Component::Normal(p) => out.push(p),
            std::path::Component::CurDir => {}
            _ => return Err("Path traversal is not permitted"),
        }
    }
    if !out.starts_with(base) {
        return Err("Escapes public_html boundary");
    }
    Ok(out)
}

fn json_resp(status: u16, body: serde_json::Value) -> Response<std::io::Cursor<Vec<u8>>> {
    let bytes = body.to_string().into_bytes();
    Response::from_data(bytes)
        .with_status_code(StatusCode(status))
        .with_header(Header::from_bytes("Content-Type", "application/json; charset=utf-8").unwrap())
}

fn text_resp(status: u16, content_type: &str, body: &str) -> Response<std::io::Cursor<Vec<u8>>> {
    Response::from_string(body)
        .with_status_code(StatusCode(status))
        .with_header(Header::from_bytes("Content-Type", content_type).unwrap())
}

fn read_bearer(req: &Request) -> Option<String> {
    req.headers()
        .iter()
        .find(|h| h.field.as_str().eq_ignore_ascii_case("authorization"))
        .and_then(|h| h.value.as_str().strip_prefix("Bearer "))
        .map(|s| s.trim().to_string())
}

fn init_db(db: &Connection) {
    db.execute_batch(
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

fn main() {
    let port = env::var("WJF_PORT").unwrap_or_else(|_| "8080".to_string());
    let data_dir = PathBuf::from(env::var("WJF_DATA_DIR").unwrap_or_else(|_| "./data".into()));
    let public_html = PathBuf::from(env::var("WJF_PUBLIC_HTML").unwrap_or_else(|_| "./public_html".into()));
    fs::create_dir_all(&data_dir).expect("create data dir");
    fs::create_dir_all(&public_html).expect("create public_html dir");

    let db = Connection::open(data_dir.join("wjf-lite.db")).expect("open sqlite db");
    init_db(&db);

    let secret = match env::var("WJF_SESSION_SECRET") {
        Ok(s) if s.len() >= 16 => s.into_bytes(),
        _ => {
            let mut buf = vec![0u8; 32];
            rand::thread_rng().fill_bytes(&mut buf);
            buf
        }
    };

    let state = Arc::new(AppState {
        db: Mutex::new(db),
        session_secret: secret,
        public_html_dir: public_html,
    });

    let addr = format!("0.0.0.0:{port}");
    let server = Server::http(&addr).expect("bind WJF-lite HTTP server");
    println!("WJF-lite listening on http://{addr}/admin123");

    for mut req in server.incoming_requests() {
        let path = req.url().split('?').next().unwrap_or("/").to_string();
        let method = req.method().clone();

        let resp = match (method, path.as_str()) {
            (Method::Get, "/") => {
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
            (Method::Get, "/admin123") | (Method::Get, "/admin123/") => {
                text_resp(200, "text/html; charset=utf-8", ADMIN_HTML)
            }
            (Method::Get, "/admin123/style.css") => {
                text_resp(200, "text/css; charset=utf-8", ADMIN_CSS)
            }
            (Method::Get, "/admin123/app.js") => {
                text_resp(200, "application/javascript; charset=utf-8", ADMIN_JS)
            }
            (Method::Get, "/api/admin/status") => handle_status(&req, &state),
            (Method::Post, "/api/admin/claim") => handle_claim(&mut req, &state),
            (Method::Post, "/api/admin/login") => handle_login(&mut req, &state),
            (Method::Post, "/api/admin/logout") => handle_logout(&req, &state),
            (Method::Get, "/api/admin/keys") => handle_list_keys(&req, &state),
            (Method::Post, "/api/admin/keys") => handle_create_key(&mut req, &state),
            (Method::Delete, "/api/admin/keys") => handle_revoke_key(&mut req, &state),
            (Method::Post, "/api/admin/totp") => handle_totp_setup(&mut req, &state),
            (Method::Post, "/api/mcp") => handle_mcp(&mut req, &state),
            _ => json_resp(404, serde_json::json!({ "error": "Not found" })),
        };

        let _ = req.respond(resp);
    }
}

fn read_json<T: for<'de> Deserialize<'de>>(req: &mut Request) -> Result<T, String> {
    let mut body = String::new();
    req.as_reader()
        .read_to_string(&mut body)
        .map_err(|e| e.to_string())?;
    serde_json::from_str(&body).map_err(|e| e.to_string())
}

fn require_auth(req: &Request, state: &AppState) -> Option<String> {
    let token = read_bearer(req)?;
    let (email, jti, _) = verify_session(&token, &state.session_secret)?;
    let db = state.db.lock().ok()?;
    let exists: Option<String> = db
        .query_row(
            "SELECT jti FROM sessions WHERE jti = ?1 AND expires_at > ?2",
            params![jti, now_secs()],
            |r| r.get(0),
        )
        .ok();
    exists.map(|_| email)
}

fn handle_status(req: &Request, state: &AppState) -> Response<std::io::Cursor<Vec<u8>>> {
    let db = state.db.lock().unwrap();
    let owner: Option<(String, i64)> = db
        .query_row("SELECT email, totp_enabled FROM owner WHERE id = 1", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .ok();
    drop(db);

    match owner {
        None => json_resp(200, serde_json::json!({ "claimed": false, "authenticated": false })),
        Some((email, totp)) => {
            let authed = require_auth(req, state).is_some();
            json_resp(
                200,
                serde_json::json!({
                    "claimed": true,
                    "authenticated": authed,
                    "email": if authed { serde_json::json!(email) } else { serde_json::Value::Null },
                    "totpEnabled": totp == 1
                }),
            )
        }
    }
}

fn handle_claim(req: &mut Request, state: &AppState) -> Response<std::io::Cursor<Vec<u8>>> {
    let Ok(body) = read_json::<ClaimBody>(req) else {
        return json_resp(400, serde_json::json!({ "error": "Invalid JSON body" }));
    };
    if !is_valid_email(&body.email) {
        return json_resp(400, serde_json::json!({ "error": "Email must include @" }));
    }
    if body.password.len() < 6 || body.password != body.confirm_password {
        return json_resp(400, serde_json::json!({ "error": "Passwords must match (min 6 chars)" }));
    }

    let salt = SaltString::generate(&mut OsRng);
    let hash = Scrypt
        .hash_password(body.password.as_bytes(), &salt)
        .expect("scrypt hash")
        .to_string();

    let db = state.db.lock().unwrap();
    let exists: Option<i64> = db
        .query_row("SELECT id FROM owner WHERE id = 1", [], |r| r.get(0))
        .ok();
    if exists.is_some() {
        return json_resp(409, serde_json::json!({ "error": "Ownership already claimed" }));
    }
    let ts = now_secs().to_string();
    db.execute(
        "INSERT INTO owner (id, email, password_hash, totp_enabled, claimed_at) VALUES (1, ?1, ?2, 0, ?3)",
        params![body.email.trim(), hash, ts],
    )
    .expect("insert owner");

    json_resp(201, serde_json::json!({ "claimed": true }))
}

fn handle_login(req: &mut Request, state: &AppState) -> Response<std::io::Cursor<Vec<u8>>> {
    let Ok(body) = read_json::<LoginBody>(req) else {
        return json_resp(400, serde_json::json!({ "error": "Invalid JSON body" }));
    };
    let db = state.db.lock().unwrap();
    let row: Option<(String, String, i64, Option<String>)> = db
        .query_row(
            "SELECT email, password_hash, totp_enabled, totp_secret FROM owner WHERE id = 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .ok();

    let Some((email, hash, totp_enabled, totp_secret)) = row else {
        return json_resp(400, serde_json::json!({ "error": "Ownership not claimed yet" }));
    };
    if !body.email.trim().eq_ignore_ascii_case(&email) {
        return json_resp(401, serde_json::json!({ "error": "Invalid credentials" }));
    }
    let Ok(parsed_hash) = PasswordHash::new(&hash) else {
        return json_resp(500, serde_json::json!({ "error": "Corrupt password hash" }));
    };
    if Scrypt
        .verify_password(body.password.as_bytes(), &parsed_hash)
        .is_err()
    {
        return json_resp(401, serde_json::json!({ "error": "Invalid credentials" }));
    }
    if totp_enabled == 1 {
        let code = body.totp_code.unwrap_or_default();
        let secret = totp_secret.unwrap_or_default();
        if !verify_totp(&secret, &code) {
            return json_resp(401, serde_json::json!({ "error": "Invalid TOTP code" }));
        }
    }

    let jti = random_hex(16);
    let exp = now_secs() + 43200;
    db.execute(
        "INSERT INTO sessions (jti, email, expires_at) VALUES (?1, ?2, ?3)",
        params![jti, email, exp],
    )
    .expect("create session");
    let token = sign_session(&email, &jti, exp, &state.session_secret);
    json_resp(
        200,
        serde_json::json!({ "token": token, "email": email, "totpEnabled": totp_enabled == 1 }),
    )
}

fn handle_logout(req: &Request, state: &AppState) -> Response<std::io::Cursor<Vec<u8>>> {
    if let Some(token) = read_bearer(req) {
        if let Some((_, jti, _)) = verify_session(&token, &state.session_secret) {
            let db = state.db.lock().unwrap();
            let _ = db.execute("DELETE FROM sessions WHERE jti = ?1", params![jti]);
        }
    }
    json_resp(200, serde_json::json!({ "ok": true }))
}

fn handle_list_keys(req: &Request, state: &AppState) -> Response<std::io::Cursor<Vec<u8>>> {
    if require_auth(req, state).is_none() {
        return json_resp(401, serde_json::json!({ "error": "Unauthorized" }));
    }
    let db = state.db.lock().unwrap();
    let mut stmt = db
        .prepare("SELECT id, name, prefix, scopes_json, created_at, revoked_at FROM api_keys ORDER BY created_at DESC")
        .unwrap();
    let keys: Vec<ApiKeyView> = stmt
        .query_map([], |r| {
            let scopes_str: String = r.get(3)?;
            let scopes: Vec<String> = serde_json::from_str(&scopes_str).unwrap_or_default();
            Ok(ApiKeyView {
                id: r.get(0)?,
                name: r.get(1)?,
                prefix: r.get(2)?,
                scopes,
                created_at: r.get(4)?,
                revoked_at: r.get(5)?,
            })
        })
        .unwrap()
        .filter_map(|x| x.ok())
        .collect();
    json_resp(200, serde_json::json!({ "keys": keys }))
}

fn handle_create_key(req: &mut Request, state: &AppState) -> Response<std::io::Cursor<Vec<u8>>> {
    if require_auth(req, state).is_none() {
        return json_resp(401, serde_json::json!({ "error": "Unauthorized" }));
    }
    let Ok(body) = read_json::<CreateKeyBody>(req) else {
        return json_resp(400, serde_json::json!({ "error": "Invalid JSON body" }));
    };
    let raw = format!("wjfl_{}", random_hex(24));
    let prefix = raw[..12].to_string();
    let hash = sha256_hex(&raw);
    let id = random_hex(12);
    let created_at = now_secs().to_string();
    let scopes_json = serde_json::to_string(&body.scopes).unwrap();

    let db = state.db.lock().unwrap();
    db.execute(
        "INSERT INTO api_keys (id, name, prefix, key_hash, scopes_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, body.name.trim(), prefix, hash, scopes_json, created_at],
    )
    .expect("insert api key");

    json_resp(201, serde_json::json!({ "rawKey": raw, "id": id, "prefix": prefix }))
}

fn handle_revoke_key(req: &mut Request, state: &AppState) -> Response<std::io::Cursor<Vec<u8>>> {
    if require_auth(req, state).is_none() {
        return json_resp(401, serde_json::json!({ "error": "Unauthorized" }));
    }
    #[derive(Deserialize)]
    struct RevokeBody {
        id: String,
    }
    let Ok(body) = read_json::<RevokeBody>(req) else {
        return json_resp(400, serde_json::json!({ "error": "Invalid JSON" }));
    };
    let db = state.db.lock().unwrap();
    db.execute(
        "UPDATE api_keys SET revoked_at = ?1 WHERE id = ?2",
        params![now_secs().to_string(), body.id],
    )
    .unwrap();
    json_resp(200, serde_json::json!({ "revoked": true }))
}

fn handle_totp_setup(req: &mut Request, state: &AppState) -> Response<std::io::Cursor<Vec<u8>>> {
    if require_auth(req, state).is_none() {
        return json_resp(401, serde_json::json!({ "error": "Unauthorized" }));
    }
    if let Ok(body) = read_json::<TotpVerifyBody>(req) {
        let db = state.db.lock().unwrap();
        let pending: Option<String> = db
            .query_row("SELECT totp_pending_secret FROM owner WHERE id = 1", [], |r| r.get(0))
            .ok()
            .flatten();
        if let Some(secret) = pending {
            if verify_totp(&secret, &body.code) {
                db.execute(
                    "UPDATE owner SET totp_enabled = 1, totp_secret = ?1, totp_pending_secret = NULL WHERE id = 1",
                    params![secret],
                )
                .unwrap();
                return json_resp(200, serde_json::json!({ "totpEnabled": true }));
            }
        }
        return json_resp(400, serde_json::json!({ "error": "Invalid TOTP verification code" }));
    }

    let mut raw = [0u8; 20];
    rand::thread_rng().fill_bytes(&mut raw);
    let secret = BASE32_NOPAD.encode(&raw);
    let db = state.db.lock().unwrap();
    db.execute(
        "UPDATE owner SET totp_pending_secret = ?1 WHERE id = 1",
        params![secret],
    )
    .unwrap();
    json_resp(200, serde_json::json!({ "secret": secret }))
}

fn handle_mcp(req: &mut Request, state: &AppState) -> Response<std::io::Cursor<Vec<u8>>> {
    let Some(raw_key) = read_bearer(req) else {
        return json_resp(401, serde_json::json!({ "error": "Missing API key" }));
    };
    let hash = sha256_hex(&raw_key);
    let db = state.db.lock().unwrap();
    let scopes_json: Option<String> = db
        .query_row(
            "SELECT scopes_json FROM api_keys WHERE key_hash = ?1 AND revoked_at IS NULL",
            params![hash],
            |r| r.get(0),
        )
        .ok();
    drop(db);

    let Some(scopes_str) = scopes_json else {
        return json_resp(401, serde_json::json!({ "error": "Invalid or revoked API key" }));
    };
    let scopes: Vec<String> = serde_json::from_str(&scopes_str).unwrap_or_default();
    let Ok(rpc) = read_json::<JsonRpcReq>(req) else {
        return json_resp(400, serde_json::json!({ "error": "Invalid JSON-RPC payload" }));
    };
    if rpc.jsonrpc != "2.0" {
        return json_resp(400, serde_json::json!({ "error": "Invalid JSON-RPC version" }));
    }
    let id = rpc.id.unwrap_or(serde_json::Value::Null);

    match rpc.method.as_str() {
        "initialize" => json_resp(
            200,
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": "wjf-lite-rust", "version": "0.1.0" }
                }
            }),
        ),
        "tools/list" => json_resp(
            200,
            serde_json::json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "tools": [
                        { "name": "deploy_public_html", "description": "Write file into confined public_html" },
                        { "name": "register_module", "description": "Add OAuth, object storage, or custom function module" }
                    ]
                }
            }),
        ),
        "tools/call" => {
            if !scopes.iter().any(|s| s == "full_access" || s == "files:write" || s == "routes:manage") {
                return json_resp(
                    200,
                    serde_json::json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32003, "message": "Insufficient API key scope" }
                    }),
                );
            }
            let params = rpc.params.unwrap_or_default();
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_default();
            if name == "deploy_public_html" {
                let rel = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
                let content = args.get("content").and_then(|v| v.as_str()).unwrap_or("");
                match confine_path(&state.public_html_dir, rel) {
                    Ok(target) => {
                        if let Some(parent) = target.parent() {
                            let _ = fs::create_dir_all(parent);
                        }
                        let _ = fs::write(&target, content.as_bytes());
                        json_resp(200, serde_json::json!({ "jsonrpc": "2.0", "id": id, "result": { "deployed": rel } }))
                    }
                    Err(msg) => json_resp(
                        200,
                        serde_json::json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32602, "message": msg } }),
                    ),
                }
            } else {
                json_resp(
                    200,
                    serde_json::json!({ "jsonrpc": "2.0", "id": id, "result": { "ok": true } }),
                )
            }
        }
        _ => json_resp(
            200,
            serde_json::json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Method not found" } }),
        ),
    }
}
