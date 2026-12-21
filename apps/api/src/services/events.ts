export type FactoryEvent = {
  sequence: number;
  type:
    | "task:updated"
    | "run:started"
    | "run:log"
    | "run:finished"
    | "ingest:message"
    | "sync:github";
  projectId?: string;
  taskId?: string;
  runId?: string;
  payload: Record<string, unknown>;
  timestamp: string;
};

type Listener = (event: FactoryEvent) => void;

class EventBus {
  private listeners = new Set<Listener>();
  private sequence = 0;
  private activity: FactoryEvent[] = [];

  forTask(taskId: string): FactoryEvent[] {
    return this.activity.filter((event) => event.taskId === taskId);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: Omit<FactoryEvent, "timestamp" | "sequence">) {
    const full: FactoryEvent = {
      ...event,
      sequence: ++this.sequence,
      timestamp: new Date().toISOString(),
    };
    if (event.taskId && ["run:started", "run:log", "run:finished"].includes(event.type)) {
      this.activity.push(full);
      if (this.activity.length > 2000) this.activity.splice(0, this.activity.length - 2000);
    }
    for (const listener of this.listeners) {
      try {
        listener(full);
      } catch {
        // ignore broken listener
      }
    }
  }
}

export const eventBus = new EventBus();
