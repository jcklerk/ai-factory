import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { resolve } from "node:path";
import { CreateProjectSchema, ProjectFlowConfigSchema } from "@ai-factory/shared";
import { db } from "../db";
import { projects } from "../db/schema";
import { buildDefaultFlowConfig } from "../db/seed";
import { ensureGitRepo } from "../services/git";
import { syncProjectWithGitHub } from "../services/github";
import { hindsight } from "../services/hindsight";

export const projectsRoute = new Hono();

projectsRoute.get("/", async (c) => {
  const rows = await db.select().from(projects).orderBy(desc(projects.createdAt));
  return c.json(
    rows.map((p) => ({
      ...p,
      flowConfig: JSON.parse(p.flowConfigJson),
      hasGithubToken: Boolean(p.githubToken),
      githubToken: undefined,
    })),
  );
});

projectsRoute.get("/:id", async (c) => {
  const id = c.req.param("id");
  const [p] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  if (!p) return c.json({ error: "Project not found" }, 404);
  return c.json({
    ...p,
    flowConfig: JSON.parse(p.flowConfigJson),
    hasGithubToken: Boolean(p.githubToken),
    githubToken: undefined,
  });
});

projectsRoute.post("/", async (c) => {
  const parsed = CreateProjectSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const workspaceRoot = process.env.WORKSPACE_ROOT ?? resolve(process.cwd(), "../../workspace");
  const localPath = parsed.data.localPath?.trim()
    ? resolve(parsed.data.localPath.trim())
    : resolve(workspaceRoot, parsed.data.name);

  await ensureGitRepo(localPath, parsed.data.defaultBranch);

  const now = new Date().toISOString();
  const id = `proj-${crypto.randomUUID().slice(0, 8)}`;
  const flowConfig = buildDefaultFlowConfig();

  const row = {
    id,
    name: parsed.data.name,
    description: parsed.data.description,
    localPath,
    githubRepo: parsed.data.githubRepo,
    githubToken: parsed.data.githubToken,
    githubSyncEnabled: parsed.data.githubSyncEnabled,
    defaultBranch: parsed.data.defaultBranch,
    flowConfigJson: JSON.stringify(flowConfig),
    hindsightBankId: `ai-factory-${parsed.data.name.toLowerCase().replace(/[^a-z0-9-]/g, "-")}`,
    createdAt: now,
    updatedAt: now,
  };

  await db.insert(projects).values(row);
  return c.json({ ...row, flowConfig, githubToken: undefined }, 201);
});

projectsRoute.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json();
  const updates: Partial<typeof projects.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };
  if (typeof body.description === "string") updates.description = body.description;
  if (typeof body.githubRepo === "string" || body.githubRepo === null) {
    updates.githubRepo = body.githubRepo;
  }
  if (typeof body.githubToken === "string" && body.githubToken.trim().length > 0) {
    updates.githubToken = body.githubToken.trim();
  }
  if (typeof body.githubSyncEnabled === "boolean") {
    updates.githubSyncEnabled = body.githubSyncEnabled;
  }
  if (typeof body.defaultBranch === "string") updates.defaultBranch = body.defaultBranch;

  await db.update(projects).set(updates).where(eq(projects.id, id));
  const [updated] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  if (!updated) return c.json({ error: "Project not found" }, 404);
  return c.json({ ...updated, flowConfig: JSON.parse(updated.flowConfigJson), githubToken: undefined });
});

projectsRoute.put("/:id/flow", async (c) => {
  const id = c.req.param("id");
  const parsed = ProjectFlowConfigSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  await db
    .update(projects)
    .set({
      flowConfigJson: JSON.stringify(parsed.data),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(projects.id, id));

  return c.json({ ok: true, flowConfig: parsed.data });
});

projectsRoute.post("/:id/sync-github", async (c) => {
  const id = c.req.param("id");
  try {
    const result = await syncProjectWithGitHub(id);
    return c.json(result);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Sync failed" }, 400);
  }
});

projectsRoute.get("/:id/memory", async (c) => {
  const id = c.req.param("id");
  const query = c.req.query("q") || "architecture decisions tasks reviews";
  const [project] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  if (!project) return c.json({ error: "Project not found" }, 404);

  const [health, memories] = await Promise.all([
    hindsight.health(),
    hindsight.recall(project.hindsightBankId, query),
  ]);
  return c.json({ bankId: project.hindsightBankId, health, memories });
});

projectsRoute.post("/:id/memory", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json()) as { content?: string; context?: string };
  if (!body.content?.trim()) return c.json({ error: "content is required" }, 400);

  const [project] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  if (!project) return c.json({ error: "Project not found" }, 404);

  const ok = await hindsight.retain(project.hindsightBankId, body.content.trim(), body.context || "manual");
  return c.json({ ok });
});

projectsRoute.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await db.delete(projects).where(eq(projects.id, id));
  return c.json({ ok: true });
});
