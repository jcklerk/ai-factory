import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Bot, Plus, Save, Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Select, Textarea } from "@/components/ui/input";
import { api, type AgentTemplateItem } from "@/lib/api";

export const Route = createFileRoute("/templates")({
  component: TemplatesPage,
});

function TemplatesPage() {
  const qc = useQueryClient();
  const { data: templates = [] } = useQuery({ queryKey: ["templates"], queryFn: api.listTemplates });
  const { data: providers = [] } = useQuery({ queryKey: ["providers"], queryFn: api.listProviders });

  const [editing, setEditing] = useState<AgentTemplateItem | null>(null);
  const [creating, setCreating] = useState(false);

  const [form, setForm] = useState({
    slug: "",
    name: "",
    role: "builder" as AgentTemplateItem["role"],
    specialty: "",
    description: "",
    systemPrompt: "",
    providerId: "",
    model: "",
    reasoning: "medium" as "low" | "medium" | "high",
  });

  const activeProviderId = form.providerId || providers.find((p) => p.isDefault)?.id || providers[0]?.id;
  const { data: discoveredModels } = useQuery({
    queryKey: ["provider-models", activeProviderId],
    queryFn: () => api.listProviderModels(activeProviderId!),
    enabled: Boolean(activeProviderId && (editing || creating)),
  });

  const startEdit = (t: AgentTemplateItem) => {
    setCreating(false);
    setEditing(t);
    setForm({
      slug: t.slug,
      name: t.name,
      role: t.role,
      specialty: t.specialty ?? "",
      description: t.description,
      systemPrompt: t.systemPrompt,
      providerId: t.providerId ?? "",
      model: t.model ?? "",
      reasoning: t.reasoning,
    });
  };

  const startCreate = () => {
    setEditing(null);
    setCreating(true);
    setForm({
      slug: "",
      name: "",
      role: "builder",
      specialty: "",
      description: "",
      systemPrompt: "You are a specialized builder agent in an AI software factory...",
      providerId: providers[0]?.id ?? "",
      model: "",
      reasoning: "medium",
    });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        slug: form.slug.trim(),
        name: form.name.trim(),
        role: form.role,
        specialty: form.specialty.trim() || null,
        description: form.description,
        systemPrompt: form.systemPrompt,
        providerId: form.providerId || null,
        model: form.model.trim() || null,
        reasoning: form.reasoning,
      };
      if (editing) {
        return api.updateTemplate(editing.id, payload);
      }
      return api.createTemplate(payload);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["templates"] });
      setEditing(null);
      setCreating(false);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteTemplate(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["templates"] });
      setEditing(null);
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Base Agent Templates</h1>
          <p className="text-sm text-muted-foreground">
            Ready-to-use agent templates for Ingest, Validation, Specialty Builders, QA, Security, and Integration.
          </p>
        </div>
        <Button onClick={startCreate}>
          <Plus className="h-4 w-4" /> New Agent Template
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-2.5 lg:col-span-5">
          {templates.map((t) => (
            <Card
              key={t.id}
              onClick={() => startEdit(t)}
              className="cursor-pointer transition-colors hover:border-primary/50"
            >
              <CardHeader className="py-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Bot className="h-4 w-4 text-primary" />
                    <CardTitle className="text-sm">{t.name}</CardTitle>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="secondary">{t.role}</Badge>
                    {t.specialty && <Badge variant="outline">{t.specialty}</Badge>}
                  </div>
                </div>
                <CardDescription className="line-clamp-2 text-xs">{t.description}</CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>

        <div className="lg:col-span-7">
          {editing || creating ? (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <CardTitle>{editing ? `Edit ${editing.name}` : "Create Agent Template"}</CardTitle>
                  {editing && !editing.isBase && (
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => deleteMutation.mutate(editing.id)}
                    >
                      <Trash2 className="h-4 w-4 text-red-400" />
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Name</label>
                    <Input
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Slug</label>
                    <Input
                      value={form.slug}
                      onChange={(e) => setForm({ ...form, slug: e.target.value })}
                      placeholder="builder-rust"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Role</label>
                    <Select
                      value={form.role}
                      onChange={(e) =>
                        setForm({ ...form, role: e.target.value as AgentTemplateItem["role"] })
                      }
                    >
                      <option value="ingest">Ingest</option>
                      <option value="validation">Validation</option>
                      <option value="builder">Builder</option>
                      <option value="qa">QA</option>
                      <option value="security">Security</option>
                      <option value="integration">Integration</option>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Specialty (for Builders)</label>
                    <Input
                      placeholder="frontend / backend / ios / android"
                      value={form.specialty}
                      onChange={(e) => setForm({ ...form, specialty: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Reasoning</label>
                    <Select
                      value={form.reasoning}
                      onChange={(e) =>
                        setForm({ ...form, reasoning: e.target.value as "low" | "medium" | "high" })
                      }
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </Select>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Default Provider</label>
                    <Select
                      value={form.providerId}
                      onChange={(e) => setForm({ ...form, providerId: e.target.value })}
                    >
                      <option value="">Factory Default</option>
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Model (per agent)</label>
                    <Input
                      list="template-discovered-models"
                      placeholder="e.g. qwen3-coder:30b, qwen4, Muse-Glimmer-1.5-30B"
                      value={form.model}
                      onChange={(e) => setForm({ ...form, model: e.target.value })}
                    />
                    <datalist id="template-discovered-models">
                      {(discoveredModels?.models ?? []).map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium">Description</label>
                  <Input
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium">System Prompt</label>
                  <Textarea
                    className="min-h-[220px] font-mono text-xs"
                    value={form.systemPrompt}
                    onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })}
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <Button
                    variant="outline"
                    onClick={() => {
                      setEditing(null);
                      setCreating(false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button onClick={() => saveMutation.mutate()}>
                    <Save className="h-4 w-4" /> Save Template
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="py-16 text-center text-sm text-muted-foreground">
                Select an agent template on the left to inspect or customize its system prompt and model settings.
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
