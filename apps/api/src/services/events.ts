export type FactoryEvent = {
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

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: Omit<FactoryEvent, "timestamp">) {
    const full: FactoryEvent = {
      ...event,
      timestamp: new Date().toISOString(),
    };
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
