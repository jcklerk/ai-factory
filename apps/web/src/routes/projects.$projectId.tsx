import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { TASK_STATUS_LABELS, type ProjectFlowConfig, type ProposedTask, type TaskStatus } from "@ai-factory/shared";
import {
  ArrowLeft,
  Brain,
  Check,
  GitBranch,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { ReviewWorkspace } from "@/components/ReviewWorkspace";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, type ProjectItem, type TaskItem } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/projects/$projectId")({
  component: ProjectWorkspacePage,
});

type TabKey = "board" | "ingest" | "flow" | "memory" | "github";

function statusVariant(status: TaskStatus) {
  if (status === "done") return "success" as const;
  if (status === "human_review" || status === "changes_requested") return "warning" as const;
  if (status === "blocked") return "destructive" as const;
  if (["building", "validating_code", "qa_review", "security_review", "integrating"].includes(status)) {
    return "default" as const;
  }
  return "secondary" as const;
}

function ProjectWorkspacePage() {
  const { projectId } = Route.useParams();
  const [tab, setTab] = useState<TabKey>("board");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const { data: project, isLoading } = useQuery({
    queryKey: ["project", projectId],
    queryFn: () => api.getProject(projectId),
  });

  if (isLoading || !project) {
    return <div className="text-sm text-muted-foreground">Loading project...</div>;
  }

  const tabs: Array<{ id: TabKey; label: string; icon: typeof Sparkles }> = [
    { id: "board", label: "Task Board", icon: GitBranch },
    { id: "ingest", label: "Ingest Agent", icon: MessageSquare },
    { id: "flow", label: "Editable Flow", icon: Settings2 },
    { id: "memory", label: "Hindsight Memory", icon: Brain },
    { id: "github", label: "GitHub Sync", icon: RefreshCw },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link to="/" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Projects
          </Link>
          <h1 className="text-2xl font-bold tracking-tight">{project.name}</h1>
          <p className="text-xs text-muted-foreground">{project.localPath}</p>
        </div>
        <div className="flex flex-wrap gap-1 rounded-lg border bg-card p-1">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                  tab === t.id
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {tab === "board" && (
        <BoardTab
          project={project}
          selectedTaskId={selectedTaskId}
          onSelectTask={setSelectedTaskId}
        />
      )}
      {tab === "ingest" && <IngestTab project={project} onTasksCreated={() => setTab("board")} />}
      {tab === "flow" && <FlowEditorTab project={project} />}
      {tab === "memory" && <MemoryTab project={project} />}
      {tab === "github" && <GitHubTab project={project} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 1: Local-First Task Board + Task Detail Inspector
// ---------------------------------------------------------------------------
function BoardTab({
  project,
  selectedTaskId,
  onSelectTask,
}: {
  project: ProjectItem;
  selectedTaskId: string | null;
  onSelectTask: (id: string | null) => void;
}) {
  const qc = useQueryClient();
  const { data: tasks = [] } = useQuery({
    queryKey: ["tasks", project.id],
    queryFn: () => api.listProjectTasks(project.id),
  });

  const { data: selectedTask } = useQuery({
    queryKey: ["task", selectedTaskId],
    queryFn: () => api.getTask(selectedTaskId!),
    enabled: Boolean(selectedTaskId),
  });

  const [showNew, setShowNew] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [criteria, setCriteria] = useState("");
  const [specialty, setSpecialty] = useState(project.flowConfig.builderSpecialties[0] ?? "fullstack");
  const [reviewComment, setReviewComment] = useState("");

  const createTask = useMutation({
    mutationFn: () =>
      api.createTask(project.id, {
        title,
        description,
        acceptanceCriteria: criteria,
        specialty,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["tasks", project.id] });
      setTitle("");
      setDescription("");
      setCriteria("");
      setShowNew(false);
    },
  });

  const runTask = useMutation({
    mutationFn: (id: string) => api.runTask(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["tasks", project.id] });
      if (selectedTaskId) void qc.invalidateQueries({ queryKey: ["task", selectedTaskId] });
    },
  });

  const reviewMutation = useMutation({
    mutationFn: (payload: {
      id: string;
      decision: "approve" | "request_changes" | "send_to_ingest" | "block";
      comment: string;
    }) => api.humanReviewTask(payload.id, { decision: payload.decision, comment: payload.comment }),
    onSuccess: () => {
      setReviewComment("");
      void qc.invalidateQueries({ queryKey: ["tasks", project.id] });
      if (selectedTaskId) void qc.invalidateQueries({ queryKey: ["task", selectedTaskId] });
    },
  });

  const deleteTask = useMutation({
    mutationFn: (id: string) => api.deleteTask(id),
    onSuccess: () => {
      onSelectTask(null);
      void qc.invalidateQueries({ queryKey: ["tasks", project.id] });
    },
  });

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className={cn("space-y-4", selectedTaskId ? "lg:col-span-6" : "lg:col-span-12")}>
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium text-muted-foreground">
            {tasks.length} local task{tasks.length === 1 ? "" : "s"}
          </div>
          <Button size="sm" onClick={() => setShowNew((v) => !v)}>
            <Plus className="h-4 w-4" /> New Task
          </Button>
        </div>

        {showNew && (
          <Card>
            <CardContent className="space-y-3 pt-5">
              <Input placeholder="Task title" value={title} onChange={(e) => setTitle(e.target.value)} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Select value={specialty} onChange={(e) => setSpecialty(e.target.value)}>
                  {project.flowConfig.builderSpecialties.map((s) => (
                    <option key={s} value={s}>
                      Builder: {s}
                    </option>
                  ))}
                </Select>
              </div>
              <Textarea
                placeholder="Implementation details..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <Textarea
                placeholder="Acceptance criteria (used by Validation, QA, Security)..."
                value={criteria}
                onChange={(e) => setCriteria(e.target.value)}
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setShowNew(false)}>
                  Cancel
                </Button>
                <Button size="sm" disabled={!title.trim()} onClick={() => createTask.mutate()}>
                  Create Task
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        <div className="space-y-2.5">
          {tasks.map((task: TaskItem) => (
            <Card
              key={task.id}
              onClick={() => onSelectTask(task.id)}
              className={cn(
                "cursor-pointer transition-colors hover:border-primary/50",
                selectedTaskId === task.id && "border-primary",
              )}
            >
              <CardContent className="flex items-center justify-between gap-4 py-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium truncate">{task.title}</span>
                    <Badge variant={statusVariant(task.status)}>
                      {TASK_STATUS_LABELS[task.status] ?? task.status}
                    </Badge>
                    <Badge variant="outline">{task.specialty}</Badge>
                    {task.githubIssueNumber && (
                      <Badge variant="secondary">#{task.githubIssueNumber}</Badge>
                    )}
                  </div>
                  {task.lastReviewSummary && (
                    <p className="line-clamp-1 text-xs text-muted-foreground">
                      {task.lastReviewSummary}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {["queued", "draft", "changes_requested"].includes(task.status) && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={(e) => {
                        e.stopPropagation();
                        runTask.mutate(task.id);
                      }}
                    >
                      <Play className="h-3.5 w-3.5" /> Run
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
          {tasks.length === 0 && (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                No tasks yet. Create one manually or use the <strong>Ingest Agent</strong> tab to break down an idea interactively.
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {selectedTaskId && selectedTask && (
        <div className="space-y-4 lg:col-span-6">
          <Card>
            <CardHeader>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle>{selectedTask.title}</CardTitle>
                  <CardDescription className="mt-1 flex flex-wrap items-center gap-2">
                    <Badge variant={statusVariant(selectedTask.status)}>
                      {TASK_STATUS_LABELS[selectedTask.status]}
                    </Badge>
                    <Badge variant="outline">Specialty: {selectedTask.specialty}</Badge>
                    {selectedTask.branchName && (
                      <span className="font-mono text-xs">{selectedTask.branchName}</span>
                    )}
                    <span className="text-xs">Retries: {selectedTask.retryCount}</span>
                  </CardDescription>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" onClick={() => runTask.mutate(selectedTask.id)}>
                    <Play className="h-3.5 w-3.5" /> Run Pipeline
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => deleteTask.mutate(selectedTask.id)}
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {selectedTask.description && (
                <div className="text-sm whitespace-pre-wrap">{selectedTask.description}</div>
              )}
              {selectedTask.acceptanceCriteria && (
                <div className="rounded-md bg-muted/40 p-3 text-xs">
                  <div className="mb-1 font-semibold uppercase text-muted-foreground">
                    Acceptance Criteria
                  </div>
                  <div className="whitespace-pre-wrap">{selectedTask.acceptanceCriteria}</div>
                </div>
              )}

              {/* Visual Pipeline Flow Diagram + Changed Files + Code Diff */}
              <ReviewWorkspace task={selectedTask} />

              {/* Human Review Checkpoint Box */}
              {selectedTask.status === "human_review" && (
                <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-400">
                    <ShieldAlert className="h-4 w-4" /> Human Review Checkpoint
                  </div>
                  <Textarea
                    placeholder="Add review notes (optional for approve, recommended for changes)..."
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        reviewMutation.mutate({
                          id: selectedTask.id,
                          decision: "approve",
                          comment: reviewComment,
                        })
                      }
                    >
                      <Check className="h-3.5 w-3.5" /> Approve → Integration Agent
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        reviewMutation.mutate({
                          id: selectedTask.id,
                          decision: "request_changes",
                          comment: reviewComment,
                        })
                      }
                    >
                      Send Back to Builder
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        reviewMutation.mutate({
                          id: selectedTask.id,
                          decision: "send_to_ingest",
                          comment: reviewComment,
                        })
                      }
                    >
                      Return to Ingest
                    </Button>
                  </div>
                </div>
              )}

              {/* Agent Runs */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase text-muted-foreground">
                  Agent Runs ({selectedTask.runs.length})
                </h4>
                {selectedTask.runs.map((run) => (
                  <div key={run.id} className="rounded-md border bg-background/60 p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase">
                        {run.stageRole}
                        {run.specialty ? ` (${run.specialty})` : ""}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {run.model && <Badge variant="outline">{run.model}</Badge>}
                        <Badge
                          variant={
                            run.verdict === "approve"
                              ? "success"
                              : run.verdict === "request_changes"
                                ? "warning"
                                : run.status === "failed"
                                  ? "destructive"
                                  : "secondary"
                          }
                        >
                          {run.verdict ?? run.status}
                        </Badge>
                      </div>
                    </div>
                    {run.summary && (
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 font-mono text-[11px]">
                        {run.summary}
                      </pre>
                    )}
                    {run.diffSnapshot && (
                      <details>
                        <summary className="cursor-pointer text-primary">View Git Diff</summary>
                        <pre className="mt-1 max-h-60 overflow-auto rounded bg-black/50 p-2 font-mono text-[11px]">
                          {run.diffSnapshot}
                        </pre>
                      </details>
                    )}
                  </div>
                ))}
              </div>

              {/* Activity / Review Comments */}
              <div className="space-y-2">
                <h4 className="text-xs font-semibold uppercase text-muted-foreground">
                  Review Thread ({selectedTask.comments.length})
                </h4>
                <div className="max-h-64 space-y-2 overflow-auto">
                  {selectedTask.comments.map((c) => (
                    <div key={c.id} className="rounded-md border p-2.5 text-xs">
                      <div className="mb-1 flex items-center justify-between text-muted-foreground">
                        <span className="font-medium text-foreground">{c.authorName}</span>
                        <span>{new Date(c.createdAt).toLocaleTimeString()}</span>
                      </div>
                      <div className="whitespace-pre-wrap">{c.body}</div>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 2: Interactive Ingest Agent (Human <-> Ingest Chat)
// ---------------------------------------------------------------------------
function IngestTab({
  project,
  onTasksCreated,
}: {
  project: ProjectItem;
  onTasksCreated: () => void;
}) {
  const qc = useQueryClient();
  const { data: sessions = [] } = useQuery({
    queryKey: ["ingest", project.id],
    queryFn: () => api.listIngestSessions(project.id),
  });

  const [activeId, setActiveId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [newTitle, setNewTitle] = useState("");

  useEffect(() => {
    if (!activeId && sessions.length > 0) setActiveId(sessions[0].id);
  }, [activeId, sessions]);

  const activeSession = sessions.find((s) => s.id === activeId);

  const createSession = useMutation({
    mutationFn: () => api.createIngestSession(project.id, newTitle || "New Feature / Setup"),
    onSuccess: (created) => {
      setNewTitle("");
      setActiveId(created.id);
      void qc.invalidateQueries({ queryKey: ["ingest", project.id] });
    },
  });

  const sendMessage = useMutation({
    mutationFn: () => api.sendIngestMessage(activeId!, input),
    onSuccess: () => {
      setInput("");
      void qc.invalidateQueries({ queryKey: ["ingest", project.id] });
    },
  });

  const approveTasks = useMutation({
    mutationFn: (proposed: ProposedTask[]) => api.approveIngestTasks(activeId!, proposed),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["tasks", project.id] });
      void qc.invalidateQueries({ queryKey: ["ingest", project.id] });
      onTasksCreated();
    },
  });

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <Card className="lg:col-span-4">
        <CardHeader>
          <CardTitle className="text-base">Ingest Sessions</CardTitle>
          <CardDescription>Go back and forth with the Ingest Agent to turn ideas into tasks.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input
              placeholder="Session title..."
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
            />
            <Button size="sm" onClick={() => createSession.mutate()}>
              <Plus className="h-4 w-4" />
            </Button>
          </div>
          <div className="space-y-1.5">
            {sessions.map((s) => (
              <button
                key={s.id}
                onClick={() => setActiveId(s.id)}
                className={cn(
                  "flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-xs cursor-pointer",
                  activeId === s.id ? "border-primary bg-primary/10" : "hover:bg-accent",
                )}
              >
                <span className="truncate font-medium">{s.title}</span>
                <Badge variant={s.status === "approved" ? "success" : "secondary"}>{s.status}</Badge>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="flex flex-col lg:col-span-8">
        <CardHeader>
          <CardTitle className="text-base">
            {activeSession ? activeSession.title : "Start or select an Ingest session"}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col space-y-4">
          <div className="min-h-[340px] max-h-[520px] flex-1 space-y-3 overflow-auto rounded-lg border bg-background/50 p-4">
            {!activeSession ? (
              <div className="py-12 text-center text-sm text-muted-foreground">
                Create a session on the left to collaborate with the Ingest Agent.
              </div>
            ) : activeSession.messages.length === 0 ? (
              <div className="py-12 text-center text-sm text-muted-foreground">
                Describe your project setup or big requirement change below.
              </div>
            ) : (
              activeSession.messages.map((m) => (
                <div
                  key={m.id}
                  className={cn(
                    "rounded-lg p-3 text-sm",
                    m.role === "human"
                      ? "ml-10 bg-primary/15 text-foreground"
                      : "mr-10 border bg-card",
                  )}
                >
                  <div className="mb-1 text-[11px] font-semibold uppercase text-muted-foreground">
                    {m.role === "human" ? "You" : "Ingest Agent"}
                  </div>
                  <div className="whitespace-pre-wrap">{m.content}</div>
                  {m.proposedTasks && m.proposedTasks.length > 0 && (
                    <div className="mt-3 space-y-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-emerald-400">
                          Proposed Tasks ({m.proposedTasks.length})
                        </span>
                        <Button
                          size="sm"
                          onClick={() => approveTasks.mutate(m.proposedTasks!)}
                        >
                          <Check className="h-3.5 w-3.5" /> Approve & Push to Board
                        </Button>
                      </div>
                      {m.proposedTasks.map((pt, idx) => (
                        <div key={idx} className="rounded bg-background/70 p-2 text-xs">
                          <div className="flex items-center gap-2 font-medium">
                            <span>{pt.title}</span>
                            <Badge variant="outline">{pt.specialty}</Badge>
                            <Badge variant="secondary">{pt.priority}</Badge>
                          </div>
                          <p className="mt-1 text-muted-foreground">{pt.description}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {activeSession && (
            <div className="flex gap-2">
              <Textarea
                className="min-h-[44px]"
                placeholder="Reply to Ingest Agent (e.g. 'Build an iOS & web dashboard for tracking workouts...')"
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
              <Button
                disabled={!input.trim() || sendMessage.isPending}
                onClick={() => sendMessage.mutate()}
              >
                <Send className="h-4 w-4" />
              </Button>
            </div>
          )}
          {sendMessage.error && (
            <p className="text-xs text-red-400">{sendMessage.error.message}</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 3: Per-Project Editable Flow
// ---------------------------------------------------------------------------
function FlowEditorTab({ project }: { project: ProjectItem }) {
  const qc = useQueryClient();
  const { data: providers = [] } = useQuery({ queryKey: ["providers"], queryFn: api.listProviders });
  const { data: templates = [] } = useQuery({ queryKey: ["templates"], queryFn: api.listTemplates });
  const defaultProviderId = providers.find((p) => p.isDefault)?.id || providers[0]?.id;
  const { data: defaultProviderModels } = useQuery({
    queryKey: ["provider-models", defaultProviderId],
    queryFn: () => api.listProviderModels(defaultProviderId!),
    enabled: Boolean(defaultProviderId),
  });

  const [flow, setFlow] = useState<ProjectFlowConfig>(project.flowConfig);
  const [newSpecialty, setNewSpecialty] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);

  const saveFlow = useMutation({
    mutationFn: () => api.saveProjectFlow(project.id, flow),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["project", project.id] });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    },
  });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Pipeline Controls & Builder Specialties</CardTitle>
              <CardDescription>
                Customize checkpoints, retry loops, and specialty builder routing for {project.name}.
              </CardDescription>
            </div>
            <Button onClick={() => saveFlow.mutate()}>
              {savedNotice ? "Saved!" : "Save Project Flow"}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">Max Builder Retry Loops</label>
              <Input
                type="number"
                min={1}
                max={10}
                value={flow.maxBuilderLoops}
                onChange={(e) =>
                  setFlow({ ...flow, maxBuilderLoops: Number(e.target.value) || 3 })
                }
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <span className="text-xs font-medium">Human Review Before Integration</span>
              <Switch
                checked={flow.requireHumanBeforeIntegration}
                onCheckedChange={(v) => setFlow({ ...flow, requireHumanBeforeIntegration: v })}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <span className="text-xs font-medium">Auto-Advance on Pass</span>
              <Switch
                checked={flow.autoAdvanceOnPass}
                onCheckedChange={(v) => setFlow({ ...flow, autoAdvanceOnPass: v })}
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium">Enabled Builder Specialties</label>
            <div className="flex flex-wrap items-center gap-2">
              {flow.builderSpecialties.map((spec) => (
                <Badge key={spec} variant="secondary" className="gap-1.5 py-1">
                  {spec}
                  <button
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                    onClick={() =>
                      setFlow({
                        ...flow,
                        builderSpecialties: flow.builderSpecialties.filter((s) => s !== spec),
                      })
                    }
                  >
                    ×
                  </button>
                </Badge>
              ))}
              <div className="flex items-center gap-1.5">
                <Input
                  className="h-7 w-36 text-xs"
                  placeholder="Add specialty..."
                  value={newSpecialty}
                  onChange={(e) => setNewSpecialty(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const clean = newSpecialty.trim().toLowerCase();
                    if (clean && !flow.builderSpecialties.includes(clean)) {
                      setFlow({ ...flow, builderSpecialties: [...flow.builderSpecialties, clean] });
                      setNewSpecialty("");
                    }
                  }}
                >
                  Add
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-3">
        {flow.stages.map((stage, idx) => (
          <Card key={stage.id}>
            <CardContent className="grid gap-4 py-4 md:grid-cols-12 md:items-center">
              <div className="flex items-center gap-3 md:col-span-3">
                <Switch
                  checked={stage.enabled}
                  onCheckedChange={(checked) => {
                    const next = [...flow.stages];
                    next[idx] = { ...stage, enabled: checked };
                    setFlow({ ...flow, stages: next });
                  }}
                />
                <div>
                  <div className="text-sm font-semibold">{stage.name}</div>
                  <div className="text-xs uppercase text-muted-foreground">{stage.role}</div>
                </div>
              </div>

              <div className="md:col-span-3">
                <label className="text-[11px] text-muted-foreground">Agent Template</label>
                <Select
                  value={stage.templateId ?? ""}
                  onChange={(e) => {
                    const next = [...flow.stages];
                    next[idx] = { ...stage, templateId: e.target.value || null };
                    setFlow({ ...flow, stages: next });
                  }}
                >
                  <option value="">Role default</option>
                  {templates
                    .filter((t) => t.role === stage.role)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </Select>
              </div>

              <div className="md:col-span-3">
                <label className="text-[11px] text-muted-foreground">AI Provider Override</label>
                <Select
                  value={stage.providerId ?? ""}
                  onChange={(e) => {
                    const next = [...flow.stages];
                    next[idx] = { ...stage, providerId: e.target.value || null };
                    setFlow({ ...flow, stages: next });
                  }}
                >
                  <option value="">Default Provider</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="md:col-span-3">
                <label className="text-[11px] text-muted-foreground">Model (per stage)</label>
                <Input
                  list="flow-discovered-models"
                  placeholder="e.g. qwen3-coder, qwen4, Muse-Glimmer-1.5-30B"
                  value={stage.model ?? ""}
                  onChange={(e) => {
                    const next = [...flow.stages];
                    next[idx] = { ...stage, model: e.target.value || null };
                    setFlow({ ...flow, stages: next });
                  }}
                />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <datalist id="flow-discovered-models">
        {(defaultProviderModels?.models ?? []).map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 4: Hindsight Memory Inspector
// ---------------------------------------------------------------------------
function MemoryTab({ project }: { project: ProjectItem }) {
  const qc = useQueryClient();
  const [query, setQuery] = useState("architecture decisions tasks reviews");
  const [newFact, setNewFact] = useState("");

  const { data, isFetching, refetch } = useQuery({
    queryKey: ["memory", project.id, query],
    queryFn: () => api.getProjectMemory(project.id, query),
  });

  const addFact = useMutation({
    mutationFn: () => api.addProjectMemory(project.id, newFact),
    onSuccess: () => {
      setNewFact("");
      void qc.invalidateQueries({ queryKey: ["memory", project.id] });
    },
  });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Hindsight Agent Memory</CardTitle>
              <CardDescription>
                Memory bank: <code className="text-foreground">{project.hindsightBankId}</code>
              </CardDescription>
            </div>
            <Badge variant={data?.health.ok ? "success" : "warning"}>
              {data?.health.ok ? `Connected (${data.health.url})` : "Hindsight Offline"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-2">
            <Input
              placeholder="Recall query..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button variant="secondary" onClick={() => void refetch()} disabled={isFetching}>
              Recall
            </Button>
          </div>

          <div className="space-y-2">
            {(data?.memories ?? []).map((m, i) => (
              <div key={m.id ?? i} className="rounded-md border bg-background/50 p-3 text-xs">
                {m.context && <Badge variant="outline" className="mb-1">{m.context}</Badge>}
                <div>{m.text}</div>
              </div>
            ))}
            {data && data.memories.length === 0 && (
              <p className="text-xs text-muted-foreground">No memories recalled for this query yet.</p>
            )}
          </div>

          <div className="border-t pt-4 space-y-2">
            <label className="text-xs font-medium">Retain New Fact / Architecture Decision</label>
            <div className="flex gap-2">
              <Input
                placeholder="e.g. All API endpoints must validate JWTs with RS256..."
                value={newFact}
                onChange={(e) => setNewFact(e.target.value)}
              />
              <Button disabled={!newFact.trim()} onClick={() => addFact.mutate()}>
                Retain
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab 5: GitHub Issue Board Sync
// ---------------------------------------------------------------------------
function GitHubTab({ project }: { project: ProjectItem }) {
  const qc = useQueryClient();
  const [repo, setRepo] = useState(project.githubRepo ?? "");
  const [token, setToken] = useState("");
  const [enabled, setEnabled] = useState(project.githubSyncEnabled);
  const [syncResult, setSyncResult] = useState<string | null>(null);

  const saveSettings = useMutation({
    mutationFn: () =>
      api.updateProject(project.id, {
        githubRepo: repo.trim() || null,
        githubToken: token.trim() || undefined,
        githubSyncEnabled: enabled,
      }),
    onSuccess: () => {
      setToken("");
      void qc.invalidateQueries({ queryKey: ["project", project.id] });
    },
  });

  const syncNow = useMutation({
    mutationFn: () => api.syncProjectGitHub(project.id),
    onSuccess: (res) => {
      setSyncResult(res.message);
      void qc.invalidateQueries({ queryKey: ["tasks", project.id] });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>GitHub Issue Board Sync</CardTitle>
        <CardDescription>
          Everything runs locally by default. Enable sync to mirror tasks, labels, and status with GitHub Issues.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between rounded-lg border px-4 py-3">
          <div>
            <div className="text-sm font-medium">Enable GitHub Sync</div>
            <div className="text-xs text-muted-foreground">
              Push local tasks and pull open GitHub issues with specialty labels.
            </div>
          </div>
          <Switch checked={enabled} onCheckedChange={setEnabled} />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1">
            <label className="text-xs font-medium">GitHub Repository (owner/repo)</label>
            <Input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="jcklerk/testproj" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">
              Personal Access Token {project.hasGithubToken ? "(configured — leave blank to keep)" : ""}
            </label>
            <Input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="ghp_..."
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={() => saveSettings.mutate()}>Save GitHub Settings</Button>
          <Button variant="secondary" onClick={() => syncNow.mutate()}>
            <RefreshCw className="h-4 w-4" /> Sync Now
          </Button>
        </div>
        {syncResult && <p className="text-xs text-emerald-400">{syncResult}</p>}
      </CardContent>
    </Card>
  );
}
