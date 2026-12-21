import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Radio } from "lucide-react";
import type { TaskDetailItem } from "@/lib/api";

type ActivityEvent = {
  sequence: number;
  type: string;
  taskId: string;
  runId: string;
  timestamp: string;
  payload: Record<string, unknown>;
};

export function TaskActivity({ task }: { task: TaskDetailItem }) {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [connection, setConnection] = useState("connecting");
  const bottom = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    setEvents([]);
    setConnection("connecting");
    const source = new EventSource("/api/events");
    let active = true;
    const merge = (incoming: ActivityEvent[]) => setEvents((current) => {
      const bySequence = new Map(current.map((item) => [item.sequence, item]));
      for (const item of incoming) if (item.taskId === task.id) bySequence.set(item.sequence, item);
      return [...bySequence.values()].sort((a, b) => a.sequence - b.sequence).slice(-2000);
    });
    source.onopen = () => {
      setConnection("live");
      void fetch(`/api/tasks/${encodeURIComponent(task.id)}/activity`)
        .then((response) => response.ok ? response.json() as Promise<ActivityEvent[]> : Promise.reject())
        .then((items) => { if (active) merge(items); })
        .catch(() => { if (active) setConnection("history unavailable"); });
    };
    source.onerror = () => setConnection("reconnecting");
    const receive = (message: MessageEvent) => {
      try { merge([JSON.parse(message.data) as ActivityEvent]); } catch { /* Ignore malformed events. */ }
    };
    for (const type of ["run:started", "run:log", "run:finished"]) source.addEventListener(type, receive as EventListener);
    return () => { active = false; source.close(); };
  }, [task.id]);

  const runs = useMemo(() => {
    const grouped = new Map<string, { id: string; title: string; status: string; blocks: { kind: string; text: string }[] }>();
    for (const event of events) {
      if (!event.runId) continue;
      let run = grouped.get(event.runId);
      if (!run) {
        const saved = task.runs.find((item) => item.id === event.runId);
        run = { id: event.runId, title: saved?.stageRole ?? "Agent", status: saved?.status ?? "running", blocks: [] };
        grouped.set(event.runId, run);
      }
      const p = event.payload;
      if (event.type === "run:started") run.title = `${String(p.templateName || p.role || "Agent")}${p.model ? ` · ${String(p.model)}` : ""}`;
      if (event.type === "run:finished") run.status = String(p.status || "completed");
      if (event.type !== "run:log") continue;
      const kind = String(p.type || "notice");
      let text = "";
      if (kind === "text") text = String(p.text || "");
      else if (kind === "tool_use") text = `Using ${String(p.name || "tool")}`;
      else if (kind === "tool_result") text = `${String(p.name || "Tool")} ${p.is_error ? "failed" : "finished"}${typeof p.duration_ms === "number" ? ` · ${(p.duration_ms / 1000).toFixed(1)}s` : ""}${p.output ? `\n${String(p.output)}` : ""}`;
      else text = String(p.chunk || "");
      if (!text) continue;
      const previous = run.blocks.at(-1);
      if (kind === "text" && previous?.kind === "text") previous.text += text;
      else run.blocks.push({ kind, text });
    }
    return [...grouped.values()].reverse();
  }, [events, task.runs]);

  useEffect(() => { if (follow) bottom.current?.scrollIntoView({ block: "nearest" }); }, [events, follow]);

  return (
    <section className="space-y-3 rounded-lg border bg-background/60 p-3.5" aria-label="Task activity">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Activity className="h-4 w-4" /> Agent activity</h3>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1"><Radio className="h-3 w-3" /> {connection}</span>
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow output</label>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Live agent messages and tool activity. Recent activity is kept while the API is running; completed reports are saved below.</p>
      <div className="max-h-96 space-y-4 overflow-auto rounded-md border bg-muted/20 p-3" role="log" aria-label="Live agent activity">
        {runs.length === 0 && <p className="text-sm text-muted-foreground">No live activity yet. Start a task pipeline to see the agent work.</p>}
        {runs.map((run) => (
          <div key={run.id} className="space-y-2">
            <div className="flex flex-wrap justify-between gap-2 text-xs"><strong>{run.title}</strong><span className="text-muted-foreground">{run.status}</span></div>
            {run.blocks.length === 0 && <p className="text-xs text-muted-foreground">Waiting for agent output…</p>}
            {run.blocks.map((block, index) => <pre key={index} className={`whitespace-pre-wrap break-words text-xs leading-relaxed ${block.kind === "text" ? "font-sans text-foreground" : "font-mono text-muted-foreground"}`}>{block.text}</pre>)}
          </div>
        ))}
        <div ref={bottom} />
      </div>
    </section>
  );
}
