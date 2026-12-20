import { z } from "zod";

export const ProviderKindSchema = z.enum([
  "local_openai",
  "ollama",
  "hermes_codex",
  "hermes_antigravity",
  "openai",
  "anthropic",
  "openrouter",
  "custom",
]);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;

export const AgentRoleSchema = z.enum([
  "ingest",
  "validation",
  "builder",
  "qa",
  "security",
  "integration",
]);
export type AgentRole = z.infer<typeof AgentRoleSchema>;

export const TaskStatusSchema = z.enum([
  "draft",
  "validating_spec",
  "queued",
  "building",
  "validating_code",
  "qa_review",
  "security_review",
  "changes_requested",
  "human_review",
  "integrating",
  "done",
  "blocked",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const VerdictSchema = z.enum([
  "approve",
  "request_changes",
  "escalate_human",
]);
export type Verdict = z.infer<typeof VerdictSchema>;

export const FlowStageSchema = z.object({
  id: z.string(),
  role: AgentRoleSchema,
  name: z.string(),
  enabled: z.boolean().default(true),
  templateId: z.string().nullable().default(null),
  providerId: z.string().nullable().default(null),
  model: z.string().nullable().default(null),
  reasoning: z.enum(["low", "medium", "high"]).default("medium"),
  maxRetries: z.number().int().min(0).max(10).default(2),
  requireHumanAfter: z.boolean().default(false),
  specialty: z.string().nullable().default(null),
  systemPromptOverride: z.string().nullable().default(null),
});
export type FlowStage = z.infer<typeof FlowStageSchema>;

export const ProjectFlowConfigSchema = z.object({
  maxBuilderLoops: z.number().int().min(1).max(10).default(3),
  autoAdvanceOnPass: z.boolean().default(true),
  requireHumanBeforeIntegration: z.boolean().default(true),
  builderSpecialties: z.array(z.string()).default(["frontend", "backend", "ios", "android"]),
  stages: z.array(FlowStageSchema),
});
export type ProjectFlowConfig = z.infer<typeof ProjectFlowConfigSchema>;

export const CreateProviderSchema = z.object({
  name: z.string().min(1),
  kind: ProviderKindSchema,
  baseUrl: z.string().default(""),
  apiKey: z.string().default(""),
  defaultModel: z.string().default(""),
  isDefault: z.boolean().default(false),
  extraConfig: z.record(z.unknown()).default({}),
});

export const UpdateProviderSchema = CreateProviderSchema.partial();

export const CreateTemplateSchema = z.object({
  slug: z.string().min(1).regex(/^[a-z0-9][a-z0-9_-]{0,48}$/),
  name: z.string().min(1),
  role: AgentRoleSchema,
  specialty: z.string().nullable().default(null),
  description: z.string().default(""),
  systemPrompt: z.string().min(1),
  providerId: z.string().nullable().default(null),
  model: z.string().nullable().default(null),
  reasoning: z.enum(["low", "medium", "high"]).default("medium"),
  tools: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
  isBase: z.boolean().default(false),
});

export const UpdateTemplateSchema = CreateTemplateSchema.partial();

export const CreateProjectSchema = z.object({
  name: z.string().min(1).regex(/^[a-zA-Z0-9._-]+$/),
  description: z.string().default(""),
  localPath: z.string().optional(),
  githubRepo: z.string().nullable().default(null),
  githubToken: z.string().nullable().default(null),
  githubSyncEnabled: z.boolean().default(false),
  defaultBranch: z.string().default("main"),
});

export const CreateTaskSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(""),
  acceptanceCriteria: z.string().default(""),
  specialty: z.string().default("fullstack"),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  status: TaskStatusSchema.default("queued"),
  parentTaskId: z.string().nullable().default(null),
});

export const UpdateTaskSchema = CreateTaskSchema.partial().extend({
  branchName: z.string().nullable().optional(),
});

export const HumanReviewActionSchema = z.object({
  decision: z.enum(["approve", "request_changes", "send_to_ingest", "block"]),
  comment: z.string().default(""),
  targetSpecialty: z.string().optional(),
});

export const IngestMessageSchema = z.object({
  content: z.string().min(1),
});

export const ProposedTaskSchema = z.object({
  title: z.string().min(1),
  description: z.string(),
  acceptanceCriteria: z.string().default(""),
  specialty: z.string().default("fullstack"),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
});
export type ProposedTask = z.infer<typeof ProposedTaskSchema>;

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  draft: "Draft",
  validating_spec: "Validating Spec",
  queued: "Queued",
  building: "Building",
  validating_code: "Validating Code",
  qa_review: "QA Review",
  security_review: "Security Review",
  changes_requested: "Changes Requested",
  human_review: "Human Review",
  integrating: "Integrating",
  done: "Done",
  blocked: "Blocked",
};
