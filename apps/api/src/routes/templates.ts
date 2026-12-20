import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { CreateTemplateSchema, UpdateTemplateSchema } from "@ai-factory/shared";
import { db } from "../db";
import { agentTemplates } from "../db/schema";

export const templatesRoute = new Hono();

templatesRoute.get("/", async (c) => {
  const rows = await db.select().from(agentTemplates);
  return c.json(
    rows.map((r) => ({
      ...r,
      tools: JSON.parse(r.toolsJson || "[]"),
      skills: JSON.parse(r.skillsJson || "[]"),
    })),
  );
});

templatesRoute.post("/", async (c) => {
  const parsed = CreateTemplateSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const now = new Date().toISOString();
  const id = `tpl-${crypto.randomUUID().slice(0, 8)}`;
  const row = {
    id,
    slug: parsed.data.slug,
    name: parsed.data.name,
    role: parsed.data.role,
    specialty: parsed.data.specialty ?? null,
    description: parsed.data.description,
    systemPrompt: parsed.data.systemPrompt,
    providerId: parsed.data.providerId ?? null,
    model: parsed.data.model ?? null,
    reasoning: parsed.data.reasoning,
    toolsJson: JSON.stringify(parsed.data.tools),
    skillsJson: JSON.stringify(parsed.data.skills),
    isBase: parsed.data.isBase,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(agentTemplates).values(row);
  return c.json({ ...row, tools: parsed.data.tools, skills: parsed.data.skills }, 201);
});

templatesRoute.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const parsed = UpdateTemplateSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const updates: Partial<typeof agentTemplates.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.slug !== undefined) updates.slug = parsed.data.slug;
  if (parsed.data.role !== undefined) updates.role = parsed.data.role;
  if (parsed.data.specialty !== undefined) updates.specialty = parsed.data.specialty;
  if (parsed.data.description !== undefined) updates.description = parsed.data.description;
  if (parsed.data.systemPrompt !== undefined) updates.systemPrompt = parsed.data.systemPrompt;
  if (parsed.data.providerId !== undefined) updates.providerId = parsed.data.providerId;
  if (parsed.data.model !== undefined) updates.model = parsed.data.model;
  if (parsed.data.reasoning !== undefined) updates.reasoning = parsed.data.reasoning;
  if (parsed.data.tools !== undefined) updates.toolsJson = JSON.stringify(parsed.data.tools);
  if (parsed.data.skills !== undefined) updates.skillsJson = JSON.stringify(parsed.data.skills);

  await db.update(agentTemplates).set(updates).where(eq(agentTemplates.id, id));
  const [updated] = await db.select().from(agentTemplates).where(eq(agentTemplates.id, id)).limit(1);
  if (!updated) return c.json({ error: "Template not found" }, 404);
  return c.json({
    ...updated,
    tools: JSON.parse(updated.toolsJson || "[]"),
    skills: JSON.parse(updated.skillsJson || "[]"),
  });
});

templatesRoute.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await db.delete(agentTemplates).where(eq(agentTemplates.id, id));
  return c.json({ ok: true });
});
