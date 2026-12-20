import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { IngestMessageSchema, ProposedTaskSchema } from "@ai-factory/shared";
import { db } from "../db";
import { ingestSessions } from "../db/schema";
import { approveIngestTasks, sendIngestMessage } from "../services/orchestrator";

export const ingestRoute = new Hono();

ingestRoute.get("/project/:projectId", async (c) => {
  const projectId = c.req.param("projectId");
  const rows = await db
    .select()
    .from(ingestSessions)
    .where(eq(ingestSessions.projectId, projectId))
    .orderBy(desc(ingestSessions.updatedAt));
  return c.json(
    rows.map((s) => ({
      ...s,
      messages: JSON.parse(s.messagesJson || "[]"),
    })),
  );
});

ingestRoute.post("/project/:projectId", async (c) => {
  const projectId = c.req.param("projectId");
  const body = (await c.req.json().catch(() => ({}))) as { title?: string };
  const now = new Date().toISOString();
  const row = {
    id: `ing-${crypto.randomUUID().slice(0, 8)}`,
    projectId,
    title: body.title?.trim() || "New Requirements Session",
    status: "active",
    messagesJson: "[]",
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(ingestSessions).values(row);
  return c.json({ ...row, messages: [] }, 201);
});

ingestRoute.post("/:sessionId/message", async (c) => {
  const sessionId = c.req.param("sessionId");
  const parsed = IngestMessageSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  try {
    const result = await sendIngestMessage(sessionId, parsed.data.content);
    return c.json(result);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Ingest failed" }, 500);
  }
});

ingestRoute.post("/:sessionId/approve", async (c) => {
  const sessionId = c.req.param("sessionId");
  const parsed = z.object({ tasks: z.array(ProposedTaskSchema).min(1) }).safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const created = await approveIngestTasks(sessionId, parsed.data.tasks);
  return c.json({ created }, 201);
});
