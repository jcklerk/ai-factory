import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export const providers = sqliteTable("providers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind").notNull(), // local_openai | ollama | hermes_codex | hermes_antigravity | openai | anthropic | openrouter | custom
  baseUrl: text("base_url").notNull().default(""),
  apiKey: text("api_key").notNull().default(""),
  defaultModel: text("default_model").notNull(),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  extraConfigJson: text("extra_config_json").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const agentTemplates = sqliteTable("agent_templates", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").notNull(), // ingest | validation | builder | qa | security | integration
  specialty: text("specialty"), // frontend | backend | ios | android | fullstack | custom
  description: text("description").notNull().default(""),
  systemPrompt: text("system_prompt").notNull(),
  providerId: text("provider_id").references(() => providers.id, { onDelete: "set null" }),
  model: text("model"),
  reasoning: text("reasoning").notNull().default("medium"),
  toolsJson: text("tools_json").notNull().default("[]"),
  skillsJson: text("skills_json").notNull().default("[]"),
  isBase: integer("is_base", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  description: text("description").notNull().default(""),
  localPath: text("local_path").notNull(),
  githubRepo: text("github_repo"),
  githubToken: text("github_token"),
  githubSyncEnabled: integer("github_sync_enabled", { mode: "boolean" }).notNull().default(false),
  defaultBranch: text("default_branch").notNull().default("main"),
  flowConfigJson: text("flow_config_json").notNull(),
  hindsightBankId: text("hindsight_bank_id").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const ingestSessions = sqliteTable("ingest_sessions", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  status: text("status").notNull().default("active"), // active | approved | archived
  messagesJson: text("messages_json").notNull().default("[]"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  parentTaskId: text("parent_task_id"),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  acceptanceCriteria: text("acceptance_criteria").notNull().default(""),
  specialty: text("specialty").notNull().default("fullstack"),
  priority: text("priority").notNull().default("medium"),
  status: text("status").notNull().default("queued"),
  branchName: text("branch_name"),
  worktreePath: text("worktree_path"),
  retryCount: integer("retry_count").notNull().default(0),
  githubIssueNumber: integer("github_issue_number"),
  githubPrNumber: integer("github_pr_number"),
  githubPrUrl: text("github_pr_url"),
  lastReviewSummary: text("last_review_summary"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const taskRuns = sqliteTable("task_runs", {
  id: text("id").primaryKey(),
  taskId: text("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  stageRole: text("stage_role").notNull(),
  specialty: text("specialty"),
  templateId: text("template_id"),
  providerId: text("provider_id"),
  model: text("model"),
  status: text("status").notNull().default("running"), // running | completed | failed
  verdict: text("verdict"), // approve | request_changes | escalate_human | null
  summary: text("summary").notNull().default(""),
  rawOutput: text("raw_output").notNull().default(""),
  diffSnapshot: text("diff_snapshot").notNull().default(""),
  containerId: text("container_id"),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
});

export const taskComments = sqliteTable("task_comments", {
  id: text("id").primaryKey(),
  taskId: text("task_id")
    .notNull()
    .references(() => tasks.id, { onDelete: "cascade" }),
  authorType: text("author_type").notNull(), // human | agent | system
  authorName: text("author_name").notNull(),
  stageRole: text("stage_role"),
  body: text("body").notNull(),
  githubCommentId: integer("github_comment_id"),
  createdAt: text("created_at").notNull(),
});
