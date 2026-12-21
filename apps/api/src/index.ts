import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { seedDefaults } from "./db/seed";
import { ingestRoute } from "./routes/ingest";
import { projectsRoute } from "./routes/projects";
import { providersRoute } from "./routes/providers";
import { tasksRoute } from "./routes/tasks";
import { templatesRoute } from "./routes/templates";
import { eventBus } from "./services/events";
import { startGitHubLiveSyncPoller } from "./services/github";
import { hindsight } from "./services/hindsight";

import { recoverTaskPipelines } from "./services/orchestrator";

await seedDefaults();
await recoverTaskPipelines();
startGitHubLiveSyncPoller();

const app = new Hono();

app.use(
  "/api/*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
  }),
);

app.get("/api/health", async (c) => {
  const hindsightHealth = await hindsight.health();
  return c.json({
    ok: true,
    runtime: `Bun ${Bun.version}`,
    hindsight: hindsightHealth,
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/events", (c) => {
  return streamSSE(c, async (stream) => {
    const unsubscribe = eventBus.subscribe((event) => {
      void stream.writeSSE({
        event: event.type,
        data: JSON.stringify(event),
      });
    });

    const heartbeat = setInterval(() => {
      void stream.writeSSE({ event: "ping", data: Date.now().toString() });
    }, 20_000);

    stream.onAbort(() => {
      clearInterval(heartbeat);
      unsubscribe();
    });

    await new Promise(() => {});
  });
});

app.get("/api/tasks/:id/activity", (c) => c.json(eventBus.forTask(c.req.param("id"))));

app.route("/api/providers", providersRoute);
app.route("/api/templates", templatesRoute);
app.route("/api/projects", projectsRoute);
app.route("/api/ingest", ingestRoute);
app.route("/api/tasks", tasksRoute);

const port = Number(process.env.PORT ?? 3001);
console.log(`AI Factory API running on http://0.0.0.0:${port} (Bun ${Bun.version})`);

export default {
  port,
  idleTimeout: 255,
  fetch: app.fetch,
};
