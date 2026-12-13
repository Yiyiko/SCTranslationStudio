import type { AppSettings, AuthSession, CatalogStoryEntry } from '../types/catalog';
import type { StagedSubmissionFile } from './lint-core';

export interface SubmitProgressEvent {
  step: 'fork' | 'sync' | 'branch' | 'commit' | 'pr' | 'polling' | 'done';
  message: string;
}

export interface SubmissionResult {
  prNumber: number;
  prUrl: string;
  branchName: string;
  state: 'merged' | 'needs_admin_review' | 'open_pending' | 'rejected';
  gatekeeperComment?: string;
}

async function ghApi<T>(
  endpoint: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const url = endpoint.startsWith('http') ? endpoint : `https://api.github.com${endpoint}`;
  const resp = await fetch(url, {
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
      const j = JSON.parse(text) as { message?: string };
      if (j.message) msg = j.message;
    } catch {
      // keep raw
    }
    throw new Error(`GitHub API ${resp.status}: ${msg}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Pure check for whether the signed-in user can retract/delete an uploaded story translation.
 * Regular translators may ONLY retract their own uploaded (`ownershipSource === 'human'`) stories;
 * repository admins hold maintenance override permission.
 */
export function canRetractStory(
  story: CatalogStoryEntry,
  currentUserId: number | null,
  isAdmin: boolean,
): boolean {
  if (!story.dataRelPath || currentUserId === null) return false;
  if (isAdmin) return true;
  return (
    story.ownershipSource === 'human' &&
    story.ownerGithubId !== null &&
    story.ownerGithubId === currentUserId
  );
}

export function buildDeleteTreeItem(repoPath: string): {
  path: string;
  mode: '100644';
  type: 'blob';
  sha: null;
} {
  return {
    path: repoPath,
    mode: '100644',
    type: 'blob',
    sha: null,
  };
}

async function prepareTargetRepoContext(params: {
  session: AuthSession;
  settings: AppSettings;
  onProgress?: (ev: SubmitProgressEvent) => void;
}): Promise<{
  upstreamOwner: string;
  upstreamRepo: string;
  targetOwner: string;
  targetRepo: string;
  isOwner: boolean;
  commitParentSha: string;
  parentTreeSha: string;
}> {
  const { session, settings, onProgress } = params;
  const upstreamOwner = settings.dataRepoOwner;
  const upstreamRepo = settings.dataRepoName;
  const userLogin = session.user.login;
  const token = session.token;
  const isOwner = userLogin.toLowerCase() === upstreamOwner.toLowerCase();

  let targetOwner = upstreamOwner;
  const targetRepo = upstreamRepo;

  if (!isOwner) {
    onProgress?.({ step: 'fork', message: `正在检查或创建 ${userLogin}/${upstreamRepo} 个人 Fork...` });
    targetOwner = userLogin;
    let forkExists = false;
    try {
      await ghApi(`/repos/${userLogin}/${upstreamRepo}`, token);
      forkExists = true;
    } catch {
      forkExists = false;
    }

    if (!forkExists) {
      await ghApi(`/repos/${upstreamOwner}/${upstreamRepo}/forks`, token, {
        method: 'POST',
        body: JSON.stringify({ default_branch_only: true }),
      });
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        try {
          await ghApi(`/repos/${userLogin}/${upstreamRepo}/git/ref/heads/main`, token);
          forkExists = true;
          break;
        } catch {
          // keep waiting
        }
      }
      if (!forkExists) {
        throw new Error('Fork 创建较慢，请稍候 5 秒后重试');
      }
    }

    onProgress?.({ step: 'sync', message: '正在同步个人 Fork 与主仓库最新进度...' });
    try {
      await ghApi(`/repos/${userLogin}/${upstreamRepo}/merge-upstream`, token, {
        method: 'POST',
        body: JSON.stringify({ branch: 'main' }),
      });
    } catch {
      // Already up to date or fast-forward; continue cleanly
    }
  }

  onProgress?.({ step: 'branch', message: '正在拉取主分支基线并准备独立分支...' });
  const upstreamRef = await ghApi<{ object: { sha: string } }>(
    `/repos/${upstreamOwner}/${upstreamRepo}/git/ref/heads/main`,
    token,
  );
  const baseCommitSha = upstreamRef.object.sha;

  let commitParentSha = baseCommitSha;
  if (!isOwner) {
    try {
      const forkRef = await ghApi<{ object: { sha: string } }>(
        `/repos/${targetOwner}/${targetRepo}/git/ref/heads/main`,
        token,
      );
      commitParentSha = forkRef.object.sha;
    } catch {
      commitParentSha = baseCommitSha;
    }
  }

  const parentCommit = await ghApi<{ tree: { sha: string } }>(
    `/repos/${targetOwner}/${targetRepo}/git/commits/${commitParentSha}`,
    token,
  );

  return {
    upstreamOwner,
    upstreamRepo,
    targetOwner,
    targetRepo,
    isOwner,
    commitParentSha,
    parentTreeSha: parentCommit.tree.sha,
  };
}

async function pollGatekeeperPr(params: {
  upstreamOwner: string;
  upstreamRepo: string;
  prNumber: number;
  token: string;
}): Promise<{ state: SubmissionResult['state']; gatekeeperComment: string }> {
  const { upstreamOwner, upstreamRepo, prNumber, token } = params;
  let finalState: SubmissionResult['state'] = 'open_pending';
  let gatekeeperComment = '';

  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    try {
      const prState = await ghApi<{ merged: boolean; state: string; labels: Array<{ name: string }> }>(
        `/repos/${upstreamOwner}/${upstreamRepo}/pulls/${prNumber}`,
        token,
      );
      const comments = await ghApi<Array<{ body: string }>>(
        `/repos/${upstreamOwner}/${upstreamRepo}/issues/${prNumber}/comments`,
        token,
      );
      const latestBody = comments[comments.length - 1]?.body ?? '';
      if (latestBody) gatekeeperComment = latestBody;

      if (
        prState.merged ||
        (prState.state === 'closed' &&
          (latestBody.includes('已通过兼容通道自动合入主库') ||
            latestBody.includes('已自动合入主库') ||
            latestBody.includes('已通过兼容通道撤回译文') ||
            latestBody.includes('已撤回译文并清除归属记录')))
      ) {
        finalState = 'merged';
        break;
      }
      if (prState.labels.some((l) => l.name === 'needs-admin-review')) {
        finalState = 'needs_admin_review';
        break;
      }
      if (latestBody.includes('投稿未通过自动门禁校验')) {
        finalState = 'rejected';
        break;
      }
    } catch {
      // Continue polling
    }
  }

  return { state: finalState, gatekeeperComment };
}

/**
 * Full zero-CLI GitHub submission pipeline preserving the translator's GitHub Contribution credit:
 * 1. Ensures contributor fork exists (or uses upstream directly if contributor is the repo owner).
 * 2. Syncs fork main with upstream main.
 * 3. Creates blobs + tree + commit authored by the translator on a new branch.
 * 4. Opens Pull Request against Yiyiko/SCTranslationData-zh:main.
 * 5. Polls Gatekeeper auto-merge result so translator sees live confirmation.
 */
export async function submitTranslationsToGitHub(params: {
  files: StagedSubmissionFile[];
  session: AuthSession;
  settings: AppSettings;
  titleSummary: string;
  proxyTranslatorName?: string;
  onProgress?: (ev: SubmitProgressEvent) => void;
}): Promise<SubmissionResult> {
  const { files, session, settings, titleSummary, proxyTranslatorName, onProgress } = params;
  const proxyName = (proxyTranslatorName ?? '').trim();
  const upstreamOwner = settings.dataRepoOwner;
  const upstreamRepo = settings.dataRepoName;
  const userLogin = session.user.login;
  const token = session.token;
  const isOwner = userLogin.toLowerCase() === upstreamOwner.toLowerCase();

  let targetOwner = upstreamOwner;
  const targetRepo = upstreamRepo;

  if (!isOwner) {
    onProgress?.({ step: 'fork', message: `正在检查或创建 ${userLogin}/${upstreamRepo} 个人 Fork...` });
    targetOwner = userLogin;
    let forkExists = false;
    try {
      await ghApi(`/repos/${userLogin}/${upstreamRepo}`, token);
      forkExists = true;
    } catch {
      forkExists = false;
    }

    if (!forkExists) {
      await ghApi(`/repos/${upstreamOwner}/${upstreamRepo}/forks`, token, {
        method: 'POST',
        body: JSON.stringify({ default_branch_only: true }),
      });
      // Wait for GitHub to finish provisioning fork
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        try {
          await ghApi(`/repos/${userLogin}/${upstreamRepo}/git/ref/heads/main`, token);
          forkExists = true;
          break;
        } catch {
          // keep waiting
        }
      }
      if (!forkExists) {
        throw new Error('Fork 创建较慢，请稍候 5 秒后重试提交');
      }
    }

    onProgress?.({ step: 'sync', message: '正在同步个人 Fork 与主仓库最新进度...' });
    try {
      await ghApi(`/repos/${userLogin}/${upstreamRepo}/merge-upstream`, token, {
        method: 'POST',
        body: JSON.stringify({ branch: 'main' }),
      });
    } catch {
      // Already up to date or fast-forward; continue cleanly using upstream main SHA
    }
  }

  // Get base commit & tree SHA from upstream main
  onProgress?.({ step: 'branch', message: '正在拉取主分支基线并创建独立投稿分支...' });
  const upstreamRef = await ghApi<{ object: { sha: string } }>(
    `/repos/${upstreamOwner}/${upstreamRepo}/git/ref/heads/main`,
    token,
  );
  const baseCommitSha = upstreamRef.object.sha;

  // Ensure fork has baseCommitSha; fallback to fork's own main if merge-upstream was skipped
  let commitParentSha = baseCommitSha;
  if (!isOwner) {
    try {
      const forkRef = await ghApi<{ object: { sha: string } }>(
        `/repos/${targetOwner}/${targetRepo}/git/ref/heads/main`,
        token,
      );
      commitParentSha = forkRef.object.sha;
    } catch {
      commitParentSha = baseCommitSha;
    }
  }

  const parentCommit = await ghApi<{ tree: { sha: string } }>(
    `/repos/${targetOwner}/${targetRepo}/git/commits/${commitParentSha}`,
    token,
  );

  // Create blobs for every staged CSV
  onProgress?.({ step: 'commit', message: `正在上传并打包 ${files.length} 份规范化译文...` });
  const treeItems: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];

  for (const f of files) {
    const blob = await ghApi<{ sha: string }>(`/repos/${targetOwner}/${targetRepo}/git/blobs`, token, {
      method: 'POST',
      body: JSON.stringify({
        content: toBase64Utf8(f.normalizedContent),
        encoding: 'base64',
      }),
    });
    treeItems.push({
      path: f.acceptedRepoPath,
      mode: '100644',
      type: 'blob',
      sha: blob.sha,
    });
  }

  const newTree = await ghApi<{ sha: string }>(`/repos/${targetOwner}/${targetRepo}/git/trees`, token, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: parentCommit.tree.sha,
      tree: treeItems,
    }),
  });

  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const branchName = `submit/${userLogin}/${stamp}`;
  const commitMsg = proxyName
    ? `feat(story): submit ${files.length} translations (${titleSummary}) for ${proxyName} (uploaded by @${userLogin})`
    : `feat(story): submit ${files.length} translations (${titleSummary}) by ${session.translatorDisplayName}`;

  const newCommit = await ghApi<{ sha: string }>(
    `/repos/${targetOwner}/${targetRepo}/git/commits`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        message: commitMsg,
        tree: newTree.sha,
        parents: [commitParentSha],
      }),
    },
  );

  await ghApi(`/repos/${targetOwner}/${targetRepo}/git/refs`, token, {
    method: 'POST',
    body: JSON.stringify({
      ref: `refs/heads/${branchName}`,
      sha: newCommit.sha,
    }),
  });

  // Open Pull Request against upstream main
  onProgress?.({ step: 'pr', message: '正在向主仓库发起 Pull Request 并触发云端门禁校验...' });
  const tableRows = files
    .map(
      (f) =>
        `| \`${f.infoPath ?? '-'}\` | \`${f.acceptedRepoPath}\` | ${f.translator} | ${f.warningCount} 条建议 |`,
    )
    .join('\n');

  const prBody = [
    proxyName
      ? `由 **SC Translation Studio** 自动生成的标准译文投稿（**代其他译者 \`${proxyName}\` 上传** · 提交账号：@${userLogin} · CSV 译者行已署名为 \`${proxyName}\`）。`
      : `由 **SC Translation Studio** 自动生成的标准译文投稿（译者：\`${session.translatorDisplayName}\` / @${userLogin}）。`,
    '',
    '| 逻辑路径 (`info`) | 规范归档路径 | 译者署名 | 格式检查 |',
    '|---|---|---|---|',
    tableRows,
  ].join('\n');

  const prTitle = proxyName
    ? `${titleSummary}（${files.length} 话 · 代 ${proxyName} 上传）`
    : `${titleSummary}（${files.length} 话 · ${session.translatorDisplayName}）`;

  const pr = await ghApi<{ number: number; html_url: string }>(
    `/repos/${upstreamOwner}/${upstreamRepo}/pulls`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        title: prTitle,
        head: isOwner ? branchName : `${targetOwner}:${branchName}`,
        base: 'main',
        body: prBody,
      }),
    },
  );

  // Poll up to ~60 seconds for Gatekeeper auto-merge / review feedback
  onProgress?.({
    step: 'polling',
    message: `PR #${pr.number} 已创建，等待云端 Gatekeeper 自动校验与合入...`,
  });

  let finalState: SubmissionResult['state'] = 'open_pending';
  let gatekeeperComment = '';

  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    try {
      const prState = await ghApi<{ merged: boolean; state: string; labels: Array<{ name: string }> }>(
        `/repos/${upstreamOwner}/${upstreamRepo}/pulls/${pr.number}`,
        token,
      );
      const comments = await ghApi<Array<{ body: string }>>(
        `/repos/${upstreamOwner}/${upstreamRepo}/issues/${pr.number}/comments`,
        token,
      );
      const latestBody = comments[comments.length - 1]?.body ?? '';
      if (latestBody) gatekeeperComment = latestBody;

      if (
        prState.merged ||
        (prState.state === 'closed' &&
          (latestBody.includes('已通过兼容通道自动合入主库') || latestBody.includes('已自动合入主库')))
      ) {
        finalState = 'merged';
        break;
      }
      if (prState.labels.some((l) => l.name === 'needs-admin-review')) {
        finalState = 'needs_admin_review';
        break;
      }
      if (latestBody.includes('投稿未通过自动门禁校验')) {
        finalState = 'rejected';
        break;
      }
    } catch {
      // Continue polling
    }
  }

  onProgress?.({ step: 'done', message: `提交流程结束（PR #${pr.number}）` });

  return {
    prNumber: pr.number,
    prUrl: pr.html_url,
    branchName,
    state: finalState,
    gatekeeperComment,
  };
}

/**
 * Self-retraction pipeline: deletes a translator's own uploaded CSV (or any CSV if admin)
 * via a normal PR validated by the cloud Gatekeeper, then clears ownership & refreshes Pages.
 */
export async function retractTranslationFromGitHub(params: {
  story: CatalogStoryEntry;
  session: AuthSession;
  settings: AppSettings;
  isAdmin: boolean;
  onProgress?: (ev: SubmitProgressEvent) => void;
}): Promise<SubmissionResult> {
  const { story, session, settings, isAdmin, onProgress } = params;
  if (!canRetractStory(story, session.user.id, isAdmin) || !story.dataRelPath) {
    throw new Error('无权撤回该译文：仅允许译者本人撤回自己上传的译文，或由仓库管理员处理');
  }

  const token = session.token;
  const userLogin = session.user.login;
  const ctx = await prepareTargetRepoContext({ session, settings, onProgress });

  onProgress?.({ step: 'commit', message: `正在提交删除记录（${story.dataRelPath}）...` });
  const newTree = await ghApi<{ sha: string }>(
    `/repos/${ctx.targetOwner}/${ctx.targetRepo}/git/trees`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        base_tree: ctx.parentTreeSha,
        tree: [buildDeleteTreeItem(story.dataRelPath)],
      }),
    },
  );

  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  const branchName = `retract/${userLogin}/${stamp}`;
  const commitMsg = `revert(story): retract ${story.infoPath} by @${userLogin}`;

  const newCommit = await ghApi<{ sha: string }>(
    `/repos/${ctx.targetOwner}/${ctx.targetRepo}/git/commits`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        message: commitMsg,
        tree: newTree.sha,
        parents: [ctx.commitParentSha],
      }),
    },
  );

  await ghApi(`/repos/${ctx.targetOwner}/${ctx.targetRepo}/git/refs`, token, {
    method: 'POST',
    body: JSON.stringify({
      ref: `refs/heads/${branchName}`,
      sha: newCommit.sha,
    }),
  });

  onProgress?.({ step: 'pr', message: '正在发起撤回 PR 并等待云端 Gatekeeper 身份核验...' });
  const prTitle = `撤回译文：${story.cardOrEventName} #${story.part}（${session.translatorDisplayName}）`;
  const prBody = [
    `由 **SC Translation Studio** 发起的译文撤回请求（操作人：@${userLogin}）。`,
    '',
    '| 逻辑路径 (`info`) | 撤回文件 | 原译者署名 |',
    '|---|---|---|',
    `| \`${story.infoPath}\` | \`${story.dataRelPath}\` | ${story.translator || '-'} |`,
  ].join('\n');

  const pr = await ghApi<{ number: number; html_url: string }>(
    `/repos/${ctx.upstreamOwner}/${ctx.upstreamRepo}/pulls`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({
        title: prTitle,
        head: ctx.isOwner ? branchName : `${ctx.targetOwner}:${branchName}`,
        base: 'main',
        body: prBody,
      }),
    },
  );

  onProgress?.({
    step: 'polling',
    message: `撤回 PR #${pr.number} 已创建，等待云端 Gatekeeper 校验并清除归属...`,
  });

  const polled = await pollGatekeeperPr({
    upstreamOwner: ctx.upstreamOwner,
    upstreamRepo: ctx.upstreamRepo,
    prNumber: pr.number,
    token,
  });

  // Best-effort cleanup of temporary branch on upstream if repo owner
  if (ctx.isOwner && polled.state === 'merged') {
    try {
      await ghApi(
        `/repos/${ctx.upstreamOwner}/${ctx.upstreamRepo}/git/refs/heads/${encodeURIComponent(branchName)}`,
        token,
        { method: 'DELETE' },
      );
    } catch {
      // Ignore cleanup failure
    }
  }

  onProgress?.({ step: 'done', message: `撤回流程结束（PR #${pr.number}）` });

  return {
    prNumber: pr.number,
    prUrl: pr.html_url,
    branchName,
    state: polled.state,
    gatekeeperComment: polled.gatekeeperComment,
  };
}
