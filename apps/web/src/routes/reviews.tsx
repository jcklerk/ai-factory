import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Check, ExternalLink, RotateCcw, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { MarkdownEditor, MarkdownView } from "@/components/Markdown";
import { ReviewWorkspace } from "@/components/ReviewWorkspace";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api, type TaskItem } from "@/lib/api";

export const Route = createFileRoute("/reviews")({
  component: HumanReviewsPage,
});

function HumanReviewsPage() {
  const { data: tasks = [], isLoading } = useQuery({
    queryKey: ["human-reviews"],
    queryFn: api.listHumanReviewTasks,
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Human Review Checkpoints</h1>
        <p className="text-sm text-muted-foreground">
          Inspect pipeline flow, changed files, and code diffs before passing tasks to the Integration Agent.
        </p>
      </div>

      {isLoading ? (
        <div className="text-sm text-muted-foreground">Loading review queue...</div>
      ) : tasks.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-12 text-center text-sm text-muted-foreground">
            <ShieldCheck className="h-8 w-8 text-emerald-400" />
            <div>All clear — no tasks waiting for human review.</div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {tasks.map((task) => (
            <HumanReviewCard key={task.id} summaryTask={task} />
          ))}
        </div>
      )}
    </div>
  );
}

function HumanReviewCard({ summaryTask }: { summaryTask: TaskItem }) {
  const qc = useQueryClient();
  const [comment, setComment] = useState("");

  const { data: detail } = useQuery({
    queryKey: ["task", summaryTask.id],
    queryFn: () => api.getTask(summaryTask.id),
  });

  const reviewMutation = useMutation({
    mutationFn: (decision: "approve" | "request_changes" | "send_to_ingest" | "block") =>
      api.humanReviewTask(summaryTask.id, { decision, comment }),
    onSuccess: () => {
      setComment("");
      void qc.invalidateQueries({ queryKey: ["human-reviews"] });
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      void qc.invalidateQueries({ queryKey: ["task", summaryTask.id] });
    },
  });

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-4">
          <div>
            <CardTitle className="text-base">{summaryTask.title}</CardTitle>
            <CardDescription className="mt-1 flex flex-wrap items-center gap-2">
              <Badge variant="outline">Specialty: {summaryTask.specialty}</Badge>
              {summaryTask.branchName && (
                <span className="font-mono text-xs">{summaryTask.branchName}</span>
              )}
              <span className="text-xs">Retries: {summaryTask.retryCount}</span>
            </CardDescription>
          </div>
          <Link
            to="/projects/$projectId"
            params={{ projectId: summaryTask.projectId }}
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            Open Project <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {summaryTask.lastReviewSummary && (
          <div className="rounded-md bg-muted/40 p-3">
            <MarkdownView content={summaryTask.lastReviewSummary} className="text-xs" />
          </div>
        )}

        {detail && <ReviewWorkspace task={detail} />}

        <MarkdownEditor
          label="Review Feedback (Markdown)"
          placeholder="Review feedback or merge notes..."
          value={comment}
          onChange={setComment}
          minHeight="min-h-[90px]"
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => reviewMutation.mutate("approve")}>
            <Check className="h-4 w-4" /> Approve → Integration Agent
          </Button>
          <Button size="sm" variant="secondary" onClick={() => reviewMutation.mutate("request_changes")}>
            <RotateCcw className="h-4 w-4" /> Send Back to Builder
          </Button>
          <Button size="sm" variant="outline" onClick={() => reviewMutation.mutate("send_to_ingest")}>
            Return to Ingest
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
