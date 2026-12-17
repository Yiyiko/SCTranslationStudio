import type { AppSettings, AuthSession } from '../types/catalog';

export const DEFAULT_PLUGIN_REPO = 'ShinyColors-zh';
export const PLUGIN_SYNC_WORKFLOW = 'sync-and-deploy.yml';
export const SC_VIEWER_SYNC_WORKFLOW = 'daily-sc-viewer-sync.yml';
export const SYNC_TRIGGER_FILE = 'data/sync-trigger.json';
export const R2_SYNC_TRIGGER_FILE = 'meta/r2-sync-trigger.json';

export type SyncTriggerMethod = 'workflow_dispatch' | 'repository_dispatch' | 'trigger_file';

export interface PluginWorkflowRun {
  id: number;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
  event: string;
}

export interface PluginSyncStatus {
  pluginOwner: string;
  pluginRepo: string;
  pluginVersion: string | null;
  pluginGeneratedAt: string | null;
  pluginSyncedCommit: string | null;
  dataLatestCommit: string | null;
  dataLatestMessage: string | null;
  dataLatestAt: string | null;
  isUpToDate: boolean;
  latestRun: PluginWorkflowRun | null;
}

export interface TriggerSyncResult {
  method: SyncTriggerMethod;
  triggeredAt: string;
  actionsUrl: string;
}

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function buildGitHubHeaders(token?: string, withJson = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token?.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  if (withJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

async function parseErrorMessage(resp: Response): Promise<string> {
  const text = await resp.text().catch(() => '');
  try {
    const parsed = JSON.parse(text) as { message?: string };
    if (parsed.message) return parsed.message;
  } catch {
    // keep raw text
  }
  return text || `HTTP ${resp.status}`;
}

export function isCommitSynced(
  syncedCommit: string | null | undefined,
  latestCommit: string | null | undefined,
): boolean {
  const a = (syncedCommit ?? '').trim().toLowerCase();
  const b = (latestCommit ?? '').trim().toLowerCase();
  if (!a || !b) return false;
  return a === b || a.startsWith(b) || b.startsWith(a);
}

export function getPluginActionsUrl(owner: string, pluginRepo = DEFAULT_PLUGIN_REPO): string {
  return `https://github.com/${owner}/${pluginRepo}/actions/workflows/${PLUGIN_SYNC_WORKFLOW}`;
}

export function getCatalogSyncActionsUrl(owner: string, dataRepo: string): string {
  return `https://github.com/${owner}/${dataRepo}/actions/workflows/${SC_VIEWER_SYNC_WORKFLOW}`;
}

export async function fetchLatestCatalogSyncRun(
  settings: AppSettings,
  token?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PluginWorkflowRun | null> {
  const owner = settings.dataRepoOwner;
  const repo = settings.dataRepoName;
  const resp = await fetchImpl(
    `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${SC_VIEWER_SYNC_WORKFLOW}/runs?per_page=1`,
    {
      headers: buildGitHubHeaders(token),
      cache: 'no-store',
    },
  );
  if (!resp.ok) return null;
  const data = (await resp.json()) as {
    workflow_runs?: Array<{
      id: number;
      status: string;
      conclusion: string | null;
      html_url: string;
      created_at: string;
      updated_at: string;
      event: string;
    }>;
  };
  const run = data.workflow_runs?.[0];
  if (!run) return null;
  return {
    id: run.id,
    status: run.status,
    conclusion: run.conclusion,
    htmlUrl: run.html_url,
    createdAt: run.created_at,
    updatedAt: run.updated_at,
    event: run.event,
  };
}

export async function fetchLatestPluginSyncRun(
  settings: AppSettings,
  token?: string,
  pluginRepo = DEFAULT_PLUGIN_REPO,
  fetchImpl: typeof fetch = fetch,
): Promise<PluginWorkflowRun | null> {
  const owner = settings.dataRepoOwner;
  const resp = await fetchImpl(
    `https://api.github.com/repos/${owner}/${pluginRepo}/actions/workflows/${PLUGIN_SYNC_WORKFLOW}/runs?per_page=1`,
    {
      headers: buildGitHubHeaders(token),
      cache: 'no-store',
    },
  );
  if (!resp.ok) return null;
  const data = (await resp.json()) as {
    workflow_runs?: Array<{
      id: number;
      status: string;
      conclusion: string | null;
      html_url: string;
      created_at: string;
      updated_at: string;
      event: string;
    }>;
  };
  const run = data.workflow_runs?.[0];
  if (!run) return null;
  return {
    id: run.id,
    status: run.status,
    conclusion: run.conclusion,
    htmlUrl: run.html_url,
    createdAt: run.created_at,
    updatedAt: run.updated_at,
    event: run.event,
  };
}

async function fetchLivePluginManifest(
  owner: string,
  pluginRepo: string,
  fetchImpl: typeof fetch,
): Promise<{ version?: string; generatedAt?: string; upstreamCommit?: string } | null> {
  const urls = [
    `https://${owner.toLowerCase()}.github.io/${pluginRepo}/manifest.json?t=${Date.now()}`,
    `https://cdn.jsdelivr.net/gh/${owner}/${pluginRepo}@gh-pages/manifest.json?t=${Date.now()}`,
  ];
  for (const url of urls) {
    try {
      const resp = await fetchImpl(url, { cache: 'no-store' });
      if (!resp.ok) continue;
      return (await resp.json()) as {
        version?: string;
        generatedAt?: string;
        upstreamCommit?: string;
      };
    } catch {
      // try next mirror
    }
  }
  return null;
}

export async function fetchPluginSyncStatus(
  settings: AppSettings,
  token?: string,
  pluginRepo = DEFAULT_PLUGIN_REPO,
  fetchImpl: typeof fetch = fetch,
): Promise<PluginSyncStatus> {
  const owner = settings.dataRepoOwner;
  const [manifest, dataCommit, latestRun] = await Promise.all([
    fetchLivePluginManifest(owner, pluginRepo, fetchImpl),
    (async () => {
      try {
        const resp = await fetchImpl(
          `https://api.github.com/repos/${settings.dataRepoOwner}/${settings.dataRepoName}/commits/main`,
          {
            headers: buildGitHubHeaders(token),
            cache: 'no-store',
          },
        );
        if (!resp.ok) return null;
        return (await resp.json()) as {
          sha?: string;
          commit?: { message?: string; committer?: { date?: string } };
        };
      } catch {
        return null;
      }
    })(),
    fetchLatestPluginSyncRun(settings, token, pluginRepo, fetchImpl).catch(() => null),
  ]);

  const pluginSyncedCommit = manifest?.upstreamCommit ?? null;
  const dataLatestCommit = dataCommit?.sha ?? null;

  return {
    pluginOwner: owner,
    pluginRepo,
    pluginVersion: manifest?.version ?? null,
    pluginGeneratedAt: manifest?.generatedAt ?? null,
    pluginSyncedCommit,
    dataLatestCommit,
    dataLatestMessage: dataCommit?.commit?.message?.split('\n')[0] ?? null,
    dataLatestAt: dataCommit?.commit?.committer?.date ?? null,
    isUpToDate: isCommitSynced(pluginSyncedCommit, dataLatestCommit),
    latestRun,
  };
}

/**
 * Trigger ShinyColors-zh `Sync Upstream & Deploy Pages` workflow with automatic 3-tier fallback:
 * 1. workflow_dispatch (zero commits, requires repo/workflow or Actions:write)
 * 2. repository_dispatch (zero commits, event_type: sync-upstream)
 * 3. Contents API update to data/sync-trigger.json (works with public_repo-only tokens)
 */
export async function triggerPluginSync(params: {
  session: AuthSession;
  settings: AppSettings;
  pluginRepo?: string;
  fetchImpl?: typeof fetch;
}): Promise<TriggerSyncResult> {
  const { session, settings, pluginRepo = DEFAULT_PLUGIN_REPO, fetchImpl = fetch } = params;
  const owner = settings.dataRepoOwner;
  const triggeredAt = new Date().toISOString();
  const actionsUrl = getPluginActionsUrl(owner, pluginRepo);

  // Tier 1: workflow_dispatch
  const wfResp = await fetchImpl(
    `https://api.github.com/repos/${owner}/${pluginRepo}/actions/workflows/${PLUGIN_SYNC_WORKFLOW}/dispatches`,
    {
      method: 'POST',
      headers: buildGitHubHeaders(session.token, true),
      body: JSON.stringify({ ref: 'main' }),
    },
  );
  if (wfResp.ok) {
    return { method: 'workflow_dispatch', triggeredAt, actionsUrl };
  }
  if (wfResp.status !== 403 && wfResp.status !== 404 && wfResp.status !== 422) {
    throw new Error(`触发同步失败 (HTTP ${wfResp.status}): ${await parseErrorMessage(wfResp)}`);
  }

  // Tier 2: repository_dispatch
  const dispResp = await fetchImpl(`https://api.github.com/repos/${owner}/${pluginRepo}/dispatches`, {
    method: 'POST',
    headers: buildGitHubHeaders(session.token, true),
    body: JSON.stringify({
      event_type: 'sync-upstream',
      client_payload: {
        triggeredAt,
        triggeredBy: session.user.login,
        source: 'SCTranslationStudio',
      },
    }),
  });
  if (dispResp.ok) {
    return { method: 'repository_dispatch', triggeredAt, actionsUrl };
  }
  if (dispResp.status !== 403 && dispResp.status !== 404 && dispResp.status !== 422) {
    throw new Error(`触发同步失败 (HTTP ${dispResp.status}): ${await parseErrorMessage(dispResp)}`);
  }

  // Tier 3: public_repo-compatible fallback via data/sync-trigger.json
  let existingSha: string | undefined;
  const getResp = await fetchImpl(
    `https://api.github.com/repos/${owner}/${pluginRepo}/contents/${SYNC_TRIGGER_FILE}?ref=main`,
    {
      headers: buildGitHubHeaders(session.token),
      cache: 'no-store',
    },
  );
  if (getResp.ok) {
    const existing = (await getResp.json()) as { sha?: string };
    existingSha = existing.sha;
  } else if (getResp.status !== 404) {
    throw new Error(`读取同步触发标记失败 (HTTP ${getResp.status}): ${await parseErrorMessage(getResp)}`);
  }

  const triggerPayload =
    JSON.stringify(
      {
        triggeredAt,
        triggeredBy: session.user.login,
        source: 'SCTranslationStudio',
      },
      null,
      2,
    ) + '\n';

  const putBody: Record<string, string> = {
    message: `chore(sync): manual trigger upstream sync to game plugin by @${session.user.login}`,
    content: toBase64Utf8(triggerPayload),
    branch: 'main',
  };
  if (existingSha) putBody.sha = existingSha;

  const putResp = await fetchImpl(
    `https://api.github.com/repos/${owner}/${pluginRepo}/contents/${SYNC_TRIGGER_FILE}`,
    {
      method: 'PUT',
      headers: buildGitHubHeaders(session.token, true),
      body: JSON.stringify(putBody),
    },
  );
  if (!putResp.ok) {
    throw new Error(
      `触发同步失败 (HTTP ${putResp.status}): ${await parseErrorMessage(putResp)}（请确认当前管理员 Token 对 ${owner}/${pluginRepo} 具有写入权限）`,
    );
  }

  return { method: 'trigger_file', triggeredAt, actionsUrl };
}

export async function triggerScViewerCardSync(params: {
  session: AuthSession;
  settings: AppSettings;
  fetchImpl?: typeof fetch;
}): Promise<TriggerSyncResult> {
  const { session, settings, fetchImpl = fetch } = params;
  const owner = settings.dataRepoOwner;
  const repo = settings.dataRepoName;
  const triggeredAt = new Date().toISOString();
  const actionsUrl = getCatalogSyncActionsUrl(owner, repo);

  // Tier 1: Direct workflow_dispatch (requires workflow scope)
  const resp = await fetchImpl(
    `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${SC_VIEWER_SYNC_WORKFLOW}/dispatches`,
    {
      method: 'POST',
      headers: buildGitHubHeaders(session.token, true),
      body: JSON.stringify({ ref: 'main' }),
    },
  );
  if (resp.ok) {
    return { method: 'workflow_dispatch', triggeredAt, actionsUrl };
  }
  if (resp.status !== 403 && resp.status !== 404 && resp.status !== 422) {
    throw new Error(`触发 R2 新卡/剧情同步失败 (HTTP ${resp.status}): ${await parseErrorMessage(resp)}`);
  }

  // Tier 2: public_repo-compatible fallback via meta/r2-sync-trigger.json
  let existingSha: string | undefined;
  const getResp = await fetchImpl(
    `https://api.github.com/repos/${owner}/${repo}/contents/${R2_SYNC_TRIGGER_FILE}?ref=main`,
    {
      headers: buildGitHubHeaders(session.token),
      cache: 'no-store',
    },
  );
  if (getResp.ok) {
    const existing = (await getResp.json()) as { sha?: string };
    existingSha = existing.sha;
  } else if (getResp.status !== 404) {
    throw new Error(
      `读取 R2 同步触发标记失败 (HTTP ${getResp.status}): ${await parseErrorMessage(getResp)}`,
    );
  }

  const triggerPayload =
    JSON.stringify(
      {
        triggeredAt,
        triggeredBy: session.user.login,
        source: 'SCTranslationStudio',
      },
      null,
      2,
    ) + '\n';

  const putBody: Record<string, string> = {
    message: `chore(sync): manual trigger R2 catalog & template sync by @${session.user.login}`,
    content: toBase64Utf8(triggerPayload),
    branch: 'main',
  };
  if (existingSha) putBody.sha = existingSha;

  const putResp = await fetchImpl(
    `https://api.github.com/repos/${owner}/${repo}/contents/${R2_SYNC_TRIGGER_FILE}`,
    {
      method: 'PUT',
      headers: buildGitHubHeaders(session.token, true),
      body: JSON.stringify(putBody),
    },
  );
  if (!putResp.ok) {
    throw new Error(
      `触发 R2 新卡/剧情同步失败 (HTTP ${putResp.status}): ${await parseErrorMessage(putResp)}（请确认当前管理员 Token 对 ${owner}/${repo} 具有写入权限）`,
    );
  }

  return { method: 'trigger_file', triggeredAt, actionsUrl };
}
