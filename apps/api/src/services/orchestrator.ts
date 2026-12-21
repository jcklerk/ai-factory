import { and, desc, eq } from "drizzle-orm";
import type {
  AgentRole,
  FlowStage,
  ProjectFlowConfig,
  ProposedTask,
  ProviderKind,
  TaskStatus,
  Verdict,
} from "@ai-factory/shared";
import { ProposedTaskSchema } from "@ai-factory/shared";
import { db } from "../db";
import {
  agentTemplates,
  ingestSessions,
  projects,
  providers,
  taskComments,
  taskRuns,
  tasks,
} from "../db/schema";
import { eventBus } from "./events";
import {
  checkAndMergeBranch,
  commitWorktreeChanges,
  ensureWorktree,
  getWorktreeDiff,
  projectAgentStatusRoot,
} from "./git";
import {
  ensureGitHubPullRequest,
  mergeGitHubPullRequest,
  postCommentToGitHub,
  syncTaskStatusToGitHub,
} from "./github";
import { executeAgent, recoverHermes, removeHermes, type ProviderRuntimeConfig } from "./hermes-runner";
import { hindsight } from "./hindsight";

export interface IngestChatMessage {
  id: string;
  role: "human" | "agent";
  content: string;
  timestamp: string;
  proposedTasks?: ProposedTask[];
}

function parseVerdict(output: string): Verdict {
  const match = output.match(/Verdict:\s*(APPROVE|REQUEST_CHANGES|REQUEST CHANGES|ESCALATE_HUMAN)/i);
  if (!match) return "escalate_human";
  const token = match[1].toUpperCase().replace(/\s+/g, "_");
  if (token === "APPROVE") return "approve";
  if (token === "REQUEST_CHANGES") return "request_changes";
  return "escalate_human";
}

function extractProposedTasks(output: string): ProposedTask[] {
  const block = output.match(/```tasks\s*([\s\S]*?)```/i) ?? output.match(/```json\s*([\s\S]*?)```/i);
  if (!block) return [];
  try {
    const parsed = JSON.parse(block[1].trim());
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => ProposedTaskSchema.safeParse(item))
      .filter((r) => r.success)
      .map((r) => r.data);
  } catch {
    return [];
  }
}

async function resolveProvider(providerId?: string | null): Promise<ProviderRuntimeConfig> {
  let row = providerId
    ? (await db.select().from(providers).where(eq(providers.id, providerId)).limit(1))[0]
    : undefined;

  if (!row) {
    row = (await db.select().from(providers).where(eq(providers.isDefault, true)).limit(1))[0];
  }
  if (!row) {
    row = (await db.select().from(providers).limit(1))[0];
  }
  if (!row) {
    throw new Error("No AI provider configured. Please add a provider in Settings.");
  }

  return {
    id: row.id,
    name: row.name,
    kind: row.kind as ProviderKind,
    baseUrl: row.baseUrl,
    apiKey: row.apiKey,
    defaultModel: row.defaultModel,
    extraConfig: JSON.parse(row.extraConfigJson || "{}"),
  };
}

async function resolveStageTemplate(
  role: AgentRole,
  specialty: string | null,
  stage?: FlowStage,
) {
  if (role === "builder" && specialty) {
    const specMatch = await db
      .select()
      .from(agentTemplates)
      .where(and(eq(agentTemplates.role, "builder"), eq(agentTemplates.specialty, specialty)))
      .limit(1);
    if (specMatch[0]) return specMatch[0];
  }
  if (stage?.templateId) {
    const byId = await db
      .select()
      .from(agentTemplates)
      .where(eq(agentTemplates.id, stage.templateId))
      .limit(1);
    if (byId[0]) return byId[0];
  }
  const fallback = await db
    .select()
    .from(agentTemplates)
    .where(eq(agentTemplates.role, role))
    .limit(1);
  if (!fallback[0]) {
    throw new Error(`No agent template found for role "${role}"`);
  }
  return fallback[0];
}

async function addComment(
  projectId: string,
  taskId: string,
  authorType: "human" | "agent" | "system",
  authorName: string,
  body: string,
  meta?: { stageRole?: string; status?: string; verdict?: string | null; model?: string | null },
) {
  const commentId = crypto.randomUUID();
  await db.insert(taskComments).values({
    id: commentId,
    taskId,
    authorType,
    authorName,
    stageRole: meta?.stageRole ?? null,
    body,
    createdAt: new Date().toISOString(),
  });

  // Mirror feedback comment to GitHub Issue when GitHub Sync is enabled
  void postCommentToGitHub({
    projectId,
    taskId,
    commentId,
    agentName: authorName,
    stageRole: meta?.stageRole ?? null,
    status: meta?.status ?? null,
    verdict: meta?.verdict ?? null,
    model: meta?.model ?? null,
    body,
  }).catch(() => {});
}

async function setTaskStatus(
  taskId: string,
  projectId: string,
  status: TaskStatus,
  extra?: Partial<typeof tasks.$inferInsert>,
) {
  const now = new Date().toISOString();
  await db
    .update(tasks)
    .set({ status, updatedAt: now, ...extra })
    .where(eq(tasks.id, taskId));
  eventBus.emit({
    type: "task:updated",
    projectId,
    taskId,
    payload: { status, ...extra },
  });
  // Update GitHub Issue ai:{agent} label when GitHub Sync is enabled
  void syncTaskStatusToGitHub(projectId, taskId).catch(() => {});
}

// ---------------------------------------------------------------------------
// 1. Interactive Ingest Agent (Human <-> Ingest back-and-forth)
// ---------------------------------------------------------------------------
export async function sendIngestMessage(sessionId: string, humanContent: string) {
  const [session] = await db
    .select()
    .from(ingestSessions)
    .where(eq(ingestSessions.id, sessionId))
    .limit(1);
  if (!session) throw new Error("Ingest session not found");

  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, session.projectId))
    .limit(1);
  if (!project) throw new Error("Project not found");

  const flow: ProjectFlowConfig = JSON.parse(project.flowConfigJson);
  const ingestStage = flow.stages.find((s) => s.role === "ingest");
  const template = await resolveStageTemplate("ingest", null, ingestStage);
  const provider = await resolveProvider(ingestStage?.providerId ?? template.providerId);

  const history: IngestChatMessage[] = JSON.parse(session.messagesJson || "[]");
  const humanMsg: IngestChatMessage = {
    id: crypto.randomUUID(),
    role: "human",
    content: humanContent,
    timestamp: new Date().toISOString(),
  };
  history.push(humanMsg);

  const memories = await hindsight.recall(project.hindsightBankId, humanContent);
  const memoryBlock =
    memories.length > 0
      ? `\n\n## Project Memory (Hindsight)\n${memories.map((m) => `- ${m.text}`).join("\n")}`
      : "";

  const transcript = history
    .map((m) => `${m.role === "human" ? "HUMAN" : "INGEST AGENT"}:\n${m.content}`)
    .join("\n\n");

  const prompt = `Project: ${project.name} (${project.description || "No description"})
Available Builder Specialties: ${flow.builderSpecialties.join(", ")}${memoryBlock}

Conversation so far:
${transcript}

Assign specialty based on the actual deliverables, files and acceptance criteria, not words such as login, client, or CORS. Server APIs, authentication handlers, databases, migrations, Cloudflare Workers and D1 are backend. Frontend requires an actual web UI or browser-side implementation. Use fullstack only when both are required; split separable work by specialty. For ambiguous scope ask a question instead of inventing a UI. For example, Hono + Better Auth + Drizzle + D1 endpoints and middleware without UI are backend.

Respond directly to the human. Ask focused clarifying questions if needed, or propose concrete tasks in a \`\`\`tasks JSON block.`;

  const res = await executeAgent({
    prompt,
    systemPrompt: ingestStage?.systemPromptOverride || template.systemPrompt,
    provider,
    model: ingestStage?.model ?? template.model ?? provider.defaultModel,
    reasoning: ingestStage?.reasoning ?? template.reasoning,
    useHermesContainer: false,
  });

  const proposedTasks = extractProposedTasks(res.output);
  const agentMsg: IngestChatMessage = {
    id: crypto.randomUUID(),
    role: "agent",
    content: res.output,
    timestamp: new Date().toISOString(),
    proposedTasks: proposedTasks.length > 0 ? proposedTasks : undefined,
  };
  history.push(agentMsg);

  const now = new Date().toISOString();
  await db
    .update(ingestSessions)
    .set({ messagesJson: JSON.stringify(history), updatedAt: now })
    .where(eq(ingestSessions.id, sessionId));

  void hindsight.retain(
    project.hindsightBankId,
    `Ingest discussion (${session.title}): Human asked "${humanContent.slice(0, 300)}". Ingest proposed ${proposedTasks.length} tasks.`,
    "ingest",
  );

  eventBus.emit({
    type: "ingest:message",
    projectId: project.id,
    payload: { sessionId, message: agentMsg },
  });

  return { messages: history, latest: agentMsg };
}

export async function approveIngestTasks(sessionId: string, proposed: ProposedTask[]) {
  const [session] = await db
    .select()
    .from(ingestSessions)
    .where(eq(ingestSessions.id, sessionId))
    .limit(1);
  if (!session) throw new Error("Ingest session not found");

  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, session.projectId))
    .limit(1);
  if (!project) throw new Error("Project not found");

  const now = new Date().toISOString();
  const created = [];
  for (const item of proposed) {
    const id = crypto.randomUUID();
    const row = {
      id,
      projectId: project.id,
      parentTaskId: null,
      title: item.title,
      description: item.description,
      acceptanceCriteria: item.acceptanceCriteria,
      specialty: item.specialty || "fullstack",
      priority: item.priority || "medium",
      status: "queued" as const,
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(tasks).values(row);
    created.push(row);
  }

  await db
    .update(ingestSessions)
    .set({ status: "approved", updatedAt: now })
    .where(eq(ingestSessions.id, sessionId));

  void hindsight.retain(
    project.hindsightBankId,
    `Approved ${created.length} tasks from ingest "${session.title}": ${created.map((t) => `[${t.specialty}] ${t.title}`).join("; ")}`,
    "ingest-approved",
  );

  return created;
}

// ---------------------------------------------------------------------------
// 2. Multi-Step Pipeline Runner (Builder -> Validation -> QA -> Security -> Human -> Integration)
// ---------------------------------------------------------------------------
async function runSingleStage(
  task: typeof tasks.$inferSelect,
  project: typeof projects.$inferSelect,
  flow: ProjectFlowConfig,
  role: AgentRole,
  recovery?: typeof taskRuns.$inferSelect,
) {
  const stage = flow.stages.find((s) => s.role === role);
  const template = await resolveStageTemplate(
    role,
    role === "builder" ? task.specialty : null,
    stage,
  );
  const provider = await resolveProvider(stage?.providerId ?? template.providerId);
  const model = stage?.model ?? template.model ?? provider.defaultModel;

  // Ensure isolated worktree for this task
  const { branchName, worktreePath } = await ensureWorktree(
    project.localPath,
    project.name,
    task.id,
    project.defaultBranch,
  );

  if (task.branchName !== branchName || task.worktreePath !== worktreePath) {
    await db
      .update(tasks)
      .set({ branchName, worktreePath, updatedAt: new Date().toISOString() })
      .where(eq(tasks.id, task.id));
  }

  const runId = recovery?.id ?? crypto.randomUUID();
  const startedAt = new Date().toISOString();
  if (!recovery) await db.insert(taskRuns).values({
    id: runId,
    taskId: task.id,
    projectId: project.id,
    stageRole: role,
    specialty: role === "builder" ? task.specialty : null,
    templateId: template.id,
    providerId: provider.id,
    model,
    status: "running",
    startedAt,
  });

  eventBus.emit({
    type: "run:started",
    projectId: project.id,
    taskId: task.id,
    runId,
    payload: { role, specialty: task.specialty, model, templateName: template.name },
  });

  try {
    const memories = await hindsight.recall(
      project.hindsightBankId,
      `${task.title} ${task.specialty} ${role}`,
    );
    const recentComments = await db
      .select()
      .from(taskComments)
      .where(eq(taskComments.taskId, task.id))
      .orderBy(desc(taskComments.createdAt))
      .limit(8);

    const diff = role === "builder" ? "" : await getWorktreeDiff(worktreePath, project.defaultBranch);

    const promptParts = [
      `# Task: ${task.title}`,
      `Specialty: ${task.specialty} | Priority: ${task.priority} | Retry: ${task.retryCount}/${flow.maxBuilderLoops}`,
      `\n## Description\n${task.description || "(none)"}`,
      `\n## Acceptance Criteria\n${task.acceptanceCriteria || "(none)"}`,
    ];

    if (memories.length > 0) {
      promptParts.push(
        `\n## Hindsight Project Memory\n${memories.map((m) => `- ${m.text}`).join("\n")}`,
      );
    }

    if (recentComments.length > 0) {
      promptParts.push(
        `\n## Prior Review / Feedback Comments\n${recentComments
          .reverse()
          .map((c) => `[${c.authorType}:${c.authorName}] ${c.body}`)
          .join("\n\n")}`,
      );
    }

    if (diff) {
      promptParts.push(`\n## Current Git Diff (${branchName} vs ${project.defaultBranch})\n\`\`\`diff\n${diff}\n\`\`\``);
    }

    const statusRoot = await projectAgentStatusRoot(project.localPath);
    let execRes;
    let pendingRecovery = recovery;
    let previousContainer: string | undefined;
    let observedDescription = task.description;
    let observedCriteria = task.acceptanceCriteria;
    let revisionPrompt = promptParts.join("\n");
    do {
    const request = {
      prompt: revisionPrompt,
      systemPrompt: stage?.systemPromptOverride || template.systemPrompt,
      provider,
      model,
      reasoning: stage?.reasoning ?? template.reasoning,
      worktreePath,
      statusRoot,
      tools: JSON.parse(template.toolsJson || "[]"),
      skills: JSON.parse(template.skillsJson || "[]"),
      useHermesContainer: true,
      onContainer: async (name: string) => {
        await db.update(taskRuns).set({ containerId: name }).where(eq(taskRuns.id, runId));
        if (previousContainer) await removeHermes(previousContainer).catch(() => {});
      },
      onLog: (chunk: string) => {
        eventBus.emit({
          type: "run:log",
          projectId: project.id,
          taskId: task.id,
          runId,
          payload: { chunk },
        });
      },
      onActivity: (activity: Record<string, unknown>) => {
        eventBus.emit({ type: "run:log", projectId: project.id, taskId: task.id, runId, payload: activity });
      },
    };
    if (pendingRecovery) {
      if (!pendingRecovery.containerId) throw new Error("The interrupted run has no recoverable container. Retry the stage.");
      request.onLog("Reconnecting to the Hermes container.\n");
      execRes = await recoverHermes(pendingRecovery.containerId, request);
    } else {
      execRes = await executeAgent(request);
    }
    const replayRequirements = pendingRecovery && task.updatedAt > pendingRecovery.startedAt;
    pendingRecovery = undefined;

    const [latest] = await db.select().from(tasks).where(eq(tasks.id, task.id)).limit(1);
    if (!latest || (!replayRequirements && latest.description === observedDescription && latest.acceptanceCriteria === observedCriteria)) break;
    previousContainer = execRes.containerId;
    observedDescription = latest.description;
    observedCriteria = latest.acceptanceCriteria;
    eventBus.emit({ type: "run:log", projectId: project.id, taskId: task.id, runId, payload: { chunk: "Task requirements changed during this run. Starting a follow-up agent pass with the updated description.\n" } });
    revisionPrompt = `${promptParts.join("\n")}\n\n## Updated task requirements (replace earlier description and criteria)\nDescription:\n${observedDescription}\n\nAcceptance criteria:\n${observedCriteria}\n\nThe previous agent pass has ended. Inspect the current workspace and incorporate these updated requirements. Previous report:\n${execRes.output}`;
    } while (true);

    if (role === "builder") {
      const commitRes = await commitWorktreeChanges(
        worktreePath,
        `feat(${task.specialty}): ${task.title}`,
      );
      if (commitRes.committed && project.githubSyncEnabled) {
        const pr = await ensureGitHubPullRequest(project.id, task.id, worktreePath, branchName);
        if (pr) {
          await addComment(
            project.id,
            task.id,
            "system",
            "AI Factory",
            `Updated branch \`${branchName}\` and linked GitHub Pull Request #${pr.prNumber}: ${pr.prUrl}`,
            { stageRole: "builder", status: "building", model },
          );
        }
      }
    }

    const updatedDiff = await getWorktreeDiff(worktreePath, project.defaultBranch);
    const verdict: Verdict | null = role === "builder" ? "approve" : parseVerdict(execRes.output);
    const finishedAt = new Date().toISOString();

    await db
      .update(taskRuns)
      .set({
        status: "completed",
        verdict,
        summary: execRes.output.slice(0, 600),
        rawOutput: execRes.output,
        diffSnapshot: updatedDiff,
        containerId: execRes.containerId ?? null,
        finishedAt,
      })
      .where(eq(taskRuns.id, runId));

    await addComment(project.id, task.id, "agent", template.name, execRes.output, {
      stageRole: role,
      status: task.status,
      verdict,
      model,
    });

    void hindsight.retain(
      project.hindsightBankId,
      `[${role.toUpperCase()}${role === "builder" ? `:${task.specialty}` : ""}] Task "${task.title}" verdict=${verdict ?? "done"}. Summary: ${execRes.output.slice(0, 400)}`,
      `stage-${role}`,
    );

    eventBus.emit({
      type: "run:finished",
      projectId: project.id,
      taskId: task.id,
      runId,
      payload: { role, verdict, status: "completed" },
    });

    if (execRes.containerId) await removeHermes(execRes.containerId).catch(() => {});
    return { verdict, output: execRes.output, branchName, worktreePath };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(taskRuns)
      .set({
        status: "failed",
        summary: message,
        rawOutput: message,
        finishedAt: new Date().toISOString(),
      })
      .where(eq(taskRuns.id, runId));

    await addComment(project.id, task.id, "system", `${role} runner`, `Stage failed: ${message}`, {
      stageRole: role,
      status: "failed",
      model,
    });

    eventBus.emit({
      type: "run:finished",
      projectId: project.id,
      taskId: task.id,
      runId,
      payload: { role, status: "failed", error: message },
    });

    throw err;
  }
}

const activePipelines = new Set<string>();

export function isPipelineActive(taskId: string) { return activePipelines.has(taskId); }

export async function runTaskPipeline(taskId: string, recovery?: typeof taskRuns.$inferSelect, override?: { status: TaskStatus; start: boolean }) {
  if (activePipelines.has(taskId)) throw new Error("A pipeline is already running for this task.");
  activePipelines.add(taskId);
  try {
    if (override) {
      const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
      if (!task || task.status === "done") return;
      await setTaskStatus(taskId, task.projectId, override.status, {
        lastReviewSummary: `Operator ${override.start ? "restarted at" : "moved task to"} ${override.status}.`,
      });
      if (!override.start) return;
    }
    return await executeTaskPipeline(taskId, recovery);
  } catch (error) {
    if (recovery) {
      const message = error instanceof Error ? error.message : String(error);
      await db.update(taskRuns).set({ status: "failed", summary: message, finishedAt: new Date().toISOString() })
        .where(and(eq(taskRuns.id, recovery.id), eq(taskRuns.status, "running")));
    }
    const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
    if (task) await setTaskStatus(taskId, task.projectId, "blocked", {
      lastReviewSummary: `Agent run failed: ${error instanceof Error ? error.message : String(error)}`,
    });
    throw error;
  } finally {
    activePipelines.delete(taskId);
  }
}

export async function recoverTaskPipelines() {
  const runs = await db.select().from(taskRuns).where(eq(taskRuns.status, "running")).orderBy(desc(taskRuns.startedAt));
  for (const run of runs) {
    if (!isPipelineActive(run.taskId)) void runTaskPipeline(run.taskId, run).catch(console.error);
  }
}

async function executeTaskPipeline(taskId: string, recovery?: typeof taskRuns.$inferSelect) {
  const [taskRow] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
  if (!taskRow) throw new Error("Task not found");

  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, taskRow.projectId))
    .limit(1);
  if (!project) throw new Error("Project not found");

  const flow: ProjectFlowConfig = JSON.parse(project.flowConfigJson);
  const isEnabled = (role: AgentRole) =>
    flow.stages.find((s) => s.role === role)?.enabled ?? true;

  // Reload task helper
  const getLatestTask = async () =>
    (await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1))[0];

  if (recovery) {
    const expectedStatus: Record<string, string> = {
      builder: "building", validation: "validating_code", qa: "qa_review",
      security: "security_review", integration: "integrating",
    };
    if (expectedStatus[recovery.stageRole] !== taskRow.status) {
      throw new Error("The interrupted run no longer matches the task stage. Check the existing container before retrying.");
    }
  }

  let current = taskRow;
  const runStage = (role: AgentRole) => {
    const savedRun = recovery?.stageRole === role ? recovery : undefined;
    if (savedRun) recovery = undefined;
    return runSingleStage(current, project, flow, role, savedRun);
  };

  // Loop: Builder -> Validation -> QA -> Security
  while (true) {
    if (current.status === "building" || current.status === "queued" || current.status === "changes_requested" || current.status === "draft") {
      if (current.status !== "building") await setTaskStatus(taskId, project.id, "building");
      current = await getLatestTask();
      await runStage("builder");
      await setTaskStatus(taskId, project.id, "validating_code");
      current = await getLatestTask();
    }

    // Gate 1: Validation Agent
    if (current.status === "validating_code") {
      if (recovery?.stageRole === "validation" || isEnabled("validation")) {
        const res = await runStage("validation");
        const handled = await handleGateVerdict(current, project, flow, "validation", res.verdict, res.output);
        if (handled === "loop_builder") {
          current = await getLatestTask();
          continue;
        }
        if (handled === "stop") return getLatestTask();
      }
      await setTaskStatus(taskId, project.id, "qa_review");
      current = await getLatestTask();
    }

    // Gate 2: QA Agent
    if (current.status === "qa_review") {
      if (recovery?.stageRole === "qa" || isEnabled("qa")) {
        const res = await runStage("qa");
        const handled = await handleGateVerdict(current, project, flow, "qa", res.verdict, res.output);
        if (handled === "loop_builder") {
          current = await getLatestTask();
          continue;
        }
        if (handled === "stop") return getLatestTask();
      }
      await setTaskStatus(taskId, project.id, "security_review");
      current = await getLatestTask();
    }

    // Gate 3: Security Agent
    if (current.status === "security_review") {
      if (recovery?.stageRole === "security" || isEnabled("security")) {
        const res = await runStage("security");
        const handled = await handleGateVerdict(current, project, flow, "security", res.verdict, res.output);
        if (handled === "loop_builder") {
          current = await getLatestTask();
          continue;
        }
        if (handled === "stop") return getLatestTask();
      }

      // All automated gates passed!
      if (flow.requireHumanBeforeIntegration) {
        await setTaskStatus(taskId, project.id, "human_review", {
          lastReviewSummary: "All automated checks (Validation, QA, Security) passed. Ready for Human Review.",
        });
        await addComment(
          project.id,
          taskId,
          "system",
          "AI Factory",
          "Validation, QA, and Security all passed. Task moved to Human Review checkpoint.",
          { stageRole: "human-review", status: "human_review" },
        );
        return getLatestTask();
      }

      await setTaskStatus(taskId, project.id, "integrating");
      current = await getLatestTask();
    }

    // Gate 4: Integration Agent (runs after Human Approval)
    if (current.status === "integrating") {
      const res = await runStage("integration");
      if (res.verdict === "approve") {
        // Merge on GitHub PR first when GitHub Sync + PR are active, then merge locally
        const ghMerge = await mergeGitHubPullRequest(project.id, taskId);
        if (ghMerge && !ghMerge.merged) {
          await addComment(project.id, taskId, "system", "Integration Agent", ghMerge.detail, {
            stageRole: "integration",
            status: "human_review",
            verdict: "escalate_human",
          });
          await setTaskStatus(taskId, project.id, "human_review", {
            lastReviewSummary: ghMerge.detail,
          });
          return getLatestTask();
        }

        const mergeResult = await checkAndMergeBranch(
          project.localPath,
          res.branchName,
          project.defaultBranch,
        );
        if (mergeResult.merged || ghMerge?.merged) {
          const detail = [ghMerge?.detail, mergeResult.detail].filter(Boolean).join(" · ");
          await addComment(project.id, taskId, "system", "Integration Agent", detail, {
            stageRole: "integration",
            status: "done",
            verdict: "approve",
          });
          await setTaskStatus(taskId, project.id, "done", {
            lastReviewSummary: detail,
          });
        } else {
          await addComment(project.id, taskId, "system", "Integration Agent", mergeResult.detail, {
            stageRole: "integration",
            status: "human_review",
            verdict: "escalate_human",
          });
          await setTaskStatus(taskId, project.id, "human_review", {
            lastReviewSummary: mergeResult.detail,
          });
        }
      } else if (res.verdict === "request_changes") {
        await setTaskStatus(taskId, project.id, "changes_requested", {
          retryCount: current.retryCount + 1,
          lastReviewSummary: res.output.slice(0, 400),
        });
      } else {
        await setTaskStatus(taskId, project.id, "human_review", {
          lastReviewSummary: res.output.slice(0, 400),
        });
      }
      return getLatestTask();
    }

    break;
  }

  return getLatestTask();
}

async function handleGateVerdict(
  task: typeof tasks.$inferSelect,
  project: typeof projects.$inferSelect,
  flow: ProjectFlowConfig,
  stage: "validation" | "qa" | "security",
  verdict: Verdict | null,
  output: string,
): Promise<"continue" | "loop_builder" | "stop"> {
  if (verdict === "approve") return "continue";

  if (verdict === "request_changes" && task.retryCount < flow.maxBuilderLoops) {
    await setTaskStatus(task.id, project.id, "changes_requested", {
      retryCount: task.retryCount + 1,
      lastReviewSummary: `[${stage.toUpperCase()}] ${output.slice(0, 400)}`,
    });
    await addComment(
      project.id,
      task.id,
      "system",
      "AI Factory",
      `${stage.toUpperCase()} requested changes. Returning task to ${task.specialty} builder (attempt ${task.retryCount + 1}/${flow.maxBuilderLoops}).`,
      { stageRole: stage, status: "changes_requested", verdict: "request_changes" },
    );
    return "loop_builder";
  }

  // Non-code issue or retry limit reached -> escalate to human review
  await setTaskStatus(task.id, project.id, "human_review", {
    lastReviewSummary: `[${stage.toUpperCase()} ESCALATION] ${output.slice(0, 400)}`,
  });
  await addComment(
    project.id,
    task.id,
    "system",
    "AI Factory",
    `Escalated to Human Review from ${stage.toUpperCase()} (${verdict === "escalate_human" ? "non-code / ambiguous issue" : "max builder retries reached"}).`,
    { stageRole: stage, status: "human_review", verdict: "escalate_human" },
  );
  return "stop";
}

export async function applyHumanReviewDecision(
  taskId: string,
  decision: "approve" | "request_changes" | "send_to_ingest" | "block",
  comment: string,
  targetSpecialty?: string,
) {
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
  if (!task) throw new Error("Task not found");

  if (isPipelineActive(taskId)) throw new Error("A pipeline is already running for this task.");

  if (comment.trim()) {
    await addComment(task.projectId, taskId, "human", "Human Reviewer", comment, {
      stageRole: "human-review",
      status: decision,
      verdict: decision,
    });
  }

  if (decision === "approve") {
    await setTaskStatus(taskId, task.projectId, "integrating", {
      lastReviewSummary: "Human approved — passing to Integration Agent.",
    });
    // Trigger Integration Agent asynchronously
    void runTaskPipeline(taskId).catch(() => {});
  } else if (decision === "request_changes") {
    await setTaskStatus(taskId, task.projectId, "changes_requested", {
      specialty: targetSpecialty || task.specialty,
      lastReviewSummary: comment || "Human requested changes.",
    });
    void runTaskPipeline(taskId).catch(() => {});
  } else if (decision === "send_to_ingest") {
    await setTaskStatus(taskId, task.projectId, "draft", {
      lastReviewSummary: comment || "Returned to Ingest for requirement clarification.",
    });
  } else {
    await setTaskStatus(taskId, task.projectId, "blocked", {
      lastReviewSummary: comment || "Blocked by human reviewer.",
    });
  }

  return (await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1))[0];
}
