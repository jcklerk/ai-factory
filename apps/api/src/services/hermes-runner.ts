import { existsSync } from "node:fs";
import type { ProviderKind } from "@ai-factory/shared";

export interface ProviderRuntimeConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  extraConfig: Record<string, unknown>;
}

export interface AgentExecRequest {
  prompt: string;
  systemPrompt: string;
  provider: ProviderRuntimeConfig;
  model?: string | null;
  reasoning?: string;
  worktreePath?: string;
  tools?: string[];
  skills?: string[];
  /** True when the agent needs full Hermes repo/shell execution (builders, QA, integration) */
  useHermesContainer: boolean;
  onLog?: (chunk: string) => void;
}

export interface AgentExecResult {
  output: string;
  containerId?: string;
  mode: "hermes-docker" | "direct-openai";
}

const HERMES_IMAGE = process.env.HERMES_DOCKER_IMAGE ?? "ai-factory-hermes:latest";
const HOST_WORKSPACE_ROOT = process.env.HOST_WORKSPACE_ROOT ?? "";
const CONTAINER_WORKSPACE_ROOT = process.env.WORKSPACE_ROOT ?? "/workspace";

function mapToHostPath(containerPath: string): string {
  if (HOST_WORKSPACE_ROOT && containerPath.startsWith(CONTAINER_WORKSPACE_ROOT)) {
    return containerPath.replace(CONTAINER_WORKSPACE_ROOT, HOST_WORKSPACE_ROOT);
  }
  return containerPath;
}

/**
 * Build isolated env vars for an ephemeral Hermes container.
 * No host ~/.hermes credentials are mounted; every provider key & base URL
 * comes strictly from the web dashboard's Provider configuration.
 */
function buildHermesEnv(provider: ProviderRuntimeConfig, model: string): string[] {
  const envs: string[] = [
    `HERMES_MODEL=${model}`,
    `HERMES_ISOLATED=1`,
  ];

  const baseUrl = provider.baseUrl.replace(/\/$/, "");
  const apiKey = provider.apiKey || "not-needed";

  switch (provider.kind) {
    case "local_openai":
    case "ollama":
    case "custom":
      envs.push(`OPENAI_BASE_URL=${baseUrl}`);
      envs.push(`OPENAI_API_KEY=${apiKey}`);
      envs.push(`HERMES_PROVIDER=openai`);
      break;
    case "hermes_codex":
    case "openai":
      if (baseUrl) envs.push(`OPENAI_BASE_URL=${baseUrl}`);
      envs.push(`OPENAI_API_KEY=${apiKey}`);
      envs.push(`HERMES_PROVIDER=openai`);
      break;
    case "hermes_antigravity":
      envs.push(`HERMES_PROVIDER=antigravity`);
      if (apiKey && apiKey !== "not-needed") {
        envs.push(`ANTIGRAVITY_API_KEY=${apiKey}`);
        envs.push(`GEMINI_API_KEY=${apiKey}`);
      }
      if (baseUrl) envs.push(`ANTIGRAVITY_BASE_URL=${baseUrl}`);
      break;
    case "anthropic":
      envs.push(`ANTHROPIC_API_KEY=${apiKey}`);
      envs.push(`HERMES_PROVIDER=anthropic`);
      break;
    case "openrouter":
      envs.push(`OPENROUTER_API_KEY=${apiKey}`);
      envs.push(`HERMES_PROVIDER=openrouter`);
      break;
  }

  for (const [k, v] of Object.entries(provider.extraConfig ?? {})) {
    if (k.startsWith("ENV_") && typeof v === "string") {
      envs.push(`${k.slice(4)}=${v}`);
    }
  }

  return envs;
}

async function isDockerAvailable(): Promise<boolean> {
  if (process.env.DISABLE_DOCKER_RUNNER === "true") return false;
  if (!existsSync("/var/run/docker.sock") && process.platform === "linux") {
    return false;
  }
  try {
    const proc = Bun.spawn(["docker", "info", "--format", "{{.ServerVersion}}"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const code = await proc.exited;
    return code === 0;
  } catch {
    return false;
  }
}

async function runInEphemeralHermesContainer(req: AgentExecRequest): Promise<AgentExecResult> {
  const model = req.model || req.provider.defaultModel;
  if (!model) {
    throw new Error(
      `No model configured for this agent or provider "${req.provider.name}". Set a model on the agent template, project flow stage, or provider default.`,
    );
  }
  const containerName = `ai-factory-hermes-${crypto.randomUUID().slice(0, 10)}`;
  const fullPrompt = `${req.systemPrompt}\n\n---\n\n${req.prompt}`;

  const dockerArgs = [
    "run",
    "--rm",
    "--init",
    "--entrypoint",
    "",
    "--name",
    containerName,
    "--add-host=host.docker.internal:host-gateway",
    "--network",
    process.env.DOCKER_NETWORK ?? "bridge",
  ];

  for (const envPair of buildHermesEnv(req.provider, model)) {
    dockerArgs.push("-e", envPair);
  }

  if (req.worktreePath) {
    const hostPath = mapToHostPath(req.worktreePath);
    dockerArgs.push("-v", `${hostPath}:/workspace`);
    dockerArgs.push("-w", "/workspace");
  }

  dockerArgs.push(HERMES_IMAGE);

  // Hermes CLI one-shot execution inside the ephemeral container
  const hermesProvider =
    req.provider.kind === "hermes_antigravity"
      ? "antigravity"
      : req.provider.kind === "anthropic"
        ? "anthropic"
        : req.provider.kind === "openrouter"
          ? "openrouter"
          : "openai";

  dockerArgs.push(
    "hermes",
    "chat",
    "--oneshot",
    "-Q",
    "-q",
    fullPrompt,
    "-m",
    model,
    "--provider",
    hermesProvider,
    "--ignore-user-config",
  );
  if (req.provider.baseUrl) {
    dockerArgs.push("--base-url", req.provider.baseUrl.replace(/\/$/, ""));
  }
  if (req.provider.apiKey) {
    dockerArgs.push("--api-key", req.provider.apiKey);
  }
  if (req.reasoning) {
    dockerArgs.push("--reasoning", req.reasoning);
  }
  if (req.worktreePath) {
    dockerArgs.push("--in", "/workspace");
  }
  if (req.skills && req.skills.length > 0) {
    dockerArgs.push("-s", req.skills.join(","));
  }
  dockerArgs.push("--yolo");

  req.onLog?.(`Launching ephemeral Hermes container ${containerName} (${model})...\n`);

  const proc = Bun.spawn(["docker", ...dockerArgs], {
    stdout: "pipe",
    stderr: "pipe",
  });

  const chunks: string[] = [];
  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const text = decoder.decode(value, { stream: true });
    chunks.push(text);
    req.onLog?.(text);
  }

  const stderrText = await new Response(proc.stderr).text();
  const exitCode = await proc.exited;

  if (exitCode !== 0) {
    throw new Error(`Hermes container exited with code ${exitCode}: ${stderrText.slice(-800)}`);
  }

  return {
    output: chunks.join("").trim(),
    containerId: containerName,
    mode: "hermes-docker",
  };
}

async function runDirectOpenAICompatible(req: AgentExecRequest): Promise<AgentExecResult> {
  const model = req.model || req.provider.defaultModel;
  if (!model) {
    throw new Error(
      `No model configured for this agent or provider "${req.provider.name}". Set a model on the agent template, project flow stage, or provider default.`,
    );
  }
  const baseUrl = (req.provider.baseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (req.provider.apiKey && req.provider.apiKey !== "not-needed") {
    headers["Authorization"] = `Bearer ${req.provider.apiKey}`;
  }

  // Try /chat/completions first, fallback to /completions for raw llama-server endpoints
  const chatRes = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: req.systemPrompt },
        { role: "user", content: req.prompt },
      ],
      temperature: 0.4,
      max_tokens: 4096,
    }),
  });

  if (chatRes.ok) {
    const data = (await chatRes.json()) as {
      choices?: Array<{ message?: { content?: string }; text?: string }>;
    };
    const content = data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? "";
    if (content.trim()) {
      return { output: content.trim(), mode: "direct-openai" };
    }
  }

  const compRes = await fetch(`${baseUrl}/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      prompt: `${req.systemPrompt}\n\n${req.prompt}`,
      temperature: 0.4,
      max_tokens: 4096,
    }),
  });

  if (!compRes.ok) {
    const errText = await compRes.text();
    throw new Error(`LLM request failed (${compRes.status}): ${errText.slice(0, 400)}`);
  }

  const compData = (await compRes.json()) as { choices?: Array<{ text?: string }> };
  const text = compData.choices?.[0]?.text?.trim() ?? "";
  return { output: text, mode: "direct-openai" };
}

export async function executeAgent(req: AgentExecRequest): Promise<AgentExecResult> {
  if (req.useHermesContainer) {
    if (!(await isDockerAvailable())) {
      throw new Error(
        "Docker socket is not available for Hermes container execution. Ensure /var/run/docker.sock is mounted.",
      );
    }
    return await runInEphemeralHermesContainer(req);
  }
  return runDirectOpenAICompatible(req);
}

export async function testProviderConnection(provider: ProviderRuntimeConfig): Promise<{
  ok: boolean;
  message: string;
  models?: string[];
}> {
  const baseUrl = provider.baseUrl.replace(/\/$/, "");
  if (!baseUrl) {
    return {
      ok: Boolean(provider.apiKey),
      message: provider.apiKey
        ? "Provider key configured for Hermes runtime."
        : "Missing Base URL or API key.",
    };
  }

  try {
    const headers: Record<string, string> = {};
    if (provider.apiKey && provider.apiKey !== "not-needed") {
      headers["Authorization"] = `Bearer ${provider.apiKey}`;
    }
    const res = await fetch(`${baseUrl}/models`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return { ok: false, message: `Endpoint returned HTTP ${res.status}` };
    }
    const data = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = (data.data ?? []).map((m) => m.id).filter((id): id is string => Boolean(id));
    return {
      ok: true,
      message: `Connected (${models.length} model${models.length === 1 ? "" : "s"} found)`,
      models,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Connection failed",
    };
  }
}
