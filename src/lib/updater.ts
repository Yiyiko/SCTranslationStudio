export const APP_VERSION = '1.6.4';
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
  // Check GitHub Releases latest tag (works reliably in both Web Preview and unsigned Windows desktop builds)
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
