import type { AuthSession, GitHubUser } from '../types/catalog';

const SESSION_KEY = 'sczh-studio-gh-session';

export interface DeviceCodeResponse {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export function loadAuthSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthSession;
  } catch {
    return null;
  }
}

export function saveAuthSession(session: AuthSession | null): void {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
  } else {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }
}

async function httpFetch(url: string, init?: RequestInit): Promise<Response> {
  // In Tauri v2 desktop runtime, use tauri-plugin-http fetch to avoid browser CORS restrictions on github.com/login/device
  try {
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      const mod = await import('@tauri-apps/plugin-http');
      return await mod.fetch(url, init);
    }
  } catch {
    // Fall back to standard browser fetch
  }
  return fetch(url, init);
}

export async function fetchGitHubUser(token: string): Promise<GitHubUser> {
  const resp = await httpFetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${token.trim()}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!resp.ok) {
    throw new Error(`GitHub 身份校验失败 (HTTP ${resp.status})，请检查 Token 是否有效且勾选 public_repo 权限`);
  }
  const data = (await resp.json()) as GitHubUser;
  return data;
}

export async function loginWithPersonalToken(
  token: string,
  translatorDisplayName?: string,
): Promise<AuthSession> {
  const cleanToken = token.trim();
  const user = await fetchGitHubUser(cleanToken);
  const session: AuthSession = {
    token: cleanToken,
    user,
    translatorDisplayName: (translatorDisplayName || user.name || user.login).trim(),
    authMode: 'pat',
  };
  saveAuthSession(session);
  return session;
}

export async function startDeviceOAuthFlow(clientId: string): Promise<DeviceCodeResponse> {
  const resp = await httpFetch('https://github.com/login/device/code', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: clientId.trim(),
      scope: 'public_repo read:user',
    }),
  });
  if (!resp.ok) {
    throw new Error(`无法发起 GitHub OAuth Device 登录 (HTTP ${resp.status})`);
  }
  const data = (await resp.json()) as DeviceCodeResponse & { error_description?: string };
  if (!data.device_code || !data.user_code) {
    throw new Error(data.error_description || 'GitHub 未返回有效设备验证码，请检查 OAuth Client ID 配置');
  }
  return data;
}

export async function pollDeviceOAuthToken(
  clientId: string,
  deviceCode: string,
  intervalSec: number,
  signal?: AbortSignal,
): Promise<AuthSession> {
  let delayMs = Math.max(5, intervalSec || 5) * 1000;

  while (!signal?.aborted) {
    await new Promise((r) => setTimeout(r, delayMs));
    if (signal?.aborted) throw new Error('已取消登录');

    const resp = await httpFetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: clientId.trim(),
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    });

    const data = (await resp.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (data.access_token) {
      const user = await fetchGitHubUser(data.access_token);
      const session: AuthSession = {
        token: data.access_token,
        user,
        translatorDisplayName: (user.name || user.login).trim(),
        authMode: 'device_oauth',
      };
      saveAuthSession(session);
      return session;
    }

    if (data.error === 'authorization_pending') {
      continue;
    }
    if (data.error === 'slow_down') {
      delayMs += 5000;
      continue;
    }
    throw new Error(data.error_description || data.error || 'GitHub 授权失败或已过期');
  }

  throw new Error('已取消登录');
}
