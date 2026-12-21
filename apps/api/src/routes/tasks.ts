import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import {
  CreateTaskSchema,
  HumanReviewActionSchema,
  UpdateTaskSchema,
} from "@ai-factory/shared";
import { db } from "../db";
import { projects, taskComments, taskRuns, tasks } from "../db/schema";
import { getWorktreeChangedFiles, getWorktreeDiff } from "../services/git";
import { applyHumanReviewDecision, isPipelineActive, runTaskPipeline } from "../services/orchestrator";
import { eventBus } from "../services/events";

export const tasksRoute = new Hono();

tasksRoute.get("/project/:projectId", async (c) => {
  const projectId = c.req.param("projectId");
  const rows = await db
    .select()
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .orderBy(desc(tasks.updatedAt));
  return c.json(rows);
});

tasksRoute.get("/human-review", async (c) => {
  const rows = await db
    .select()
    .from(tasks)
    .where(eq(tasks.status, "human_review"))
    .orderBy(desc(tasks.updatedAt));
  return c.json(rows);
});

tasksRoute.get("/:id", async (c) => {
  const id = c.req.param("id");
  const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  if (!task) return c.json({ error: "Task not found" }, 404);

  const [runs, comments, projectRows] = await Promise.all([
    db.select().from(taskRuns).where(eq(taskRuns.taskId, id)).orderBy(desc(taskRuns.startedAt)),
    db.select().from(taskComments).where(eq(taskComments.taskId, id)).orderBy(taskComments.createdAt),
    db.select().from(projects).where(eq(projects.id, task.projectId)).limit(1),
  ]);

  const defaultBranch = projectRows[0]?.defaultBranch ?? "main";
  const [changedFiles, liveDiff] = task.worktreePath
    ? await Promise.all([
        getWorktreeChangedFiles(task.worktreePath, defaultBranch),
        getWorktreeDiff(task.worktreePath, defaultBranch),
      ])
    : [[], ""];

  const latestDiff = liveDiff || runs.find((r) => r.diffSnapshot)?.diffSnapshot || "";

  return c.json({ ...task, runs, comments, changedFiles, latestDiff });
});

tasksRoute.post("/project/:projectId", async (c) => {
  const projectId = c.req.param("projectId");
  const parsed = CreateTaskSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const now = new Date().toISOString();
  const row = {
    id: `task-${crypto.randomUUID().slice(0, 8)}`,
    projectId,
    parentTaskId: parsed.data.parentTaskId ?? null,
    title: parsed.data.title,
    description: parsed.data.description,
    acceptanceCriteria: parsed.data.acceptanceCriteria,
    specialty: parsed.data.specialty,
    priority: parsed.data.priority,
    status: parsed.data.status,
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(tasks).values(row);
  return c.json(row, 201);
});

tasksRoute.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const parsed = UpdateTaskSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  await db
    .update(tasks)
    .set({ ...parsed.data, updatedAt: new Date().toISOString() })
    .where(eq(tasks.id, id));

  const [updated] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  if (!updated) return c.json({ error: "Task not found" }, 404);
  if ((parsed.data.description !== undefined || parsed.data.acceptanceCriteria !== undefined) && isPipelineActive(id)) {
    eventBus.emit({ type: "task:updated", projectId: updated.projectId, taskId: id, payload: { message: "Updated requirements will be provided to the agent in a follow-up pass after its current pass finishes." } });
  }
  return c.json(updated);
});

tasksRoute.post("/:id/run", async (c) => {
  const id = c.req.param("id");
  const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  if (!task) return c.json({ error: "Task not found" }, 404);
  if (isPipelineActive(id)) return c.json({ error: "A pipeline is already running for this task." }, 409);

  // Fire asynchronously and stream progress over SSE
  void runTaskPipeline(id).catch((err) => {
    console.error(`[pipeline] task ${id} failed:`, err);
  });

  return c.json({ ok: true, message: "Pipeline started" }, 202);
});

const operatorStages = {
  ingest: "draft",
  builder: "queued",
  validation: "validating_code",
  qa: "qa_review",
  security: "security_review",
  human_review: "human_review",
} as const;

tasksRoute.post("/:id/stage", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const stage = body?.stage as keyof typeof operatorStages;
  const start = body?.action === "restart";
  if (!Object.hasOwn(operatorStages, stage) || (!start && body?.action !== "move")) {
    return c.json({ error: "Unsupported stage action." }, 400);
  }
  if (start && (stage === "ingest" || stage === "human_review")) {
    return c.json({ error: "This stage requires human input." }, 400);
  }
  const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  if (!task) return c.json({ error: "Task not found" }, 404);
  if (task.status === "done" || isPipelineActive(id)) {
    return c.json({ error: "Stage actions require an idle, unmerged task." }, 409);
  }
  void runTaskPipeline(id, undefined, { status: operatorStages[stage], start }).catch(console.error);
  return c.json({ ok: true }, 202);
});

tasksRoute.post("/:id/retry", async (c) => {
  const id = c.req.param("id");
  if (isPipelineActive(id)) return c.json({ error: "A pipeline is already running for this task." }, 409);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
  if (!task) return c.json({ error: "Task not found" }, 404);
  const [run] = await db.select().from(taskRuns).where(eq(taskRuns.taskId, id)).orderBy(desc(taskRuns.startedAt)).limit(1);
  if (!run || run.status !== "failed" || task.status === "done") return c.json({ error: "Only the latest failed agent run can be retried." }, 409);
  const statuses: Record<string, string> = { builder: "queued", validation: "validating_code", qa: "qa_review", security: "security_review", integration: "integrating" };
  const status = statuses[run.stageRole];
  if (!status) return c.json({ error: "This agent stage cannot be retried here." }, 409);
  await db.update(tasks).set({ status, lastReviewSummary: `Retrying failed ${run.stageRole} agent.`, updatedAt: new Date().toISOString() }).where(eq(tasks.id, id));
  void runTaskPipeline(id).catch((err) => console.error(`[pipeline] task ${id} failed:`, err));
  return c.json({ ok: true }, 202);
});

tasksRoute.post("/:id/human-review", async (c) => {
  const id = c.req.param("id");
  const parsed = HumanReviewActionSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  try {
    const updated = await applyHumanReviewDecision(
      id,
      parsed.data.decision,
      parsed.data.comment,
      parsed.data.targetSpecialty,
    );
    return c.json(updated);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Review failed" }, 400);
  }
});

tasksRoute.post("/:id/comments", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json()) as { body?: string; authorName?: string };
  if (!body.body?.trim()) return c.json({ error: "body is required" }, 400);

  const row = {
    id: crypto.randomUUID(),
    taskId: id,
    authorType: "human",
    authorName: body.authorName?.trim() || "Human",
    stageRole: null,
    body: body.body.trim(),
    createdAt: new Date().toISOString(),
  };
  await db.insert(taskComments).values(row);
  return c.json(row, 201);
});

tasksRoute.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await db.delete(tasks).where(eq(tasks.id, id));
  return c.json({ ok: true });
});
