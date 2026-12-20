import { eq, isNull, and } from "drizzle-orm";
import { db } from "../db";
import { projects, taskComments, tasks } from "../db/schema";
import { eventBus } from "./events";
import { pushBranchToGitHub } from "./git";

const STATUS_TO_LABEL: Record<string, string> = {
  draft: "ai:ingest",
  validating_spec: "ai:validation",
  queued: "ai:builder",
  building: "ai:builder",
  validating_code: "ai:validation",
  qa_review: "ai:qa",
  security_review: "ai:security",
  changes_requested: "ai:builder",
  human_review: "ai:human-review",
  integrating: "ai:integration",
  done: "ai:done",
  blocked: "ai:blocked",
};

const LABEL_COLORS: Record<string, string> = {
  "ai:ingest": "6F42C1",
  "ai:validation": "FBCA04",
  "ai:builder": "0366D6",
  "ai:frontend": "0366D6",
  "ai:backend": "0E8A16",
  "ai:ios": "E36209",
  "ai:android": "3DDC84",
  "ai:fullstack": "1D76DB",
  "ai:qa": "1D76DB",
  "ai:security": "D93F0B",
  "ai:human-review": "A371F7",
  "ai:integration": "0052CC",
  "ai:done": "2EA44F",
  "ai:blocked": "B60205",
};

async function ghFetch<T>(
  path: string,
  token: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "ai-factory",
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    return { ok: false, status: res.status, data: null };
  }
  const data = (await res.json()) as T;
  return { ok: true, status: res.status, data };
}

function getToken(project: typeof projects.$inferSelect): string | null {
  return project.githubToken || process.env.GITHUB_TOKEN || null;
}

export function buildTaskLabels(status: string, specialty?: string | null): string[] {
  const labels = new Set<string>();
  const stageLabel = STATUS_TO_LABEL[status] ?? "ai:builder";
  labels.add(stageLabel);
  if (specialty) {
    labels.add(`ai:${specialty.toLowerCase()}`);
  }
  return Array.from(labels);
}

export function formatAgentGitHubComment(opts: {
  agentName: string;
  stageRole?: string | null;
  specialty?: string | null;
  status?: string | null;
  verdict?: string | null;
  model?: string | null;
  body: string;
}): string {
  const tags: string[] = [];
  if (opts.stageRole) {
    tags.push(`\`ai:${opts.stageRole}\``);
  }
  if (opts.specialty && opts.stageRole === "builder") {
    tags.push(`\`ai:${opts.specialty}\``);
  }

  const headerMeta: string[] = [];
  if (opts.status) headerMeta.push(`**Status:** \`${opts.status}\``);
  if (opts.verdict) headerMeta.push(`**Verdict:** \`${opts.verdict.toUpperCase()}\``);
  if (opts.model) headerMeta.push(`**Model:** \`${opts.model}\``);

  const lines = [
    `> **Agent:** ${opts.agentName}${tags.length > 0 ? ` (${tags.join(" · ")})` : ""}`,
  ];
  if (headerMeta.length > 0) {
    lines.push(`> ${headerMeta.join(" | ")}`);
  }

  return `${lines.join("  \n")}\n\n${opts.body}`;
}

async function ensureLabelExists(repo: string, token: string, label: string) {
  const color = LABEL_COLORS[label] ?? "5319E7";
  await ghFetch(`/repos/${repo}/labels`, token, {
    method: "POST",
    body: JSON.stringify({ name: label, color }),
  });
}

/**
 * Update a GitHub issue's ai:{agent} labels & state when githubSyncEnabled is on.
 */
export async function syncTaskStatusToGitHub(
  projectId: string,
  taskId: string,
): Promise<void> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project || !project.githubSyncEnabled || !project.githubRepo) return;

  const token = getToken(project);
  if (!token) return;

  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
  if (!task || !task.githubIssueNumber) return;

  const labels = buildTaskLabels(task.status, task.specialty);
  for (const label of labels) {
    await ensureLabelExists(project.githubRepo, token, label);
  }

  await ghFetch(
    `/repos/${project.githubRepo}/issues/${task.githubIssueNumber}`,
    token,
    {
      method: "PATCH",
      body: JSON.stringify({
        state: task.status === "done" ? "closed" : "open",
        labels,
      }),
    },
  );

  // Keep PR labels in sync with the active ai:{agent} tag
  if (task.githubPrNumber) {
    await ghFetch(
      `/repos/${project.githubRepo}/issues/${task.githubPrNumber}`,
      token,
      {
        method: "PATCH",
        body: JSON.stringify({ labels }),
      },
    );
  }
}

/**
 * Push the task's branch and create (or update) a GitHub Pull Request linked to the issue.
 */
export async function ensureGitHubPullRequest(
  projectId: string,
  taskId: string,
  worktreePath: string,
  branchName: string,
): Promise<{ prNumber: number; prUrl: string } | null> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project || !project.githubSyncEnabled || !project.githubRepo) return null;

  const token = getToken(project);
  if (!token) return null;

  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
  if (!task) return null;

  const pushRes = await pushBranchToGitHub(worktreePath, branchName, project.githubRepo, token);
  if (!pushRes.pushed) {
    console.warn(`[github] branch push failed for ${branchName}: ${pushRes.detail}`);
    return null;
  }

  if (task.githubPrNumber && task.githubPrUrl) {
    return { prNumber: task.githubPrNumber, prUrl: task.githubPrUrl };
  }

  // Check if an open PR already exists for this branch
  const owner = project.githubRepo.split("/")[0];
  const existing = await ghFetch<Array<{ number: number; html_url: string }>>(
    `/repos/${project.githubRepo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branchName}`)}`,
    token,
  );
  if (existing.ok && existing.data && existing.data.length > 0) {
    const pr = existing.data[0];
    await db
      .update(tasks)
      .set({
        githubPrNumber: pr.number,
        githubPrUrl: pr.html_url,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(tasks.id, taskId));
    return { prNumber: pr.number, prUrl: pr.html_url };
  }

  const closesLine = task.githubIssueNumber ? `\n\nCloses #${task.githubIssueNumber}` : "";
  const prBody = [
    `> **Agent:** \`ai:builder\` · \`ai:${task.specialty}\``,
    "",
    task.description || "Implemented by AI Factory.",
    task.acceptanceCriteria ? `\n### Acceptance Criteria\n${task.acceptanceCriteria}` : "",
    closesLine,
  ].join("\n");

  const created = await ghFetch<{ number: number; html_url: string }>(
    `/repos/${project.githubRepo}/pulls`,
    token,
    {
      method: "POST",
      body: JSON.stringify({
        title: `[ai:${task.specialty}] ${task.title}`,
        head: branchName,
        base: project.defaultBranch,
        body: prBody,
      }),
    },
  );

  if (!created.ok || !created.data) return null;

  const labels = buildTaskLabels(task.status, task.specialty);
  for (const label of labels) {
    await ensureLabelExists(project.githubRepo, token, label);
  }
  await ghFetch(`/repos/${project.githubRepo}/issues/${created.data.number}`, token, {
    method: "PATCH",
    body: JSON.stringify({ labels }),
  });

  await db
    .update(tasks)
    .set({
      githubPrNumber: created.data.number,
      githubPrUrl: created.data.html_url,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(tasks.id, taskId));

  eventBus.emit({
    type: "task:updated",
    projectId,
    taskId,
    payload: {
      githubPrNumber: created.data.number,
      githubPrUrl: created.data.html_url,
    },
  });

  return { prNumber: created.data.number, prUrl: created.data.html_url };
}

/**
 * Merge the linked GitHub Pull Request after Human Review + Integration Agent approval.
 */
export async function mergeGitHubPullRequest(
  projectId: string,
  taskId: string,
): Promise<{ merged: boolean; detail: string } | null> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project || !project.githubSyncEnabled || !project.githubRepo) return null;

  const token = getToken(project);
  if (!token) return null;

  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
  if (!task || !task.githubPrNumber) return null;

  const res = await ghFetch<{ merged?: boolean; message?: string }>(
    `/repos/${project.githubRepo}/pulls/${task.githubPrNumber}/merge`,
    token,
    {
      method: "PUT",
      body: JSON.stringify({
        merge_method: "squash",
        commit_title: `${task.title} (#${task.githubPrNumber})`,
      }),
    },
  );

  if (res.ok && res.data?.merged) {
    return { merged: true, detail: `Merged GitHub PR #${task.githubPrNumber}` };
  }
  return {
    merged: false,
    detail: `GitHub PR #${task.githubPrNumber} merge failed (HTTP ${res.status}): ${res.data?.message ?? "check conflicts/branch protection"}`,
  };
}

/**
 * Post an agent/human/system comment back to the linked GitHub issue with the
 * agent name, ai:{agent} tag, status, and verdict at the top of the comment.
 */
export async function postCommentToGitHub(opts: {
  projectId: string;
  taskId: string;
  commentId: string;
  agentName: string;
  stageRole?: string | null;
  status?: string | null;
  verdict?: string | null;
  model?: string | null;
  body: string;
}): Promise<number | null> {
  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, opts.projectId))
    .limit(1);
  if (!project || !project.githubSyncEnabled || !project.githubRepo) return null;

  const token = getToken(project);
  if (!token) return null;

  const [task] = await db.select().from(tasks).where(eq(tasks.id, opts.taskId)).limit(1);
  if (!task || (!task.githubIssueNumber && !task.githubPrNumber)) return null;

  const formatted = formatAgentGitHubComment({
    agentName: opts.agentName,
    stageRole: opts.stageRole,
    specialty: task.specialty,
    status: opts.status ?? task.status,
    verdict: opts.verdict,
    model: opts.model,
    body: opts.body,
  });

  let savedId: number | null = null;
  if (task.githubIssueNumber) {
    const res = await ghFetch<{ id: number }>(
      `/repos/${project.githubRepo}/issues/${task.githubIssueNumber}/comments`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ body: formatted }),
      },
    );
    if (res.ok && res.data?.id) savedId = res.data.id;
  }

  // Also mirror review/agent feedback onto the Pull Request thread
  if (task.githubPrNumber && task.githubPrNumber !== task.githubIssueNumber) {
    const prRes = await ghFetch<{ id: number }>(
      `/repos/${project.githubRepo}/issues/${task.githubPrNumber}/comments`,
      token,
      {
        method: "POST",
        body: JSON.stringify({ body: formatted }),
      },
    );
    if (!savedId && prRes.ok && prRes.data?.id) savedId = prRes.data.id;
  }

  if (savedId) {
    await db
      .update(taskComments)
      .set({ githubCommentId: savedId })
      .where(eq(taskComments.id, opts.commentId));
    return savedId;
  }
  return null;
}

export async function syncProjectWithGitHub(projectId: string): Promise<{
  pushed: number;
  pulled: number;
  commentsSynced: number;
  message: string;
}> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) throw new Error("Project not found");

  const token = getToken(project);
  if (!project.githubRepo || !token) {
    return {
      pushed: 0,
      pulled: 0,
      commentsSynced: 0,
      message: "GitHub repo or token not configured. Project remains local-only.",
    };
  }

  // 1. Ensure factory ai:{agent} labels exist on GitHub
  for (const [name, color] of Object.entries(LABEL_COLORS)) {
    await ghFetch(`/repos/${project.githubRepo}/labels`, token, {
      method: "POST",
      body: JSON.stringify({ name, color }),
    });
  }

  // 2. Push local tasks -> GitHub issues + sync labels & unsynced comments
  const localTasks = await db.select().from(tasks).where(eq(tasks.projectId, projectId));
  let pushed = 0;
  let commentsSynced = 0;

  for (const task of localTasks) {
    const labels = buildTaskLabels(task.status, task.specialty);
    let issueNumber = task.githubIssueNumber;

    if (!issueNumber) {
      const created = await ghFetch<{ number: number }>(
        `/repos/${project.githubRepo}/issues`,
        token,
        {
          method: "POST",
          body: JSON.stringify({
            title: task.title,
            body: `${task.description}\n\n### Acceptance Criteria\n${task.acceptanceCriteria || "_None specified_"}`,
            labels,
          }),
        },
      );
      if (created.ok && created.data?.number) {
        issueNumber = created.data.number;
        await db
          .update(tasks)
          .set({ githubIssueNumber: issueNumber, updatedAt: new Date().toISOString() })
          .where(eq(tasks.id, task.id));
        pushed++;
      }
    } else {
      await ghFetch(
        `/repos/${project.githubRepo}/issues/${issueNumber}`,
        token,
        {
          method: "PATCH",
          body: JSON.stringify({
            state: task.status === "done" ? "closed" : "open",
            labels,
          }),
        },
      );
    }

    // Push any local comments that haven't been posted to GitHub yet
    if (issueNumber) {
      const unsynced = await db
        .select()
        .from(taskComments)
        .where(and(eq(taskComments.taskId, task.id), isNull(taskComments.githubCommentId)));

      for (const comment of unsynced) {
        const formatted = formatAgentGitHubComment({
          agentName: comment.authorName,
          stageRole: comment.stageRole,
          specialty: task.specialty,
          status: task.status,
          body: comment.body,
        });
        const posted = await ghFetch<{ id: number }>(
          `/repos/${project.githubRepo}/issues/${issueNumber}/comments`,
          token,
          {
            method: "POST",
            body: JSON.stringify({ body: formatted }),
          },
        );
        if (posted.ok && posted.data?.id) {
          await db
            .update(taskComments)
            .set({ githubCommentId: posted.data.id })
            .where(eq(taskComments.id, comment.id));
          commentsSynced++;
        }
      }
    }
  }

  // 3. Pull open GitHub issues that aren't tracked locally yet
  const remoteIssues = await ghFetch<
    Array<{
      number: number;
      title: string;
      body: string | null;
      pull_request?: unknown;
      labels: Array<{ name: string }>;
    }>
  >(`/repos/${project.githubRepo}/issues?state=open&per_page=50`, token);

  let pulled = 0;
  const knownNumbers = new Set(localTasks.map((t) => t.githubIssueNumber).filter(Boolean));
  const specialtySet = new Set(["frontend", "backend", "ios", "android", "fullstack"]);
  if (remoteIssues.ok && remoteIssues.data) {
    for (const issue of remoteIssues.data) {
      if (issue.pull_request || knownNumbers.has(issue.number)) continue;
      const aiSpecLabel = issue.labels.find(
        (l) =>
          (l.name.startsWith("ai:") && specialtySet.has(l.name.slice(3))) ||
          l.name.startsWith("specialty:"),
      );
      const specialty = aiSpecLabel
        ? aiSpecLabel.name.replace(/^(ai:|specialty:)/, "")
        : "fullstack";
      const now = new Date().toISOString();
      await db.insert(tasks).values({
        id: crypto.randomUUID(),
        projectId,
        title: issue.title,
        description: issue.body ?? "",
        acceptanceCriteria: "",
        specialty,
        priority: "medium",
        status: "queued",
        githubIssueNumber: issue.number,
        createdAt: now,
        updatedAt: now,
      });
      pulled++;
    }
  }

  eventBus.emit({
    type: "sync:github",
    projectId,
    payload: { pushed, pulled, commentsSynced },
  });

  return {
    pushed,
    pulled,
    commentsSynced,
    message: `Synced with ${project.githubRepo}: pushed ${pushed}, pulled ${pulled}, comments ${commentsSynced}`,
  };
}
