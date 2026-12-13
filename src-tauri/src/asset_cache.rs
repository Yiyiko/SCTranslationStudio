use reqwest::blocking::Client;
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, RwLock};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tiny_http::{Header, Method, Request, Response, Server};

const MAX_CACHEABLE_BYTES: usize = 50 * 1024 * 1024; // 50 MiB per asset file

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheProxyInfo {
    pub local_asset_base_url: String,
    pub local_json_base_url: String,
    pub cache_dir: String,
    pub port: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetCacheStats {
    pub cache_dir: String,
    pub file_count: u64,
    pub total_bytes: u64,
    pub hit_count: u64,
    pub miss_count: u64,
}

struct UpstreamConfig {
    asset_base: String,
    json_base: String,
}

struct ProxyState {
    port: u16,
    cache_dir: PathBuf,
    upstream: Arc<RwLock<UpstreamConfig>>,
    hits: Arc<AtomicU64>,
    misses: Arc<AtomicU64>,
}

static PROXY_STATE: OnceLock<ProxyState> = OnceLock::new();
static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

fn fnv1a_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in input.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", hash)
}

fn sanitize_upstream(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/').to_string();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Upstream base URL must start with http:// or https://".to_string());
    }
    Ok(trimmed)
}

fn sanitize_relative_path(raw: &str) -> Option<PathBuf> {
    if raw.is_empty() || raw.contains('\\') || raw.contains('\0') {
        return None;
    }
    let mut out = PathBuf::new();
    for seg in raw.split('/') {
        if seg.is_empty() {
            continue;
        }
        if seg == "." || seg == ".." || seg.contains(':') {
            return None;
        }
        out.push(seg);
    }
    if out.components().any(|c| !matches!(c, Component::Normal(_))) {
        return None;
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

fn guess_content_type(rel: &Path) -> &'static str {
    match rel
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("json") => "application/json; charset=utf-8",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        Some("atlas") | Some("txt") => "text/plain; charset=utf-8",
        Some("m4a") => "audio/mp4",
        Some("mp3") => "audio/mpeg",
        Some("ogg") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        _ => "application/octet-stream",
    }
}

fn cors_headers(content_type: &str) -> Vec<Header> {
    let mut headers = Vec::with_capacity(4);
    if let Ok(h) = Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]) {
        headers.push(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Access-Control-Allow-Methods"[..], &b"GET, HEAD, OPTIONS"[..])
    {
        headers.push(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Accept-Ranges"[..], &b"bytes"[..]) {
        headers.push(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], content_type.as_bytes()) {
        headers.push(h);
    }
    headers
}

fn parse_byte_range(header_val: &str, total_len: usize) -> Option<(usize, usize)> {
    if total_len == 0 {
        return None;
    }
    let rest = header_val.trim().strip_prefix("bytes=")?;
    let first_range = rest.split(',').next()?.trim();
    let (start_s, end_s) = first_range.split_once('-')?;
    if start_s.is_empty() {
        let suffix: usize = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix);
        return Some((start, total_len - 1));
    }
    let start: usize = start_s.parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_s.is_empty() {
        total_len - 1
    } else {
        end_s.parse::<usize>().ok()?.min(total_len - 1)
    };
    if start > end {
        return None;
    }
    Some((start, end))
}

fn write_file_atomic(target: &Path, bytes: &[u8]) {
    if let Some(parent) = target.parent() {
        if fs::create_dir_all(parent).is_err() {
            return;
        }
    }
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!(
        "{}.part.{}",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("asset"),
        seq
    );
    let tmp_path = target.with_file_name(tmp_name);
    if fs::write(&tmp_path, bytes).is_ok() {
        if fs::rename(&tmp_path, target).is_err() {
            let _ = fs::remove_file(target);
            if fs::rename(&tmp_path, target).is_err() {
                let _ = fs::remove_file(&tmp_path);
            }
        }
    }
}

fn respond_bytes(req: Request, data: Vec<u8>, content_type: &str, is_head: bool, range: Option<String>) {
    let total_len = data.len();
    if let Some(range_val) = range {
        if let Some((start, end)) = parse_byte_range(&range_val, total_len) {
            let slice = if is_head {
                Vec::new()
            } else {
                data[start..=end].to_vec()
            };
            let mut resp = Response::from_data(slice).with_status_code(206);
            for h in cors_headers(content_type) {
                resp.add_header(h);
            }
            if let Ok(h) = Header::from_bytes(
                &b"Content-Range"[..],
                format!("bytes {}-{}/{}", start, end, total_len).as_bytes(),
            ) {
                resp.add_header(h);
            }
            let _ = req.respond(resp);
            return;
        }
    }

    let body = if is_head { Vec::new() } else { data };
    let mut resp = Response::from_data(body).with_status_code(200);
    for h in cors_headers(content_type) {
        resp.add_header(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], &b"public, max-age=86400"[..]) {
        resp.add_header(h);
    }
    let _ = req.respond(resp);
}

fn respond_error(req: Request, status: u16, msg: &str) {
    let mut resp = Response::from_string(msg).with_status_code(status);
    for h in cors_headers("text/plain; charset=utf-8") {
        resp.add_header(h);
    }
    let _ = req.respond(resp);
}

fn handle_request(
    req: Request,
    cache_dir: &Path,
    upstream: &Arc<RwLock<UpstreamConfig>>,
    hits: &Arc<AtomicU64>,
    misses: &Arc<AtomicU64>,
    client: &Arc<Client>,
) {
    if req.method() == &Method::Options {
        let mut resp = Response::empty(204);
        if let Ok(h) = Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]) {
            resp.add_header(h);
        }
        if let Ok(h) =
            Header::from_bytes(&b"Access-Control-Allow-Methods"[..], &b"GET, HEAD, OPTIONS"[..])
        {
            resp.add_header(h);
        }
        if let Ok(h) = Header::from_bytes(
            &b"Access-Control-Allow-Headers"[..],
            &b"Range, Cache-Control, Accept"[..],
        ) {
            resp.add_header(h);
        }
        let _ = req.respond(resp);
        return;
    }

    let is_head = req.method() == &Method::Head;
    if req.method() != &Method::Get && !is_head {
        respond_error(req, 405, "Method Not Allowed");
        return;
    }

    let range_header = req
        .headers()
        .iter()
        .find(|h| h.field.equiv("Range"))
        .map(|h| h.value.as_str().to_string());

    let url_path = req.url().split('?').next().unwrap_or("");
    if url_path == "/health" {
        let mut resp = Response::from_string("ok").with_status_code(200);
        for h in cors_headers("text/plain; charset=utf-8") {
            resp.add_header(h);
        }
        let _ = req.respond(resp);
        return;
    }

    let (bucket, raw_rel, upstream_base, fallback_base) = {
        let cfg = match upstream.read() {
            Ok(g) => g,
            Err(_) => {
                respond_error(req, 500, "Config lock error");
                return;
            }
        };
        if let Some(rest) = url_path.strip_prefix("/asset/") {
            let fb = if cfg.json_base != cfg.asset_base {
                Some(cfg.json_base.clone())
            } else {
                None
            };
            ("asset", rest.to_string(), cfg.asset_base.clone(), fb)
        } else if let Some(rest) = url_path.strip_prefix("/json/") {
            let fb = if cfg.asset_base != cfg.json_base {
                Some(cfg.asset_base.clone())
            } else {
                None
            };
            ("json", rest.to_string(), cfg.json_base.clone(), fb)
        } else {
            respond_error(req, 404, "Not Found");
            return;
        }
    };

    let rel_path = match sanitize_relative_path(&raw_rel) {
        Some(p) => p,
        None => {
            respond_error(req, 400, "Invalid path");
            return;
        }
    };

    let normalized_rel = rel_path
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => s.to_str(),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/");

    let origin_hash = fnv1a_hex(&upstream_base);
    let local_file = cache_dir.join(bucket).join(&origin_hash).join(&rel_path);
    let content_type = guess_content_type(&rel_path);

    if let Ok(bytes) = fs::read(&local_file) {
        if !bytes.is_empty() {
            hits.fetch_add(1, Ordering::Relaxed);
            respond_bytes(req, bytes, content_type, is_head, range_header);
            return;
        }
    }

    misses.fetch_add(1, Ordering::Relaxed);
    let mut candidates = vec![upstream_base];
    if let Some(fb) = fallback_base {
        candidates.push(fb);
    }

    let mut last_status: u16 = 502;
    let mut last_msg: &str = "Upstream request failed";
    for base in candidates {
        let remote_url = format!("{}/{}", base, normalized_rel);
        match client.get(&remote_url).send() {
            Ok(resp) => {
                let status = resp.status().as_u16();
                if status != 200 {
                    last_status = status;
                    last_msg = "Upstream error";
                    continue;
                }
                let upstream_ct = resp
                    .headers()
                    .get(reqwest::header::CONTENT_TYPE)
                    .and_then(|v| v.to_str().ok())
                    .map(|s| s.to_string());
                match resp.bytes() {
                    Ok(b) => {
                        let data = b.to_vec();
                        if !data.is_empty() && data.len() <= MAX_CACHEABLE_BYTES {
                            write_file_atomic(&local_file, &data);
                        }
                        let ct = upstream_ct.as_deref().unwrap_or(content_type);
                        respond_bytes(req, data, ct, is_head, range_header);
                        return;
                    }
                    Err(_) => {
                        last_status = 502;
                        last_msg = "Failed reading upstream body";
                    }
                }
            }
            Err(_) => {
                last_status = 502;
                last_msg = "Upstream request failed";
            }
        }
    }
    respond_error(req, last_status, last_msg);
}

fn resolve_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Failed to resolve app cache dir: {}", e))?;
    let dir = base.join("scenario-assets");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create cache dir: {}", e))?;
    Ok(dir)
}

fn scan_dir_stats(dir: &Path) -> (u64, u64) {
    let mut files = 0u64;
    let mut bytes = 0u64;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        let Ok(entries) = fs::read_dir(&cur) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    files += 1;
                    bytes += meta.len();
                }
            }
        }
    }
    (files, bytes)
}

#[tauri::command]
pub fn ensure_asset_cache_proxy(
    app: AppHandle,
    asset_upstream: String,
    json_upstream: Option<String>,
) -> Result<CacheProxyInfo, String> {
    let clean_asset = sanitize_upstream(&asset_upstream)?;
    let clean_json = match json_upstream {
        Some(j) if !j.trim().is_empty() => sanitize_upstream(&j)?,
        _ => clean_asset.clone(),
    };

    if let Some(existing) = PROXY_STATE.get() {
        if let Ok(mut guard) = existing.upstream.write() {
            guard.asset_base = clean_asset;
            guard.json_base = clean_json;
        }
        return Ok(CacheProxyInfo {
            local_asset_base_url: format!("http://127.0.0.1:{}/asset", existing.port),
            local_json_base_url: format!("http://127.0.0.1:{}/json", existing.port),
            cache_dir: existing.cache_dir.to_string_lossy().to_string(),
            port: existing.port,
        });
    }

    let cache_dir = resolve_cache_dir(&app)?;
    let server = Server::http("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind local asset cache proxy: {}", e))?;
    let port = server
        .server_addr()
        .to_ip()
        .map(|a| a.port())
        .ok_or_else(|| "Unable to determine local proxy port".to_string())?;

    let upstream = Arc::new(RwLock::new(UpstreamConfig {
        asset_base: clean_asset,
        json_base: clean_json,
    }));
    let hits = Arc::new(AtomicU64::new(0));
    let misses = Arc::new(AtomicU64::new(0));

    let client = Arc::new(
        Client::builder()
            .user_agent("SCTranslationStudio/1.6.1")
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| format!("Failed to build HTTP client: {}", e))?,
    );

    let state = ProxyState {
        port,
        cache_dir: cache_dir.clone(),
        upstream: Arc::clone(&upstream),
        hits: Arc::clone(&hits),
        misses: Arc::clone(&misses),
    };

    let _ = PROXY_STATE.set(state);

    let thread_cache_dir = cache_dir.clone();
    thread::spawn(move || {
        for req in server.incoming_requests() {
            let c_dir = thread_cache_dir.clone();
            let c_up = Arc::clone(&upstream);
            let c_hits = Arc::clone(&hits);
            let c_misses = Arc::clone(&misses);
            let c_client = Arc::clone(&client);
            thread::spawn(move || {
                handle_request(req, &c_dir, &c_up, &c_hits, &c_misses, &c_client);
            });
        }
    });

    Ok(CacheProxyInfo {
        local_asset_base_url: format!("http://127.0.0.1:{}/asset", port),
        local_json_base_url: format!("http://127.0.0.1:{}/json", port),
        cache_dir: cache_dir.to_string_lossy().to_string(),
        port,
    })
}

#[tauri::command]
pub fn get_asset_cache_stats(app: AppHandle) -> Result<AssetCacheStats, String> {
    let cache_dir = resolve_cache_dir(&app)?;
    let (file_count, total_bytes) = scan_dir_stats(&cache_dir);
    let (hit_count, miss_count) = PROXY_STATE
        .get()
        .map(|s| {
            (
                s.hits.load(Ordering::Relaxed),
                s.misses.load(Ordering::Relaxed),
            )
        })
        .unwrap_or((0, 0));

    Ok(AssetCacheStats {
        cache_dir: cache_dir.to_string_lossy().to_string(),
        file_count,
        total_bytes,
        hit_count,
        miss_count,
    })
}

#[tauri::command]
pub fn clear_asset_cache(app: AppHandle) -> Result<AssetCacheStats, String> {
    let cache_dir = resolve_cache_dir(&app)?;
    if cache_dir.exists() {
        let _ = fs::remove_dir_all(&cache_dir);
    }
    fs::create_dir_all(&cache_dir).map_err(|e| format!("Failed to recreate cache dir: {}", e))?;
    if let Some(s) = PROXY_STATE.get() {
        s.hits.store(0, Ordering::Relaxed);
        s.misses.store(0, Ordering::Relaxed);
    }
    get_asset_cache_stats(app)
}

#[tauri::command]
pub fn open_asset_cache_dir(app: AppHandle) -> Result<(), String> {
    let cache_dir = resolve_cache_dir(&app)?;
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&cache_dir)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {}", e))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&cache_dir)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {}", e))?;
        return Ok(());
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&cache_dir)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {}", e))?;
        return Ok(());
    }
}
