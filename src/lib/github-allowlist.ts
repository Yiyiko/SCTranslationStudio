import type { AllowlistConfig, AppSettings, AuthSession, GitHubUser } from '../types/catalog';

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

async function ghRequest<T>(endpoint: string, token: string, init: RequestInit = {}): Promise<T> {
  const resp = await fetch(`https://api.github.com${endpoint}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.headers ?? {}),
    },
  });
  const text = await resp.text();
  if (!resp.ok) {
    let msg = text;
    try {
      const parsed = JSON.parse(text) as { message?: string };
      if (parsed.message) msg = parsed.message;
    } catch {
      // keep raw
    }
    throw new Error(`GitHub API ${resp.status}: ${msg}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export async function lookupGitHubUserByLogin(login: string, token: string): Promise<GitHubUser> {
  const clean = login.trim().replace(/^@/, '');
  if (!clean) throw new Error('请输入有效的 GitHub 用户名');
  return ghRequest<GitHubUser>(`/users/${encodeURIComponent(clean)}`, token);
}

export async function fetchAllowlistFromGitHubMain(
  settings: AppSettings,
  token: string,
): Promise<{ config: AllowlistConfig; sha: string }> {
  const res = await ghRequest<{ content: string; sha: string }>(
    `/repos/${settings.dataRepoOwner}/${settings.dataRepoName}/contents/meta/allowlist.json?ref=main`,
    token,
  );
  const config = JSON.parse(fromBase64Utf8(res.content)) as AllowlistConfig;
  return { config, sha: res.sha };
}

export async function saveAllowlistToGitHubMain(params: {
  nextConfig: AllowlistConfig;
  sha: string;
  session: AuthSession;
  settings: AppSettings;
  commitMessage: string;
}): Promise<{ config: AllowlistConfig; sha: string }> {
  const { nextConfig, sha, session, settings, commitMessage } = params;
  const updated: AllowlistConfig = {
    ...nextConfig,
    updatedAt: new Date().toISOString(),
  };
  const jsonText = JSON.stringify(updated, null, 2) + '\n';

  const res = await ghRequest<{ content: { sha: string } }>(
    `/repos/${settings.dataRepoOwner}/${settings.dataRepoName}/contents/meta/allowlist.json`,
    session.token,
    {
      method: 'PUT',
      body: JSON.stringify({
        message: commitMessage,
        content: toBase64Utf8(jsonText),
        sha,
        branch: 'main',
      }),
    },
  );

  return { config: updated, sha: res.content.sha };
}

export function getWhitelistRequestIssueUrl(settings: AppSettings, login?: string): string {
  const title = encodeURIComponent(`[白名单申请] ${login ? `@${login}` : ''}`);
  return `https://github.com/${settings.dataRepoOwner}/${settings.dataRepoName}/issues/new?template=whitelist-request.yml&title=${title}`;
}
