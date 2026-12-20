import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createRootRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import {
  Bot,
  Brain,
  CheckCircle2,
  Cpu,
  Factory,
  FolderKanban,
  ShieldCheck,
} from "lucide-react";
import { useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

export const Route = createRootRoute({
  component: RootLayout,
});

function RootLayout() {
  const queryClient = useQueryClient();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    refetchInterval: 30_000,
  });

  const { data: pendingReviews = [] } = useQuery({
    queryKey: ["human-reviews"],
    queryFn: api.listHumanReviewTasks,
    refetchInterval: 10_000,
  });

  // Subscribe to SSE live events to keep TanStack Query fresh in real time
  useEffect(() => {
    const es = new EventSource("/api/events");
    const invalidate = () => {
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({ queryKey: ["task"] });
      void queryClient.invalidateQueries({ queryKey: ["human-reviews"] });
      void queryClient.invalidateQueries({ queryKey: ["ingest"] });
    };
    es.addEventListener("task:updated", invalidate);
    es.addEventListener("run:started", invalidate);
    es.addEventListener("run:finished", invalidate);
    es.addEventListener("ingest:message", invalidate);
    es.addEventListener("sync:github", invalidate);
    return () => es.close();
  }, [queryClient]);

  const navItems = [
    { to: "/", label: "Projects", icon: FolderKanban, match: (p: string) => p === "/" || p.startsWith("/projects") },
    {
      to: "/reviews",
      label: "Human Reviews",
      icon: ShieldCheck,
      badge: pendingReviews.length > 0 ? pendingReviews.length : undefined,
      match: (p: string) => p.startsWith("/reviews"),
    },
    { to: "/templates", label: "Agent Templates", icon: Bot, match: (p: string) => p.startsWith("/templates") },
    { to: "/providers", label: "AI Providers", icon: Cpu, match: (p: string) => p.startsWith("/providers") },
  ] as const;

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="flex w-64 shrink-0 flex-col border-r bg-card/50">
        <div className="flex items-center gap-2.5 border-b px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <Factory className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">AI Factory</div>
            <div className="text-[11px] text-muted-foreground">Hermes Multi-Agent OS</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.match(pathname);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  "flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {item.label}
                </span>
                {"badge" in item && item.badge ? (
                  <Badge variant="warning">{item.badge}</Badge>
                ) : null}
              </Link>
            );
          })}
        </nav>

        <div className="space-y-2 border-t p-4 text-xs text-muted-foreground">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className={cn("h-3.5 w-3.5", health?.ok ? "text-emerald-400" : "text-red-400")} />
              API ({health?.runtime ?? "connecting..."})
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <Brain className={cn("h-3.5 w-3.5", health?.hindsight.ok ? "text-emerald-400" : "text-amber-400")} />
              Hindsight Memory
            </span>
            <Badge variant={health?.hindsight.ok ? "success" : "warning"}>
              {health?.hindsight.ok ? "Online" : "Offline"}
            </Badge>
          </div>
        </div>
      </aside>

      <main className="flex-1 overflow-auto">
        <div className="mx-auto max-w-7xl p-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
