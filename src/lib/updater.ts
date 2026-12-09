export const APP_VERSION = '1.2.1';
export const STUDIO_REPO = 'Yiyiko/SCTranslationStudio';

export interface AppUpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseNotes: string;
  downloadUrl: string;
  canInstallInApp: boolean;
  installFn?: () => Promise<void>;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

export async function checkAppBinaryUpdate(): Promise<AppUpdateInfo> {
  // 1. Try native Tauri v2 signed updater first when running inside desktop binary
  try {
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      const { check } = await import('@tauri-apps/plugin-updater');
      const { relaunch } = await import('@tauri-apps/plugin-process');
      const update = await check();
      if (update) {
        return {
          hasUpdate: true,
          currentVersion: APP_VERSION,
          latestVersion: update.version,
          releaseNotes: update.body || '发现新版 SC Translation Studio，建议立即更新以获取最新功能与修复。',
          downloadUrl: `https://github.com/${STUDIO_REPO}/releases/latest`,
          canInstallInApp: true,
          installFn: async () => {
            await update.downloadAndInstall();
            await relaunch();
          },
        };
      }
      return {
        hasUpdate: false,
        currentVersion: APP_VERSION,
        latestVersion: APP_VERSION,
        releaseNotes: '',
        downloadUrl: `https://github.com/${STUDIO_REPO}/releases/latest`,
        canInstallInApp: false,
      };
    }
  } catch {
    // Fall back to GitHub Releases API check
  }

  // 2. Fallback: GitHub Releases latest tag check (works both in Web Preview & unsigned dev builds)
  try {
    const resp = await fetch(`https://api.github.com/repos/${STUDIO_REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!resp.ok) {
      return {
        hasUpdate: false,
        currentVersion: APP_VERSION,
        latestVersion: APP_VERSION,
        releaseNotes: '',
        downloadUrl: `https://github.com/${STUDIO_REPO}/releases`,
        canInstallInApp: false,
      };
    }
    const rel = (await resp.json()) as {
      tag_name?: string;
      body?: string;
      html_url?: string;
    };
    const latest = (rel.tag_name ?? APP_VERSION).replace(/^v/i, '');
    return {
      hasUpdate: compareSemver(latest, APP_VERSION) > 0,
      currentVersion: APP_VERSION,
      latestVersion: latest,
      releaseNotes: rel.body || '',
      downloadUrl: rel.html_url || `https://github.com/${STUDIO_REPO}/releases/latest`,
      canInstallInApp: false,
    };
  } catch {
    return {
      hasUpdate: false,
      currentVersion: APP_VERSION,
      latestVersion: APP_VERSION,
      releaseNotes: '',
      downloadUrl: `https://github.com/${STUDIO_REPO}/releases`,
      canInstallInApp: false,
    };
  }
}
