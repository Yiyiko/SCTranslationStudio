export interface DesktopCacheProxyInfo {
  localAssetBaseUrl: string;
  localJsonBaseUrl: string;
  cacheDir: string;
  port: number;
}

export interface DesktopAssetCacheStats {
  cacheDir: string;
  fileCount: number;
  totalBytes: number;
  hitCount: number;
  missCount: number;
}

export function isDesktopTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function ensureDesktopAssetCacheProxy(
  assetUpstream: string,
  jsonUpstream?: string,
): Promise<DesktopCacheProxyInfo | null> {
  if (!isDesktopTauri()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<DesktopCacheProxyInfo>('ensure_asset_cache_proxy', {
      assetUpstream,
      jsonUpstream: jsonUpstream || assetUpstream,
    });
  } catch {
    return null;
  }
}

export async function getDesktopAssetCacheStats(): Promise<DesktopAssetCacheStats | null> {
  if (!isDesktopTauri()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<DesktopAssetCacheStats>('get_asset_cache_stats');
  } catch {
    return null;
  }
}

export async function clearDesktopAssetCache(): Promise<DesktopAssetCacheStats | null> {
  if (!isDesktopTauri()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<DesktopAssetCacheStats>('clear_asset_cache');
  } catch {
    return null;
  }
}

export async function openDesktopAssetCacheDir(): Promise<boolean> {
  if (!isDesktopTauri()) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke<void>('open_asset_cache_dir');
    return true;
  } catch {
    return false;
  }
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
