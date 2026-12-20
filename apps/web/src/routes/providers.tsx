import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { ProviderKind } from "@ai-factory/shared";
import { CheckCircle2, Cpu, PlugZap, Plus, Trash2, XCircle } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, type ProviderItem } from "@/lib/api";

export const Route = createFileRoute("/providers")({
  component: ProvidersPage,
});

const PROVIDER_KIND_LABELS: Record<ProviderKind, string> = {
  local_openai: "Local AI Server (Host → Docker Passthrough)",
  ollama: "Ollama (Host → Docker Passthrough)",
  hermes_codex: "Hermes — OpenAI / Codex",
  hermes_antigravity: "Hermes — Antigravity",
  openai: "OpenAI API",
  anthropic: "Anthropic API",
  openrouter: "OpenRouter",
  custom: "Custom OpenAI-Compatible",
};

function ProvidersPage() {
  const qc = useQueryClient();
  const { data: providers = [] } = useQuery({ queryKey: ["providers"], queryFn: api.listProviders });

  const [testResults, setTestResults] = useState<
    Record<string, { ok: boolean; message: string; models?: string[] }>
  >({});
  const [showAdd, setShowAdd] = useState(false);

  const [form, setForm] = useState({
    name: "",
    kind: "local_openai" as ProviderKind,
    baseUrl: "http://host.docker.internal:11434/v1",
    apiKey: "",
    defaultModel: "",
    isDefault: false,
  });

  const createMutation = useMutation({
    mutationFn: () => api.createProvider(form),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["providers"] });
      setShowAdd(false);
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<ProviderItem> }) =>
      api.updateProvider(id, data),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["providers"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteProvider(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["providers"] }),
  });

  const testMutation = useMutation({
    mutationFn: (id: string) => api.testProvider(id),
    onSuccess: (res, id) => setTestResults((prev) => ({ ...prev, [id]: res })),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">AI Providers & Hermes Runtime</h1>
          <p className="text-sm text-muted-foreground">
            Configure local AI servers passed through to Docker (via{" "}
            <code>host.docker.internal</code>) as well as isolated Hermes credentials for Codex, Antigravity, Anthropic, and OpenRouter.
          </p>
        </div>
        <Button onClick={() => setShowAdd((v) => !v)}>
          <Plus className="h-4 w-4" /> Add Provider
        </Button>
      </div>

      {showAdd && (
        <Card>
          <CardHeader>
            <CardTitle>Add AI Provider</CardTitle>
            <CardDescription>
              Credentials configured here are injected into ephemeral Hermes Docker containers without mounting host credentials.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1">
                <label className="text-xs font-medium">Display Name</label>
                <Input
                  placeholder="Local LM Studio / Codex / Antigravity"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Provider Kind</label>
                <Select
                  value={form.kind}
                  onChange={(e) => setForm({ ...form, kind: e.target.value as ProviderKind })}
                >
                  {Object.entries(PROVIDER_KIND_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1">
                <label className="text-xs font-medium">Base URL</label>
                <Input
                  value={form.baseUrl}
                  onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                  placeholder="http://host.docker.internal:11434/v1"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">Default Model (optional — can be set per agent)</label>
                <Input
                  placeholder="e.g. qwen3-coder:30b (or leave blank)"
                  value={form.defaultModel}
                  onChange={(e) => setForm({ ...form, defaultModel: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">API Key / Token</label>
                <Input
                  type="password"
                  value={form.apiKey}
                  onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                  placeholder="sk-... or leave blank for local"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <div className="flex items-center gap-2 text-xs">
                <Switch
                  checked={form.isDefault}
                  onCheckedChange={(v) => setForm({ ...form, isDefault: v })}
                />
                <span>Set as default factory provider</span>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setShowAdd(false)}>
                  Cancel
                </Button>
                <Button
                  disabled={!form.name.trim()}
                  onClick={() => createMutation.mutate()}
                >
                  Save Provider
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {providers.map((p) => (
          <ProviderCard
            key={p.id}
            provider={p}
            testResult={testResults[p.id]}
            onUpdate={(data) => updateMutation.mutate({ id: p.id, data })}
            onDelete={() => deleteMutation.mutate(p.id)}
            onTest={() => testMutation.mutate(p.id)}
          />
        ))}
      </div>
    </div>
  );
}

function ProviderCard({
  provider,
  testResult,
  onUpdate,
  onDelete,
  onTest,
}: {
  provider: ProviderItem;
  testResult?: { ok: boolean; message: string; models?: string[] };
  onUpdate: (data: Partial<ProviderItem>) => void;
  onDelete: () => void;
  onTest: () => void;
}) {
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl);
  const [defaultModel, setDefaultModel] = useState(provider.defaultModel);
  const [apiKey, setApiKey] = useState("");

  return (
    <Card>
      <CardHeader className="pb-3">
        {testResult?.models && testResult.models.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] text-muted-foreground">
              Available models on this server (click to set as optional fallback):
            </div>
            <div className="flex flex-wrap gap-1.5">
              {testResult.models.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDefaultModel(m)}
                  className="rounded-md border bg-secondary/50 px-2 py-0.5 text-xs hover:border-primary cursor-pointer"
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-primary" />
            <CardTitle className="text-base">{provider.name}</CardTitle>
            <Badge variant="outline">{PROVIDER_KIND_LABELS[provider.kind] ?? provider.kind}</Badge>
            {provider.isDefault && <Badge variant="success">Default</Badge>}
          </div>
          <div className="flex items-center gap-2">
            {!provider.isDefault && (
              <Button size="sm" variant="outline" onClick={() => onUpdate({ isDefault: true })}>
                Make Default
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={onTest}>
              <PlugZap className="h-3.5 w-3.5" /> Test
            </Button>
            <Button size="icon" variant="ghost" onClick={onDelete}>
              <Trash2 className="h-4 w-4 text-muted-foreground" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Base URL</label>
            <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Default Model (optional fallback)</label>
            <Input
              placeholder="Set per agent or pick below..."
              value={defaultModel}
              onChange={(e) => setDefaultModel(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">
              API Key {provider.hasApiKey ? "(saved — enter new to replace)" : ""}
            </label>
            <Input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="••••••••"
            />
          </div>
        </div>

        {testResult?.models && testResult.models.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] text-muted-foreground">
              Available models on this server (click to set as optional fallback):
            </div>
            <div className="flex flex-wrap gap-1.5">
              {testResult.models.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDefaultModel(m)}
                  className="rounded-md border bg-secondary/50 px-2 py-0.5 text-xs hover:border-primary cursor-pointer"
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            {testResult && (
              <div className="flex items-center gap-1.5 text-xs">
                {testResult.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <XCircle className="h-4 w-4 text-red-400" />
                )}
                <span className={testResult.ok ? "text-emerald-400" : "text-red-400"}>
                  {testResult.message}
                </span>
              </div>
            )}
          </div>
          <Button
            size="sm"
            onClick={() => {
              onUpdate({
                baseUrl,
                defaultModel,
                ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
              });
              setApiKey("");
            }}
          >
            Update Settings
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
