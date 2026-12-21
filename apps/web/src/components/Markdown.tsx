import {
  Bold,
  CheckSquare,
  Code,
  Columns2,
  Eye,
  FileCode,
  Heading2,
  Italic,
  Link2,
  List,
  Pencil,
} from "lucide-react";
import { useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

export function MarkdownView({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  if (!content.trim()) {
    return <p className="text-xs italic text-muted-foreground">Nothing written yet.</p>;
  }

  return (
    <div
      className={cn(
        "space-y-2 text-sm leading-relaxed text-foreground",
        "[&_h1]:text-lg [&_h1]:font-bold [&_h1]:mt-3 [&_h1]:mb-1",
        "[&_h2]:text-base [&_h2]:font-semibold [&_h2]:mt-3 [&_h2]:mb-1",
        "[&_h3]:text-sm [&_h3]:font-semibold [&_h3]:mt-2 [&_h3]:mb-1",
        "[&_p]:my-1.5",
        "[&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1",
        "[&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1",
        "[&_li>input[type=checkbox]]:mr-1.5 [&_li>input[type=checkbox]]:accent-primary",
        "[&_blockquote]:border-l-2 [&_blockquote]:border-primary/50 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_blockquote]:italic",
        "[&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs",
        "[&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:bg-zinc-950 [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-xs [&_pre_code]:bg-transparent [&_pre_code]:p-0",
        "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2",
        "[&_table]:w-full [&_table]:border-collapse [&_table]:text-xs [&_th]:border [&_th]:bg-muted/50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border [&_td]:px-2 [&_td]:py-1",
        "[&_hr]:border-border [&_hr]:my-3",
        className,
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}

interface MarkdownEditorProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  minHeight?: string;
  label?: string;
}

export function MarkdownEditor({
  value,
  onChange,
  placeholder = "Write in Markdown...",
  minHeight = "min-h-[140px]",
  label,
}: MarkdownEditorProps) {
  const [mode, setMode] = useState<"write" | "preview" | "split">("write");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const insertSnippet = (before: string, after = "", fallback = "text") => {
    const el = textareaRef.current;
    if (!el) {
      onChange(`${value}${before}${fallback}${after}`);
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = value.slice(start, end) || fallback;
    const next = `${value.slice(0, start)}${before}${selected}${after}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const toolbar = [
    { icon: Heading2, title: "Heading", run: () => insertSnippet("## ", "", "Heading") },
    { icon: Bold, title: "Bold", run: () => insertSnippet("**", "**", "bold") },
    { icon: Italic, title: "Italic", run: () => insertSnippet("_", "_", "italic") },
    { icon: List, title: "Bullet list", run: () => insertSnippet("\n- ", "", "item") },
    { icon: CheckSquare, title: "Checklist", run: () => insertSnippet("\n- [ ] ", "", "acceptance item") },
    { icon: Code, title: "Inline code", run: () => insertSnippet("`", "`", "code") },
    { icon: FileCode, title: "Code block", run: () => insertSnippet("\n```ts\n", "\n```\n", "// code") },
    { icon: Link2, title: "Link", run: () => insertSnippet("[", "](https://)", "label") },
  ];

  return (
    <div className="overflow-hidden rounded-lg border border-input bg-background">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-2.5 py-1.5">
        <div className="flex items-center gap-1">
          {label && <span className="mr-2 text-xs font-medium text-muted-foreground">{label}</span>}
          {mode !== "preview" &&
            toolbar.map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.title}
                  type="button"
                  title={tool.title}
                  onClick={tool.run}
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              );
            })}
        </div>

        <div className="flex items-center gap-0.5 rounded-md border bg-background p-0.5 text-[11px]">
          {(
            [
              { id: "write", label: "Write", icon: Pencil },
              { id: "split", label: "Split", icon: Columns2 },
              { id: "preview", label: "Preview", icon: Eye },
            ] as const
          ).map((m) => {
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className={cn(
                  "flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors cursor-pointer",
                  mode === m.id
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-3 w-3" />
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className={cn(mode === "split" && "grid divide-y md:grid-cols-2 md:divide-x md:divide-y-0")}>
        {mode !== "preview" && (
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className={cn(
              "w-full resize-y bg-transparent p-3 font-mono text-xs leading-relaxed focus:outline-none",
              minHeight,
            )}
          />
        )}
        {mode !== "write" && (
          <div className={cn("overflow-auto p-3", minHeight)}>
            <MarkdownView content={value} />
          </div>
        )}
      </div>
    </div>
  );
}
