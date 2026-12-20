import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { CreateProviderSchema, UpdateProviderSchema, type ProviderKind } from "@ai-factory/shared";
import { db } from "../db";
import { providers } from "../db/schema";
import { testProviderConnection } from "../services/hermes-runner";

export const providersRoute = new Hono();

providersRoute.get("/", async (c) => {
  const rows = await db.select().from(providers);
  return c.json(
    rows.map((r) => ({
      ...r,
      extraConfig: JSON.parse(r.extraConfigJson || "{}"),
      hasApiKey: Boolean(r.apiKey && r.apiKey !== "not-needed"),
    })),
  );
});

providersRoute.post("/", async (c) => {
  const parsed = CreateProviderSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const now = new Date().toISOString();
  const id = `prov-${crypto.randomUUID().slice(0, 8)}`;

  if (parsed.data.isDefault) {
    await db.update(providers).set({ isDefault: false });
  }

  const row = {
    id,
    name: parsed.data.name,
    kind: parsed.data.kind,
    baseUrl: parsed.data.baseUrl,
    apiKey: parsed.data.apiKey,
    defaultModel: parsed.data.defaultModel,
    isDefault: parsed.data.isDefault,
    extraConfigJson: JSON.stringify(parsed.data.extraConfig ?? {}),
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(providers).values(row);
  return c.json(row, 201);
});

providersRoute.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const parsed = UpdateProviderSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  if (parsed.data.isDefault) {
    await db.update(providers).set({ isDefault: false });
  }

  const updates: Partial<typeof providers.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.kind !== undefined) updates.kind = parsed.data.kind;
  if (parsed.data.baseUrl !== undefined) updates.baseUrl = parsed.data.baseUrl;
  if (parsed.data.apiKey !== undefined) updates.apiKey = parsed.data.apiKey;
  if (parsed.data.defaultModel !== undefined) updates.defaultModel = parsed.data.defaultModel;
  if (parsed.data.isDefault !== undefined) updates.isDefault = parsed.data.isDefault;
  if (parsed.data.extraConfig !== undefined) {
    updates.extraConfigJson = JSON.stringify(parsed.data.extraConfig);
  }

  await db.update(providers).set(updates).where(eq(providers.id, id));
  const [updated] = await db.select().from(providers).where(eq(providers.id, id)).limit(1);
  if (!updated) return c.json({ error: "Provider not found" }, 404);
  return c.json(updated);
});

providersRoute.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await db.delete(providers).where(eq(providers.id, id));
  return c.json({ ok: true });
});

providersRoute.post("/:id/test", async (c) => {
  const id = c.req.param("id");
  const [row] = await db.select().from(providers).where(eq(providers.id, id)).limit(1);
  if (!row) return c.json({ error: "Provider not found" }, 404);

  const result = await testProviderConnection({
    id: row.id,
    name: row.name,
    kind: row.kind as ProviderKind,
    baseUrl: row.baseUrl,
    apiKey: row.apiKey,
    defaultModel: row.defaultModel,
    extraConfig: JSON.parse(row.extraConfigJson || "{}"),
  });
  return c.json(result);
});

providersRoute.get("/:id/models", async (c) => {
  const id = c.req.param("id");
  const [row] = await db.select().from(providers).where(eq(providers.id, id)).limit(1);
  if (!row) return c.json({ error: "Provider not found" }, 404);

  const result = await testProviderConnection({
    id: row.id,
    name: row.name,
    kind: row.kind as ProviderKind,
    baseUrl: row.baseUrl,
    apiKey: row.apiKey,
    defaultModel: row.defaultModel,
    extraConfig: JSON.parse(row.extraConfigJson || "{}"),
  });
  return c.json({ ok: result.ok, models: result.models ?? [], message: result.message });
});
