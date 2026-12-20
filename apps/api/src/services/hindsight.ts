const HINDSIGHT_URL = (process.env.HINDSIGHT_URL ?? "http://hindsight:8888").replace(/\/$/, "");

export interface HindsightMemoryItem {
  id?: string;
  text: string;
  context?: string;
  createdAt?: string;
}

async function requestJson<T>(path: string, init?: RequestInit, timeoutMs = 15000): Promise<T | null> {
  if (!HINDSIGHT_URL) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${HINDSIGHT_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const hindsight = {
  url: HINDSIGHT_URL,

  async health(): Promise<{ ok: boolean; url: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetch(`${HINDSIGHT_URL}/health`, { signal: controller.signal });
      return { ok: res.ok, url: HINDSIGHT_URL };
    } catch {
      return { ok: false, url: HINDSIGHT_URL };
    } finally {
      clearTimeout(timer);
    }
  },

  async recall(bankId: string, query: string, maxTokens = 2048): Promise<HindsightMemoryItem[]> {
    const data = await requestJson<{ results?: Array<Record<string, unknown>>; memories?: Array<Record<string, unknown>> }>(
      `/v1/default/banks/${encodeURIComponent(bankId)}/memories/recall`,
      {
        method: "POST",
        body: JSON.stringify({ query, max_tokens: maxTokens, budget: "low" }),
      },
    );
    if (!data) return [];
    const raw = data.results ?? data.memories ?? [];
    return raw
      .map((item) => {
        if (typeof item === "string") return { text: item };
        const text = String(item.text ?? item.content ?? item.fact_text ?? "");
        return {
          id: item.id ? String(item.id) : undefined,
          text,
          context: item.context ? String(item.context) : undefined,
          createdAt: item.created_at ? String(item.created_at) : undefined,
        };
      })
      .filter((m) => m.text.length > 0);
  },

  async retain(bankId: string, content: string, context = "ai-factory"): Promise<boolean> {
    const res = await requestJson(
      `/v1/default/banks/${encodeURIComponent(bankId)}/memories`,
      {
        method: "POST",
        body: JSON.stringify({
          items: [{ content, context }],
          retain_async: true,
        }),
      },
    );
    return res !== null;
  },

  async reflect(bankId: string, query: string): Promise<string | null> {
    const res = await requestJson<{ text?: string; response?: string }>(
      `/v1/default/banks/${encodeURIComponent(bankId)}/reflect`,
      {
        method: "POST",
        body: JSON.stringify({ query, budget: "low" }),
      },
      30000,
    );
    return res?.text ?? res?.response ?? null;
  },
};
