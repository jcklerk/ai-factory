import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, FolderGit2, GitBranch, Plus, Workflow } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { api } from "@/lib/api";

export const Route = createFileRoute("/")({
  component: ProjectsPage,
});

function ProjectsPage() {
  const qc = useQueryClient();
  const { data: projects = [], isLoading } = useQuery({
    queryKey: ["projects"],
    queryFn: api.listProjects,
  });

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [githubRepo, setGithubRepo] = useState("");
  const [localPath, setLocalPath] = useState("");

  const createMutation = useMutation({
    mutationFn: api.createProject,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["projects"] });
      setName("");
      setDescription("");
      setGithubRepo("");
      setLocalPath("");
      setShowCreate(false);
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Projects</h1>
          <p className="text-sm text-muted-foreground">
            Local-first multi-agent software factory powered by Hermes in Docker + Hindsight memory.
          </p>
        </div>
        <Button onClick={() => setShowCreate((v) => !v)}>
          <Plus className="h-4 w-4" />
          New Project
        </Button>
      </div>

      {/* Pipeline overview strip */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-2 py-4 text-xs">
          <Workflow className="mr-1 h-4 w-4 text-primary" />
          {[
            "1. Ingest (Human ↔ Agent)",
            "2. Validation Gate",
            "3. Specialty Builders",
            "4. QA Agent",
            "5. Security Agent",
            "6. Human Review",
            "7. Integration Agent",
          ].map((step, i, arr) => (
            <span key={step} className="flex items-center gap-2">
              <Badge variant={step.includes("Human") ? "warning" : "secondary"}>{step}</Badge>
              {i < arr.length - 1 && <ArrowRight className="h-3 w-3 text-muted-foreground" />}
            </span>
          ))}
        </CardContent>
      </Card>

      {showCreate && (
        <Card>
          <CardHeader>
            <CardTitle>Create or Register Project</CardTitle>
            <CardDescription>
              Creates a local git repository in workspace/ (or binds an existing path) with a default editable agent flow.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Project Name</label>
                <Input
                  placeholder="my-saas-app"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">GitHub Repo (optional, e.g. user/repo)</label>
                <Input
                  placeholder="owner/repo"
                  value={githubRepo}
                  onChange={(e) => setGithubRepo(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Local Path (optional — defaults to workspace/&lt;name&gt;)</label>
              <Input
                placeholder="/workspace/my-saas-app"
                value={localPath}
                onChange={(e) => setLocalPath(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">Description</label>
              <Textarea
                placeholder="What is this project building?"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            {createMutation.error && (
              <p className="text-xs text-red-400">{createMutation.error.message}</p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button
                disabled={!name.trim() || createMutation.isPending}
                onClick={() =>
                  createMutation.mutate({
                    name: name.trim(),
                    description: description.trim(),
                    localPath: localPath.trim() || undefined,
                    githubRepo: githubRepo.trim() || null,
                    githubSyncEnabled: Boolean(githubRepo.trim()),
                  })
                }
              >
                Create Project
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <div className="text-sm text-muted-foreground">Loading projects...</div>
      ) : projects.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            No projects yet. Click <strong>New Project</strong> to launch your first AI factory workspace.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <Link
              key={p.id}
              to="/projects/$projectId"
              params={{ projectId: p.id }}
              className="group block"
            >
              <Card className="h-full transition-colors group-hover:border-primary/60">
                <CardHeader>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FolderGit2 className="h-4 w-4 text-primary" />
                      <CardTitle className="text-base">{p.name}</CardTitle>
                    </div>
                    <Badge variant={p.githubSyncEnabled ? "success" : "secondary"}>
                      {p.githubSyncEnabled ? "GitHub Sync" : "Local Only"}
                    </Badge>
                  </div>
                  <CardDescription className="line-clamp-2">
                    {p.description || p.localPath}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs text-muted-foreground">
                  <div className="flex items-center gap-2">
                    <GitBranch className="h-3.5 w-3.5" />
                    <span>{p.defaultBranch}</span>
                    {p.githubRepo && <span>· {p.githubRepo}</span>}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {p.flowConfig.builderSpecialties.map((s) => (
                      <Badge key={s} variant="outline" className="text-[11px]">
                        {s}
                      </Badge>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
