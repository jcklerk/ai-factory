import type { ProjectFlowConfig, ProposedTask, ProviderKind, TaskStatus } from "@ai-factory/shared";

const API_BASE = import.meta.env.VITE_API_URL ?? "/api";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(typeof body.error === "string" ? body.error : JSON.stringify(body.error));
  }
  return res.json() as Promise<T>;
}

export interface HealthResponse {
  ok: boolean;
  runtime: string;
  hindsight: { ok: boolean; url: string };
  timestamp: string;
}

export interface ProviderItem {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  defaultModel: string;
  isDefault: boolean;
  hasApiKey: boolean;
  extraConfig: Record<string, unknown>;
}

export interface AgentTemplateItem {
  id: string;
  slug: string;
  name: string;
  role: "ingest" | "validation" | "builder" | "qa" | "security" | "integration";
  specialty: string | null;
  description: string;
  systemPrompt: string;
  providerId: string | null;
  model: string | null;
  reasoning: "low" | "medium" | "high";
  tools: string[];
  skills: string[];
  isBase: boolean;
}

export interface ProjectItem {
  id: string;
  name: string;
  description: string;
  localPath: string;
  githubRepo: string | null;
  hasGithubToken: boolean;
  githubSyncEnabled: boolean;
  defaultBranch: string;
  flowConfig: ProjectFlowConfig;
  hindsightBankId: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskItem {
  id: string;
  projectId: string;
  parentTaskId: string | null;
  title: string;
  description: string;
  acceptanceCriteria: string;
  specialty: string;
  priority: "low" | "medium" | "high" | "urgent";
  status: TaskStatus;
  branchName: string | null;
  worktreePath: string | null;
  retryCount: number;
  githubIssueNumber: number | null;
  githubPrNumber: number | null;
  githubPrUrl: string | null;
  lastReviewSummary: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskRunItem {
  id: string;
  taskId: string;
  stageRole: string;
  specialty: string | null;
  model: string | null;
  status: "running" | "completed" | "failed";
  verdict: string | null;
  summary: string;
  rawOutput: string;
  diffSnapshot: string;
  containerId: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface TaskCommentItem {
  id: string;
  taskId: string;
  authorType: "human" | "agent" | "system";
  authorName: string;
  stageRole: string | null;
  body: string;
  createdAt: string;
}

export interface ChangedFileItem {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface TaskDetailItem extends TaskItem {
  runs: TaskRunItem[];
  comments: TaskCommentItem[];
  changedFiles: ChangedFileItem[];
  latestDiff: string;
}

export interface IngestSessionItem {
  id: string;
  projectId: string;
  title: string;
  status: string;
  messages: Array<{
    id: string;
    role: "human" | "agent";
    content: string;
    timestamp: string;
    proposedTasks?: ProposedTask[];
  }>;
  createdAt: string;
  updatedAt: string;
}

export const api = {
  health: () => req<HealthResponse>("/health"),

  // Providers
  listProviders: () => req<ProviderItem[]>("/providers"),
  createProvider: (data: Partial<ProviderItem>) =>
    req<ProviderItem>("/providers", { method: "POST", body: JSON.stringify(data) }),
  updateProvider: (id: string, data: Partial<ProviderItem>) =>
    req<ProviderItem>(`/providers/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteProvider: (id: string) => req(`/providers/${id}`, { method: "DELETE" }),
  testProvider: (id: string) =>
    req<{ ok: boolean; message: string; models?: string[] }>(`/providers/${id}/test`, {
      method: "POST",
    }),
  listProviderModels: (id: string) =>
    req<{ ok: boolean; models: string[]; message: string }>(`/providers/${id}/models`),

  // Templates
  listTemplates: () => req<AgentTemplateItem[]>("/templates"),
  createTemplate: (data: Partial<AgentTemplateItem>) =>
    req<AgentTemplateItem>("/templates", { method: "POST", body: JSON.stringify(data) }),
  updateTemplate: (id: string, data: Partial<AgentTemplateItem>) =>
    req<AgentTemplateItem>(`/templates/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteTemplate: (id: string) => req(`/templates/${id}`, { method: "DELETE" }),

  // Projects
  listProjects: () => req<ProjectItem[]>("/projects"),
  getProject: (id: string) => req<ProjectItem>(`/projects/${id}`),
  createProject: (data: {
    name: string;
    description?: string;
    localPath?: string;
    githubRepo?: string | null;
    githubToken?: string | null;
    githubSyncEnabled?: boolean;
    defaultBranch?: string;
  }) => req<ProjectItem>("/projects", { method: "POST", body: JSON.stringify(data) }),
  updateProject: (id: string, data: Record<string, unknown>) =>
    req<ProjectItem>(`/projects/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  saveProjectFlow: (id: string, flowConfig: ProjectFlowConfig) =>
    req<{ ok: boolean; flowConfig: ProjectFlowConfig }>(`/projects/${id}/flow`, {
      method: "PUT",
      body: JSON.stringify(flowConfig),
    }),
  syncProjectGitHub: (id: string) =>
    req<{ pushed: number; pulled: number; message: string }>(`/projects/${id}/sync-github`, {
      method: "POST",
    }),
  getProjectMemory: (id: string, q?: string) =>
    req<{
      bankId: string;
      health: { ok: boolean; url: string };
      memories: Array<{ id?: string; text: string; context?: string }>;
    }>(`/projects/${id}/memory${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  addProjectMemory: (id: string, content: string, context = "manual") =>
    req<{ ok: boolean }>(`/projects/${id}/memory`, {
      method: "POST",
      body: JSON.stringify({ content, context }),
    }),

  // Ingest
  listIngestSessions: (projectId: string) =>
    req<IngestSessionItem[]>(`/ingest/project/${projectId}`),
  createIngestSession: (projectId: string, title?: string) =>
    req<IngestSessionItem>(`/ingest/project/${projectId}`, {
      method: "POST",
      body: JSON.stringify({ title }),
    }),
  sendIngestMessage: (sessionId: string, content: string) =>
    req<{ messages: IngestSessionItem["messages"] }>(`/ingest/${sessionId}/message`, {
      method: "POST",
      body: JSON.stringify({ content }),
    }),
  approveIngestTasks: (sessionId: string, tasks: ProposedTask[]) =>
    req<{ created: TaskItem[] }>(`/ingest/${sessionId}/approve`, {
      method: "POST",
      body: JSON.stringify({ tasks }),
    }),

  // Tasks
  listProjectTasks: (projectId: string) => req<TaskItem[]>(`/tasks/project/${projectId}`),
  listHumanReviewTasks: () => req<TaskItem[]>("/tasks/human-review"),
  getTask: (id: string) => req<TaskDetailItem>(`/tasks/${id}`),
  createTask: (
    projectId: string,
    data: {
      title: string;
      description?: string;
      acceptanceCriteria?: string;
      specialty?: string;
      priority?: "low" | "medium" | "high" | "urgent";
    },
  ) => req<TaskItem>(`/tasks/project/${projectId}`, { method: "POST", body: JSON.stringify(data) }),
  updateTask: (
    id: string,
    data: {
      title?: string;
      description?: string;
      acceptanceCriteria?: string;
      specialty?: string;
      priority?: "low" | "medium" | "high" | "urgent";
    },
  ) => req<TaskItem>(`/tasks/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  runTask: (id: string) =>
    req<{ ok: boolean; message: string }>(`/tasks/${id}/run`, { method: "POST" }),
  changeTaskStage: (id: string, stage: string, action: "move" | "restart") =>
    req<{ ok: boolean }>(`/tasks/${id}/stage`, { method: "POST", body: JSON.stringify({ stage, action }) }),
  retryTask: (id: string) => req<{ ok: boolean }>(`/tasks/${id}/retry`, { method: "POST" }),
  humanReviewTask: (
    id: string,
    data: {
      decision: "approve" | "request_changes" | "send_to_ingest" | "block";
      comment: string;
      targetSpecialty?: string;
    },
  ) => req<TaskItem>(`/tasks/${id}/human-review`, { method: "POST", body: JSON.stringify(data) }),
  deleteTask: (id: string) => req(`/tasks/${id}`, { method: "DELETE" }),
};
