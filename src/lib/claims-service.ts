import type {
  AppSettings,
  AuthSession,
  CatalogStoryEntry,
  ClaimsIndex,
  StoryClaimRecord,
} from '../types/catalog';

export const CLAIM_TITLE_PREFIX = '[CLAIM] ';
export const DEFAULT_CLAIM_DAYS = 14;
export const MAX_CLAIM_DAYS = 30;

export interface RawGitHubIssue {
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  html_url: string;
  created_at: string;
  updated_at: string;
  pull_request?: unknown;
  user: {
    id: number;
    login: string;
  } | null;
}

async function httpFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      const mod = await import('@tauri-apps/plugin-http');
      return await mod.fetch(url, init);
    }
  } catch {
    // Fallback to browser fetch
  }
  return fetch(url, init);
}

async function ghApi<T>(token: string, apiPath: string, init: RequestInit = {}): Promise<T> {
  const resp = await httpFetch(`https://api.github.com${apiPath}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token.trim()}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    throw new Error(`GitHub API 失败 (${resp.status})：${txt.slice(0, 180) || resp.statusText}`);
  }
  if (resp.status === 204) return undefined as T;
  return (await resp.json()) as T;
}

function normalizeInfoPath(raw: string): string {
  return raw.trim().replace(/^\/+/, '').replace(/\\/g, '/');
}

function isValidInfoPath(infoPath: string): boolean {
  return /^[a-z0-9_]+\/[a-zA-Z0-9_.-]+\.json$/i.test(infoPath) && !infoPath.includes('..');
}

function extractJsonBlock(body: string): Record<string, unknown> | null {
  if (!body) return null;
  const fenced = /```json\s*([\s\S]*?)```/i.exec(body);
  const candidate = fenced ? fenced[1].trim() : body.trim();
  if (!candidate.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function parseClaimIssueClient(
  issue: RawGitHubIssue,
  nowMs = Date.now(),
): StoryClaimRecord | null {
  if (issue.state !== 'open' || issue.pull_request || !issue.user) return null;
  const trimmedTitle = issue.title.trim();
  if (!trimmedTitle.toUpperCase().startsWith('[CLAIM]')) return null;

  const payload = extractJsonBlock(issue.body ?? '');
  let infoPath = normalizeInfoPath(trimmedTitle.replace(/^\[CLAIM\]\s*/i, '').split(/\s+/)[0] ?? '');
  if (!infoPath && typeof payload?.infoPath === 'string') {
    infoPath = normalizeInfoPath(payload.infoPath);
  }
  if (!isValidInfoPath(infoPath)) return null;

  const createdMs = Date.parse(issue.created_at);
  const updatedMs = Date.parse(issue.updated_at || issue.created_at);
  const baseMs = Number.isFinite(createdMs) ? createdMs : nowMs;
  const maxAnchorMs = Number.isFinite(updatedMs) ? Math.max(baseMs, updatedMs) : baseMs;

  const rawDays = Number(payload?.expiresDays);
  const days =
    Number.isFinite(rawDays) && rawDays > 0
      ? Math.max(1, Math.min(MAX_CLAIM_DAYS, Math.round(rawDays)))
      : DEFAULT_CLAIM_DAYS;

  let expiresMs = baseMs + days * 86_400_000;
  if (typeof payload?.expiresAt === 'string') {
    const parsedExp = Date.parse(payload.expiresAt);
    if (Number.isFinite(parsedExp)) {
      expiresMs = Math.min(parsedExp, maxAnchorMs + MAX_CLAIM_DAYS * 86_400_000);
    }
  }
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) return null;

  const storyIdFromPath = infoPath.split('/').pop()?.replace(/\.json$/i, '') ?? infoPath;
  const displayName =
    (typeof payload?.translatorName === 'string' ? payload.translatorName.trim() : '') ||
    issue.user.login;

  return {
    infoPath,
    storyId:
      (typeof payload?.storyId === 'string' ? payload.storyId.trim() : '') || storyIdFromPath,
    title: (typeof payload?.title === 'string' ? payload.title.trim() : '') || infoPath,
    issueNumber: issue.number,
    issueUrl: issue.html_url,
    claimerGithubId: issue.user.id,
    claimerLogin: issue.user.login,
    claimerDisplayName: displayName,
    claimedAt: new Date(baseMs).toISOString(),
    expiresAt: new Date(expiresMs).toISOString(),
    note: (typeof payload?.note === 'string' ? payload.note.trim() : '').slice(0, 200),
  };
}

export function buildClaimIssueBody(params: {
  infoPath: string;
  storyId: string;
  title: string;
  translatorName: string;
  expiresAt: string;
  expiresDays: number;
  note?: string;
}): string {
  const jsonPayload = {
    infoPath: params.infoPath,
    storyId: params.storyId,
    title: params.title,
    translatorName: params.translatorName,
    expiresDays: params.expiresDays,
    expiresAt: params.expiresAt,
    note: (params.note ?? '').trim().slice(0, 200),
  };
  return [
    `> 本 Issue 由 **SC Translation Studio** 自动创建，用于单话翻译认领与防撞车提醒。`,
    '',
    `- **剧情路径**：\`${params.infoPath}\``,
    `- **认领译者**：${params.translatorName}`,
    `- **有效期至**：\`${params.expiresAt.slice(0, 10)}\`（到期未提交译文将由系统自动释放）`,
    ...(jsonPayload.note ? [`- **备注**：${jsonPayload.note}`] : []),
    '',
    '```json',
    JSON.stringify(jsonPayload, null, 2),
    '```',
  ].join('\n');
}

export function isClaimExpired(claim: StoryClaimRecord, nowMs = Date.now()): boolean {
  const exp = Date.parse(claim.expiresAt);
  return !Number.isFinite(exp) || exp <= nowMs;
}

export function formatRemainingClaimDays(expiresAt: string, nowMs = Date.now()): string {
  const exp = Date.parse(expiresAt);
  if (!Number.isFinite(exp)) return '已过期';
  const diffMs = exp - nowMs;
  if (diffMs <= 0) return '已过期';
  const days = Math.ceil(diffMs / 86_400_000);
  if (days <= 1) return '剩余不足 1 天';
  return `剩余 ${days} 天`;
}

export function canClaimStory(
  story: CatalogStoryEntry,
  activeClaim: StoryClaimRecord | null | undefined,
  currentUserId: number | null,
): boolean {
  if (activeClaim && !isClaimExpired(activeClaim)) return false;
  if (story.status === 'human_full') return false;
  if (
    story.status === 'human_partial' &&
    story.ownerGithubId !== null &&
    story.ownerGithubId !== currentUserId
  ) {
    return false;
  }
  return true;
}

export function canManageClaim(
  claim: StoryClaimRecord | null | undefined,
  currentUserId: number | null,
  isAdmin: boolean,
): boolean {
  if (!claim) return false;
  if (isAdmin) return true;
  return currentUserId !== null && claim.claimerGithubId === currentUserId;
}

function getMirrorCandidates(settings: AppSettings): string[] {
  const out: string[] = [];
  if (settings.customMirrorUrl.trim()) {
    out.push(settings.customMirrorUrl.trim().replace(/\/+$/, ''));
  }
  for (const m of settings.mirrorBaseUrls) {
    const clean = m.trim().replace(/\/+$/, '');
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

async function fetchStaticClaimsJson(settings: AppSettings): Promise<Map<string, StoryClaimRecord>> {
  const map = new Map<string, StoryClaimRecord>();
  const nowMs = Date.now();
  for (const base of getMirrorCandidates(settings)) {
    try {
      const resp = await httpFetch(`${base}/meta/claims.json?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!resp.ok) continue;
      const data = (await resp.json()) as ClaimsIndex;
      if (data && data.claims && typeof data.claims === 'object') {
        for (const [k, rec] of Object.entries(data.claims)) {
          if (rec && !isClaimExpired(rec, nowMs)) {
            map.set(k, rec);
          }
        }
      }
      return map;
    } catch {
      // Try next mirror
    }
  }
  return map;
}

async function fetchLiveOpenClaimIssues(
  settings: AppSettings,
  token: string,
): Promise<Map<string, StoryClaimRecord>> {
  const issues = await ghApi<RawGitHubIssue[]>(
    token,
    `/repos/${settings.dataRepoOwner}/${settings.dataRepoName}/issues?state=open&per_page=100`,
  );
  const nowMs = Date.now();
  const sorted = [...issues].sort((a, b) => a.number - b.number);
  const map = new Map<string, StoryClaimRecord>();
  for (const issue of sorted) {
    const parsed = parseClaimIssueClient(issue, nowMs);
    if (!parsed) continue;
    if (!map.has(parsed.infoPath)) {
      map.set(parsed.infoPath, parsed);
    }
  }
  return map;
}

/**
 * Fetch active story claims.
 * - Authenticated users query GitHub Issues live (instant <1s visibility, 5,000 req/hr quota),
 *   falling back to `meta/claims.json` if GitHub API is unreachable.
 * - Unauthenticated users read `meta/claims.json` from Pages mirrors (zero API rate limit).
 */
export async function fetchClaimsMap(
  settings: AppSettings,
  session: AuthSession | null,
): Promise<Map<string, StoryClaimRecord>> {
  if (session?.token) {
    try {
      return await fetchLiveOpenClaimIssues(settings, session.token);
    } catch {
      // Fall back to static mirror if GitHub API fails
    }
  }
  return await fetchStaticClaimsJson(settings);
}

export async function claimStoryOnGitHub(params: {
  story: CatalogStoryEntry;
  session: AuthSession;
  settings: AppSettings;
  note?: string;
  expiresDays?: number;
}): Promise<StoryClaimRecord> {
  const { story, session, settings, note = '', expiresDays = DEFAULT_CLAIM_DAYS } = params;
  const clampedDays = Math.max(1, Math.min(MAX_CLAIM_DAYS, Math.round(expiresDays)));

  // Pre-flight check against live open issues to prevent double-claiming
  const liveMap = await fetchLiveOpenClaimIssues(settings, session.token);
  const existing = liveMap.get(story.infoPath);
  if (existing) {
    throw new Error(
      `该话已由「${existing.claimerDisplayName} (@${existing.claimerLogin})」认领（至 ${existing.expiresAt.slice(0, 10)}），请先查看 #${existing.issueNumber} 沟通。`,
    );
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + clampedDays * 86_400_000).toISOString();
  const translatorName = session.translatorDisplayName.trim() || session.user.login;
  const storyTitle = `${story.cardOrEventName} #${story.part}${story.title ? ` · ${story.title}` : ''}`;

  const created = await ghApi<RawGitHubIssue>(
    session.token,
    `/repos/${settings.dataRepoOwner}/${settings.dataRepoName}/issues`,
    {
      method: 'POST',
      body: JSON.stringify({
        title: `${CLAIM_TITLE_PREFIX}${story.infoPath}`,
        body: buildClaimIssueBody({
          infoPath: story.infoPath,
          storyId: story.storyId,
          title: storyTitle,
          translatorName,
          expiresAt,
          expiresDays: clampedDays,
          note,
        }),
      }),
    },
  );

  const parsed = parseClaimIssueClient(created, now.getTime());
  if (parsed) return parsed;
  return {
    infoPath: story.infoPath,
    storyId: story.storyId,
    title: storyTitle,
    issueNumber: created.number,
    issueUrl: created.html_url,
    claimerGithubId: session.user.id,
    claimerLogin: session.user.login,
    claimerDisplayName: translatorName,
    claimedAt: now.toISOString(),
    expiresAt,
    note: note.trim().slice(0, 200),
  };
}

export async function renewStoryClaimOnGitHub(params: {
  claim: StoryClaimRecord;
  session: AuthSession;
  settings: AppSettings;
  extraDays?: number;
}): Promise<StoryClaimRecord> {
  const { claim, session, settings, extraDays = DEFAULT_CLAIM_DAYS } = params;
  const clampedDays = Math.max(1, Math.min(MAX_CLAIM_DAYS, Math.round(extraDays)));
  const expiresAt = new Date(Date.now() + clampedDays * 86_400_000).toISOString();

  await ghApi<RawGitHubIssue>(
    session.token,
    `/repos/${settings.dataRepoOwner}/${settings.dataRepoName}/issues/${claim.issueNumber}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        body: buildClaimIssueBody({
          infoPath: claim.infoPath,
          storyId: claim.storyId,
          title: claim.title,
          translatorName: claim.claimerDisplayName,
          expiresAt,
          expiresDays: clampedDays,
          note: claim.note,
        }),
      }),
    },
  );

  return {
    ...claim,
    expiresAt,
  };
}

export async function releaseStoryClaimOnGitHub(params: {
  claim: StoryClaimRecord;
  session: AuthSession;
  settings: AppSettings;
  reason?: string;
}): Promise<void> {
  const { claim, session, settings, reason } = params;
  if (reason?.trim()) {
    try {
      await ghApi(
        session.token,
        `/repos/${settings.dataRepoOwner}/${settings.dataRepoName}/issues/${claim.issueNumber}/comments`,
        {
          method: 'POST',
          body: JSON.stringify({ body: reason.trim() }),
        },
      );
    } catch {
      // Ignore comment errors if closing succeeds
    }
  }
  await ghApi(
    session.token,
    `/repos/${settings.dataRepoOwner}/${settings.dataRepoName}/issues/${claim.issueNumber}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ state: 'closed' }),
    },
  );
}
