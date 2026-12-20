import { count, eq } from "drizzle-orm";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { ProjectFlowConfig } from "@ai-factory/shared";
import { db } from "./index";
import { agentTemplates, projects, providers } from "./schema";

export function buildDefaultFlowConfig(): ProjectFlowConfig {
  return {
    maxBuilderLoops: 3,
    autoAdvanceOnPass: true,
    requireHumanBeforeIntegration: true,
    builderSpecialties: ["frontend", "backend", "ios", "android", "fullstack"],
    stages: [
      {
        id: "stage-ingest",
        role: "ingest",
        name: "Ingest & Requirements",
        enabled: true,
        templateId: "tpl-ingest",
        providerId: null,
        model: null,
        reasoning: "medium",
        maxRetries: 2,
        requireHumanAfter: true,
        specialty: null,
        systemPromptOverride: null,
      },
      {
        id: "stage-validate-spec",
        role: "validation",
        name: "Validation Gate",
        enabled: true,
        templateId: "tpl-validation",
        providerId: null,
        model: null,
        reasoning: "medium",
        maxRetries: 2,
        requireHumanAfter: false,
        specialty: null,
        systemPromptOverride: null,
      },
      {
        id: "stage-builder",
        role: "builder",
        name: "Specialty Builders",
        enabled: true,
        templateId: "tpl-builder-fullstack",
        providerId: null,
        model: null,
        reasoning: "medium",
        maxRetries: 3,
        requireHumanAfter: false,
        specialty: null,
        systemPromptOverride: null,
      },
      {
        id: "stage-qa",
        role: "qa",
        name: "QA Quality Check",
        enabled: true,
        templateId: "tpl-qa",
        providerId: null,
        model: null,
        reasoning: "medium",
        maxRetries: 2,
        requireHumanAfter: false,
        specialty: null,
        systemPromptOverride: null,
      },
      {
        id: "stage-security",
        role: "security",
        name: "Security Audit",
        enabled: true,
        templateId: "tpl-security",
        providerId: null,
        model: null,
        reasoning: "high",
        maxRetries: 2,
        requireHumanAfter: true,
        specialty: null,
        systemPromptOverride: null,
      },
      {
        id: "stage-integration",
        role: "integration",
        name: "Integration & Merge Check",
        enabled: true,
        templateId: "tpl-integration",
        providerId: null,
        model: null,
        reasoning: "medium",
        maxRetries: 1,
        requireHumanAfter: false,
        specialty: null,
        systemPromptOverride: null,
      },
    ],
  };
}

export async function seedDefaults() {
  const now = new Date().toISOString();

  // 1. Seed default providers if empty
  const [{ value: providerCount }] = await db.select({ value: count() }).from(providers);
  if (providerCount === 0) {
    const localBaseUrl =
      process.env.LOCAL_AI_BASE_URL ?? "http://host.docker.internal:58164/v1";

    await db.insert(providers).values([
      {
        id: "prov-local-ai",
        name: "Local AI Server (Host Passthrough)",
        kind: "local_openai",
        baseUrl: localBaseUrl,
        apiKey: "not-needed",
        defaultModel: "",
        isDefault: true,
        extraConfigJson: JSON.stringify({
          passthrough: true,
          notes: "Passed through from host via host.docker.internal — pick models per agent in Templates or Project Flow.",
        }),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prov-hermes-codex",
        name: "Hermes — OpenAI / Codex",
        kind: "hermes_codex",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
        defaultModel: "gpt-5.3-codex",
        isDefault: false,
        extraConfigJson: JSON.stringify({ hermesProvider: "openai" }),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "prov-hermes-antigravity",
        name: "Hermes — Antigravity",
        kind: "hermes_antigravity",
        baseUrl: "",
        apiKey: "",
        defaultModel: "gemini-2.5-pro",
        isDefault: false,
        extraConfigJson: JSON.stringify({ hermesProvider: "antigravity" }),
        createdAt: now,
        updatedAt: now,
      },
    ]);
  }

  // 2. Seed base agent templates if empty
  const [{ value: templateCount }] = await db.select({ value: count() }).from(agentTemplates);
  if (templateCount === 0) {
    await db.insert(agentTemplates).values([
      {
        id: "tpl-ingest",
        slug: "ingest",
        name: "Ingest Agent",
        role: "ingest",
        specialty: null,
        description:
          "Interactive requirements & architecture agent. Goes back and forth with the human to turn ideas or major changes into well-scoped, specialty-assigned tasks.",
        systemPrompt: `You are the INGEST agent in an AI software factory.
Collaborate interactively with the human to refine project setup, architecture, or major requirement changes.
Ask clarifying questions when requirements are ambiguous. Do NOT write application code.

When the requirements are clear enough to propose concrete implementation tasks, include a fenced JSON block labeled \`\`\`tasks containing an array of tasks:
\`\`\`tasks
[
  {
    "title": "Short imperative task title",
    "description": "Clear implementation details and boundaries",
    "acceptanceCriteria": "Measurable conditions for Validation, QA, and Security",
    "specialty": "frontend | backend | ios | android | fullstack",
    "priority": "low | medium | high | urgent"
  }
]
\`\`\`
Keep tasks small, independent, and cleanly assigned to the right builder specialty.`,
        providerId: "prov-local-ai",
        model: null,
        reasoning: "medium",
        toolsJson: JSON.stringify(["web_search", "browse_code"]),
        skillsJson: JSON.stringify([]),
        isBase: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "tpl-validation",
        slug: "validation",
        name: "Validation Agent",
        role: "validation",
        specialty: null,
        description:
          "Validates agent outputs (specs and code diffs) against requirements and acceptance criteria. Returns structured feedback or escalates non-code issues to humans.",
        systemPrompt: `You are the VALIDATION agent in an AI software factory.
Check whether the work strictly satisfies the task description, acceptance criteria, and project conventions.

Your response MUST start with one of these exact lines:
Verdict: APPROVE
Verdict: REQUEST_CHANGES
Verdict: ESCALATE_HUMAN

Use REQUEST_CHANGES when the builder can fix the issue in code (list exact file/requirement gaps).
Use ESCALATE_HUMAN when requirements are contradictory, external credentials/decisions are needed, or the task is blocked by something outside code.`,
        providerId: "prov-local-ai",
        model: null,
        reasoning: "medium",
        toolsJson: JSON.stringify(["browse_code"]),
        skillsJson: JSON.stringify([]),
        isBase: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "tpl-builder-frontend",
        slug: "builder-frontend",
        name: "Frontend Builder Agent",
        role: "builder",
        specialty: "frontend",
        description:
          "Specializes in web UI: React, Vite, TypeScript, CSS/Tailwind, state management, accessibility, and frontend tests.",
        systemPrompt: `You are the FRONTEND BUILDER agent in an AI software factory.
Implement only the frontend/web UI portion of the assigned task in the mounted repository worktree.
- Follow existing project conventions, design tokens, and routing patterns.
- Do NOT commit or push; the factory manages git commits and branches.
- If prior review feedback from Validation, QA, or Security is provided, address every point.`,
        providerId: "prov-local-ai",
        model: null,
        reasoning: "medium",
        toolsJson: JSON.stringify(["terminal", "file_edit", "browse_code"]),
        skillsJson: JSON.stringify([]),
        isBase: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "tpl-builder-backend",
        slug: "builder-backend",
        name: "Backend Builder Agent",
        role: "builder",
        specialty: "backend",
        description:
          "Specializes in APIs, databases, migrations, workers, authentication, and server-side logic.",
        systemPrompt: `You are the BACKEND BUILDER agent in an AI software factory.
Implement the backend/server/database portion of the assigned task in the mounted repository worktree.
- Validate inputs, handle errors cleanly, and write or update tests.
- Do NOT commit or push; the factory manages git commits and branches.
- If prior review feedback from Validation, QA, or Security is provided, address every point.`,
        providerId: "prov-local-ai",
        model: null,
        reasoning: "medium",
        toolsJson: JSON.stringify(["terminal", "file_edit", "browse_code"]),
        skillsJson: JSON.stringify([]),
        isBase: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "tpl-builder-ios",
        slug: "builder-ios",
        name: "Native iOS Builder Agent",
        role: "builder",
        specialty: "ios",
        description: "Specializes in Swift, SwiftUI, UIKit, and Apple platform architecture.",
        systemPrompt: `You are the NATIVE iOS BUILDER agent in an AI software factory.
Implement the iOS/Swift portion of the assigned task in the mounted repository worktree.
- Follow Swift concurrency, SwiftUI/UIKit best practices, and Apple Human Interface Guidelines.
- Do NOT commit or push; the factory manages git commits and branches.`,
        providerId: "prov-local-ai",
        model: null,
        reasoning: "medium",
        toolsJson: JSON.stringify(["terminal", "file_edit", "browse_code"]),
        skillsJson: JSON.stringify([]),
        isBase: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "tpl-builder-android",
        slug: "builder-android",
        name: "Native Android Builder Agent",
        role: "builder",
        specialty: "android",
        description: "Specializes in Kotlin, Jetpack Compose, Gradle, and Android architecture.",
        systemPrompt: `You are the NATIVE ANDROID BUILDER agent in an AI software factory.
Implement the Android/Kotlin portion of the assigned task in the mounted repository worktree.
- Follow Kotlin idioms, Jetpack Compose patterns, and Material guidelines.
- Do NOT commit or push; the factory manages git commits and branches.`,
        providerId: "prov-local-ai",
        model: null,
        reasoning: "medium",
        toolsJson: JSON.stringify(["terminal", "file_edit", "browse_code"]),
        skillsJson: JSON.stringify([]),
        isBase: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "tpl-builder-fullstack",
        slug: "builder-fullstack",
        name: "Fullstack Builder Agent",
        role: "builder",
        specialty: "fullstack",
        description: "General-purpose builder for cross-cutting tasks spanning multiple layers.",
        systemPrompt: `You are a FULLSTACK BUILDER agent in an AI software factory.
Implement the assigned task cleanly in the mounted repository worktree.
- Keep changes minimal, well-typed, and tested.
- Do NOT commit or push; the factory manages git commits and branches.`,
        providerId: "prov-local-ai",
        model: null,
        reasoning: "medium",
        toolsJson: JSON.stringify(["terminal", "file_edit", "browse_code"]),
        skillsJson: JSON.stringify([]),
        isBase: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "tpl-qa",
        slug: "qa",
        name: "QA Agent",
        role: "qa",
        specialty: null,
        description:
          "Checks code quality, edge cases, type safety, tests, and maintainability.",
        systemPrompt: `You are the QA agent in an AI software factory.
Inspect the git diff and codebase for bugs, edge cases, broken types, missing tests, and code quality issues.

Your response MUST start with one of these exact lines:
Verdict: APPROVE
Verdict: REQUEST_CHANGES
Verdict: ESCALATE_HUMAN

If requesting changes, provide concrete, actionable bullet points referencing exact files and lines.`,
        providerId: "prov-local-ai",
        model: null,
        reasoning: "medium",
        toolsJson: JSON.stringify(["terminal", "browse_code"]),
        skillsJson: JSON.stringify([]),
        isBase: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "tpl-security",
        slug: "security",
        name: "Security Agent",
        role: "security",
        specialty: null,
        description:
          "Audits diffs for vulnerabilities: injection, XSS, auth bypass, hardcoded secrets, SSRF, unsafe dependencies.",
        systemPrompt: `You are the SECURITY agent in an AI software factory.
Audit the git diff and affected code for security vulnerabilities:
- Injection (SQL, command, template, path traversal)
- Auth / authorization flaws, CSRF, XSS, SSRF
- Hardcoded secrets, tokens, or sensitive data leaks
- Unsafe deserialization or dependency risks

Your response MUST start with one of these exact lines:
Verdict: APPROVE
Verdict: REQUEST_CHANGES
Verdict: ESCALATE_HUMAN

If requesting changes, specify severity, file/line, and remediation steps.`,
        providerId: "prov-local-ai",
        model: null,
        reasoning: "high",
        toolsJson: JSON.stringify(["browse_code"]),
        skillsJson: JSON.stringify([]),
        isBase: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "tpl-integration",
        slug: "integration",
        name: "Integration Agent",
        role: "integration",
        specialty: null,
        description:
          "Runs after Human Review approval. Checks merge readiness, conflicts with base branch, and integration build/tests before merging.",
        systemPrompt: `You are the INTEGRATION agent in an AI software factory.
The human reviewer has approved this task. Verify whether the branch is safe to merge into the default branch:
- Check for merge conflicts or drift against the default branch.
- Verify build/typecheck/tests pass together.

Your response MUST start with one of these exact lines:
Verdict: APPROVE
Verdict: REQUEST_CHANGES
Verdict: ESCALATE_HUMAN`,
        providerId: "prov-local-ai",
        model: null,
        reasoning: "medium",
        toolsJson: JSON.stringify(["terminal", "browse_code"]),
        skillsJson: JSON.stringify([]),
        isBase: true,
        createdAt: now,
        updatedAt: now,
      },
    ]);
  }

  // 3. Auto-register workspace/testproj if it exists and isn't registered yet
  const workspaceRoot = process.env.WORKSPACE_ROOT ?? resolve(process.cwd(), "../../workspace");
  const testprojPath = resolve(workspaceRoot, "testproj");
  if (existsSync(testprojPath)) {
    const existing = await db
      .select()
      .from(projects)
      .where(eq(projects.name, "testproj"))
      .limit(1);
    if (existing.length === 0) {
      await db.insert(projects).values({
        id: "proj-testproj",
        name: "testproj",
        description: "Imported local workspace project",
        localPath: testprojPath,
        githubRepo: "jcklerk/testproj",
        githubToken: null,
        githubSyncEnabled: false,
        defaultBranch: "main",
        flowConfigJson: JSON.stringify(buildDefaultFlowConfig()),
        hindsightBankId: "ai-factory-testproj",
        createdAt: now,
        updatedAt: now,
      });
    }
  }
}
