mod asset_cache;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            asset_cache::ensure_asset_cache_proxy,
            asset_cache::get_asset_cache_stats,
            asset_cache::clear_asset_cache,
            asset_cache::open_asset_cache_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SC Translation Studio");
}
