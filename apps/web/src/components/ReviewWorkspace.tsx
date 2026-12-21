import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  GitBranch,
  GitPullRequest,
  Loader2,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { TaskActivity } from "@/components/TaskActivity";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type TaskDetailItem } from "@/lib/api";
import { cn } from "@/lib/utils";

const PIPELINE_STEPS = [
  { id: "ingest", label: "Ingest", roles: ["ingest"] },
  { id: "builder", label: "Builder", roles: ["builder"] },
  { id: "validation", label: "Validation", roles: ["validation"] },
  { id: "qa", label: "QA", roles: ["qa"] },
  { id: "security", label: "Security", roles: ["security"] },
  { id: "human_review", label: "Human Review", roles: [] },
  { id: "integration", label: "Integration", roles: ["integration"] },
  { id: "done", label: "Merged", roles: [] },
] as const;

function parseDiffByFile(rawDiff: string): Array<{ file: string; lines: string[] }> {
  if (!rawDiff.trim()) return [];
  const sections = rawDiff.split(/^diff --git /m).filter(Boolean);
  return sections.map((sec) => {
    const lines = (`diff --git ${sec}`).split("\n");
    const headerMatch = lines[0]?.match(/a\/(.+?)\s+b\/(.+)/);
    const file = headerMatch?.[2] ?? "unknown";
    return { file, lines };
  });
}

export function ReviewWorkspace({ task }: { task: TaskDetailItem }) {
  const queryClient = useQueryClient();
  const [actionStage, setActionStage] = useState<string | null>(null);
  const stageAction = useMutation({
    mutationFn: ({ stage, action }: { stage: string; action: "move" | "restart" }) =>
      api.changeTaskStage(task.id, stage, action),
    onSuccess: () => {
      setActionStage(null);
      void queryClient.invalidateQueries({ queryKey: ["task", task.id] });
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
  const [selectedFile, setSelectedFile] = useState<string | null>(null);

  const fileDiffs = useMemo(() => parseDiffByFile(task.latestDiff || ""), [task.latestDiff]);
  const visibleDiffs = selectedFile
    ? fileDiffs.filter((d) => d.file === selectedFile)
    : fileDiffs;

  // Map latest run per stage role
  const latestRunByRole = useMemo(() => {
    const map = new Map<string, TaskDetailItem["runs"][number]>();
    for (const run of task.runs) {
      if (!map.has(run.stageRole)) {
        map.set(run.stageRole, run);
      }
    }
    return map;
  }, [task.runs]);

  const getStepState = (stepId: string) => {
    if (task.status === "done") return "passed";
    if (stepId === "ingest") return "passed";
    if (stepId === "human_review") {
      if (task.status === "human_review") return "active";
      if (task.status === "integrating") return "passed";
      return "pending";
    }
    if (stepId === "done") return "pending";

    const run = latestRunByRole.get(stepId);
    if (
      (stepId === "builder" && task.status === "building") ||
      (stepId === "validation" && task.status === "validating_code") ||
      (stepId === "qa" && task.status === "qa_review") ||
      (stepId === "security" && task.status === "security_review") ||
      (stepId === "integration" && task.status === "integrating")
    ) {
      return "running";
    }
    if (!run) return "pending";
    if (run.status === "failed") return "failed";
    if (run.verdict === "approve") return "passed";
    if (run.verdict === "request_changes" || run.verdict === "escalate_human") return "warning";
    return "passed";
  };

  return (
    <div className="space-y-4">
      {/* 1. Visual Pipeline Flow Diagram */}
      <div className="rounded-lg border bg-background/60 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Pipeline Flow Status
          </div>
          <div className="flex items-center gap-2 text-xs">
            {task.branchName && (
              <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-mono text-[11px]">
                <GitBranch className="h-3 w-3 text-primary" />
                {task.branchName}
              </span>
            )}
            {task.githubPrUrl && task.githubPrNumber && (
              <a
                href={task.githubPrUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/20"
              >
                <GitPullRequest className="h-3 w-3" />
                PR #{task.githubPrNumber}
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            )}
            {task.retryCount > 0 && (
              <Badge variant="warning" className="gap-1">
                <RotateCcw className="h-3 w-3" /> {task.retryCount} builder loop{task.retryCount === 1 ? "" : "s"}
              </Badge>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {PIPELINE_STEPS.map((step, i) => {
            const state = getStepState(step.id);
            const actionable = task.status !== "done" && step.id !== "done" && step.id !== "integration";
            return (
              <div key={step.id} className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!actionable}
                  aria-expanded={actionable ? actionStage === step.id : undefined}
                  onClick={() => { stageAction.reset(); setActionStage(actionStage === step.id ? null : step.id); }}
                  onContextMenu={(event) => {
                    if (!actionable) return;
                    event.preventDefault();
                    stageAction.reset();
                    setActionStage(step.id);
                  }}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium",
                    state === "passed" && "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
                    state === "active" && "border-amber-500/60 bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40",
                    state === "running" && "border-primary/60 bg-primary/15 text-primary",
                    state === "warning" && "border-amber-500/40 bg-amber-500/10 text-amber-400",
                    state === "failed" && "border-red-500/50 bg-red-500/10 text-red-400",
                    state === "pending" && "border-border bg-muted/30 text-muted-foreground",
                  )}
                >
                  {state === "passed" && <CheckCircle2 className="h-3.5 w-3.5" />}
                  {state === "running" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {(state === "warning" || state === "active") && (
                    <AlertTriangle className="h-3.5 w-3.5" />
                  )}
                  {state === "failed" && <XCircle className="h-3.5 w-3.5" />}
                  <span>{step.label}</span>
                </button>
                {i < PIPELINE_STEPS.length - 1 && (
                  <ArrowRight className="h-3 w-3 text-muted-foreground" />
                )}
              </div>
            );
          })}
        </div>
        {actionStage && (
          <div className="flex flex-wrap items-center gap-2 border-t pt-2 text-xs" onKeyDown={(event) => {
            if (event.key === "Escape") setActionStage(null);
          }}>
            <strong>{PIPELINE_STEPS.find((step) => step.id === actionStage)?.label}</strong>
            <button type="button" className="rounded border px-2 py-1" disabled={stageAction.isPending}
              onClick={() => stageAction.mutate({ stage: actionStage, action: "move" })}>Move here</button>
            {actionStage !== "ingest" && actionStage !== "human_review" && (
              <button type="button" className="rounded border px-2 py-1" disabled={stageAction.isPending}
                onClick={() => stageAction.mutate({ stage: actionStage, action: "restart" })}>Restart here</button>
            )}
            <button type="button" className="px-2 py-1" onClick={() => setActionStage(null)}>Cancel</button>
            {stageAction.error && <span role="alert">{stageAction.error.message}</span>}
          </div>
        )}
      </div>

      <TaskActivity task={task} />

      {/* 2. Changed Files & Code Diff Viewer */}
      <div className="rounded-lg border bg-background/60 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <FileCode2 className="h-4 w-4 text-primary" />
            Code Changes ({task.changedFiles.length} file{task.changedFiles.length === 1 ? "" : "s"})
          </div>
          {selectedFile && (
            <button
              type="button"
              onClick={() => setSelectedFile(null)}
              className="text-xs text-primary hover:underline cursor-pointer"
            >
              Show all files
            </button>
          )}
        </div>

        {task.changedFiles.length === 0 && !task.latestDiff ? (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-300 space-y-1">
            <div className="font-semibold">No code files have been modified on this branch yet.</div>
            <div className="text-muted-foreground">
              Make sure the Hermes runner image is built (
              <code className="text-foreground">docker compose --profile runner build hermes-runner</code>
              ) and click <strong>Run Pipeline</strong> so the Builder agent can edit files in the worktree.
            </div>
          </div>
        ) : (
          <>
            {/* File list chips */}
            {task.changedFiles.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {task.changedFiles.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => setSelectedFile(selectedFile === f.path ? null : f.path)}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs font-mono transition-colors cursor-pointer",
                      selectedFile === f.path
                        ? "border-primary bg-primary/15 text-foreground"
                        : "bg-muted/30 text-muted-foreground hover:border-primary/40 hover:text-foreground",
                    )}
                  >
                    <span className="font-semibold text-primary">{f.status}</span>
                    <span>{f.path}</span>
                    <span className="text-emerald-400">+{f.additions}</span>
                    <span className="text-red-400">-{f.deletions}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Color-coded Diff Viewer */}
            <div className="max-h-[420px] space-y-3 overflow-auto rounded-md border bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed">
              {visibleDiffs.map((section) => (
                <div key={section.file} className="space-y-0.5">
                  <div className="sticky top-0 rounded bg-zinc-900 px-2 py-1 font-semibold text-zinc-200 border-b border-zinc-800">
                    {section.file}
                  </div>
                  {section.lines.slice(1).map((line, idx) => (
                    <div
                      key={idx}
                      className={cn(
                        "whitespace-pre-wrap break-all px-2",
                        line.startsWith("+") && !line.startsWith("+++") && "bg-emerald-500/15 text-emerald-300",
                        line.startsWith("-") && !line.startsWith("---") && "bg-red-500/15 text-red-300",
                        line.startsWith("@@") && "bg-sky-500/15 text-sky-300",
                        !line.startsWith("+") && !line.startsWith("-") && !line.startsWith("@@") && "text-zinc-400",
                      )}
                    >
                      {line || " "}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
