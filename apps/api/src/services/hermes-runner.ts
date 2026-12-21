import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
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
  statusRoot?: string;
  onContainer?: (name: string) => Promise<void>;
  onLog?: (chunk: string) => void;
  onActivity?: (activity: Record<string, unknown>) => void;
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
    "-d",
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

  if (req.statusRoot) {
    const ownStatus = join(req.statusRoot, containerName);
    await mkdir(ownStatus, { recursive: true });
    await writeFile(join(ownStatus, "status.md"), `# Agent run\n\nModel: ${model}\n\nStarted: ${new Date().toISOString()}\n`);
    dockerArgs.push(
      "-v", `${mapToHostPath(req.statusRoot)}:/factory-status:ro`,
      "-v", `${mapToHostPath(ownStatus)}:/factory-status/${containerName}:rw`,
      "-e", `FACTORY_STATUS_DIR=/factory-status/${containerName}`,
    );
  }
  dockerArgs.push(HERMES_IMAGE);
  if (req.statusRoot) {
    dockerArgs.push("bash", "-c", [
      'set -o pipefail',
      '"$@" | tee "$FACTORY_STATUS_DIR/output.jsonl"',
      'code=$?',
      'printf "%s\n" "$code" > "$FACTORY_STATUS_DIR/exit.tmp"',
      'mv "$FACTORY_STATUS_DIR/exit.tmp" "$FACTORY_STATUS_DIR/exit"',
      'printf "\nExited with code %s\n" "$code" >> "$FACTORY_STATUS_DIR/status.md"',
      'exit "$code"',
    ].join("\n"), "factory-agent");
  }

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
    "--format",
    "stream-json",
    "-q",
    req.statusRoot ? fullPrompt + "\n\nAgent status: read other runs under /factory-status. You may update only status.md under your FACTORY_STATUS_DIR with progress and handoff notes. Leave the other files there to the runner." : fullPrompt,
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

  await req.onContainer?.(containerName);
  const launch = Bun.spawn(["docker", ...dockerArgs], { stdout: "ignore", stderr: "ignore" });
  if (await launch.exited) throw new Error("Docker could not launch the Hermes container.");
  return recoverHermes(containerName, req);
}

export async function removeHermes(name: string) {
  await Bun.spawn(["docker", "rm", name], { stdout: "ignore", stderr: "ignore" }).exited;
}

export async function recoverHermes(
  containerName: string,
  req: Pick<AgentExecRequest, "onLog" | "onActivity" | "statusRoot">,
): Promise<AgentExecResult> {
  const ownStatus = req.statusRoot && join(req.statusRoot, containerName);
  const savedExit = ownStatus ? await readFile(join(ownStatus, "exit"), "utf8").catch(() => null) : null;
  const proc = savedExit === null
    ? Bun.spawn(["docker", "logs", "--follow", containerName], { stdout: "pipe", stderr: "pipe" })
    : null;
  let finalOutput = "";
  let pending = "";
  let resultReceived = false;
  let reportedError = "";
  const reader = proc?.stdout.getReader();
  const decoder = new TextDecoder();
  const stderrPromise = proc ? new Response(proc.stderr).text() : Promise.resolve("");
  const consumeLine = (line: string) => {
    if (!line.trim()) return;
    let event: Record<string, unknown>;
    try { event = JSON.parse(line) as Record<string, unknown>; }
    catch { req.onLog?.(line + "\n"); return; }
    if (event.type === "result") {
      resultReceived = true;
      finalOutput = typeof event.text === "string" ? event.text : "";
      if (event.exit_code !== 0) reportedError = String(event.error || "Hermes reported a failed run");
    } else if (event.type === "text" || event.type === "tool_use" || event.type === "tool_result") {
      req.onActivity?.(event);
    }
  };
  if (!reader && ownStatus) {
    for (const line of (await readFile(join(ownStatus, "output.jsonl"), "utf8")).split("\n")) consumeLine(line);
  }
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    pending += decoder.decode(value, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) consumeLine(line);
  }
  pending += decoder.decode();
  if (pending) consumeLine(pending);

  const stderrText = await stderrPromise;
  const exitCode = proc ? await proc.exited : Number(savedExit);

  if (exitCode !== 0) {
    throw new Error(`Hermes container exited with code ${exitCode}: ${stderrText.slice(-800)}`);
  }
  if (proc) {
    const wait = Bun.spawn(["docker", "wait", containerName], { stdout: "pipe", stderr: "ignore" });
    const result = (await new Response(wait.stdout).text()).trim();
    if (await wait.exited || result !== "0") {
      throw new Error(`Hermes did not exit successfully (Docker wait: ${result || "unavailable"}).`);
    }
  }
  if (!resultReceived || reportedError) throw new Error(reportedError || "Hermes ended without a result event.");

  return {
    output: finalOutput.trim(),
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
        "Docker is unavailable to the API container. Check that the Docker CLI is installed, the Docker socket is mounted and accessible, and Docker is running.",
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
