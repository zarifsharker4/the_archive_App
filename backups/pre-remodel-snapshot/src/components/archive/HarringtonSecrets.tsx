import { Check, Eye, EyeOff, Github, KeyRound, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  SECRET_FIELDS,
  clearSecret,
  maskSecret,
  readSecret,
  writeSecret,
  type HarringtonSecretId,
} from "@/lib/harrington-secrets";
import { cn } from "@/lib/utils";

/**
 * Project Secrets — the credential surface behind Harrington's automation.
 *
 * Both tokens are masked by default; revealing is an explicit action and the
 * value is only ever written to this device's localStorage. The GitHub entry
 * doubles as the connection check: "Verify" calls api.github.com/user with the
 * stored token and reports the authenticated login, which is the honest proof
 * that repository automation will work.
 */
export function ProjectSecretsCard() {
  const [values, setValues] = useState<Record<HarringtonSecretId, string>>(() => ({
    github: readSecret("github"),
    convex: readSecret("convex"),
  }));
  const [revealed, setRevealed] = useState<Record<HarringtonSecretId, boolean>>({
    github: false,
    convex: false,
  });
  const [editing, setEditing] = useState<Record<HarringtonSecretId, boolean>>({
    github: false,
    convex: false,
  });
  const [drafts, setDrafts] = useState<Record<HarringtonSecretId, string>>({
    github: "",
    convex: "",
  });
  const [verifying, setVerifying] = useState(false);
  const [githubLogin, setGithubLogin] = useState<string | null>(null);

  const startEdit = (id: HarringtonSecretId) => {
    setDrafts((current) => ({ ...current, [id]: values[id] }));
    setEditing((current) => ({ ...current, [id]: true }));
  };

  const save = (id: HarringtonSecretId) => {
    const next = drafts[id].trim();
    writeSecret(id, next);
    setValues((current) => ({ ...current, [id]: next }));
    setEditing((current) => ({ ...current, [id]: false }));
    setDrafts((current) => ({ ...current, [id]: "" }));
    toast.success(next ? "Secret saved on this device" : "Secret removed");
  };

  const remove = (id: HarringtonSecretId) => {
    clearSecret(id);
    setValues((current) => ({ ...current, [id]: "" }));
    setDrafts((current) => ({ ...current, [id]: "" }));
    if (id === "github") setGithubLogin(null);
    toast.success("Secret removed from this device");
  };

  const verifyGitHub = async () => {
    const token = readSecret("github");
    if (!token) {
      toast.error("Save a GitHub token first");
      return;
    }
    setVerifying(true);
    try {
      const response = await fetch("https://api.github.com/user", {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
        },
      });
      if (response.status === 401) {
        throw new Error("GitHub rejected that token (401). Check it has not expired.");
      }
      if (!response.ok) {
        throw new Error(`GitHub answered ${response.status} while checking the token.`);
      }
      const json = (await response.json().catch(() => null)) as { login?: string } | null;
      setGithubLogin(json?.login ?? "connected");
      toast.success(`GitHub connected${json?.login ? ` as @${json.login}` : ""}`);
    } catch (err) {
      setGithubLogin(null);
      toast.error("GitHub connection failed", {
        description: err instanceof Error ? err.message : "Check the token and your connection.",
      });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-card/40 p-3">
      <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        <KeyRound className="size-3.5" /> project secrets
      </p>
      <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
        Tokens stay on this device and are used only when a Harrington workflow
        runs. Stored values are masked until you reveal them.
      </p>

      <div className="mt-2 space-y-2">
        {SECRET_FIELDS.map((field) => {
          const stored = values[field.id];
          const isEditing = editing[field.id];
          const isRevealed = revealed[field.id];
          return (
            <div
              key={field.id}
              className="rounded-xl border border-border bg-background/60 p-2.5"
            >
              <div className="flex items-center gap-1.5">
                {field.id === "github" ? (
                  <Github className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <ShieldCheck className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1 truncate font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  {field.label}
                </span>
                {stored && (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-1.5 py-px font-mono text-[9px] text-primary">
                    <Check className="size-2.5" /> stored
                  </span>
                )}
              </div>

              {isEditing ? (
                <div className="mt-1.5 flex gap-1.5">
                  <input
                    value={drafts[field.id]}
                    onChange={(event) =>
                      setDrafts((current) => ({ ...current, [field.id]: event.target.value }))
                    }
                    type={isRevealed ? "text" : "password"}
                    autoComplete="off"
                    spellCheck={false}
                    autoFocus
                    placeholder={field.placeholder}
                    aria-label={field.label}
                    className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 font-mono text-[11px] outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    onClick={() => save(field.id)}
                    className="shrink-0 rounded-lg border border-primary/50 bg-primary/10 px-2 py-1.5 font-mono text-[10px] font-semibold text-primary hover:bg-primary/20"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing((current) => ({ ...current, [field.id]: false }))}
                    className="shrink-0 rounded-lg border border-border px-2 py-1.5 font-mono text-[10px] text-muted-foreground hover:text-foreground"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="mt-1.5 flex items-center gap-1.5">
                  <code
                    className={cn(
                      "min-w-0 flex-1 truncate rounded-lg border border-border/70 bg-muted/30 px-2 py-1.5 font-mono text-[11px]",
                      stored ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {stored ? (isRevealed ? stored : maskSecret(stored)) : "not set"}
                  </code>
                  {stored && (
                    <button
                      type="button"
                      aria-label={isRevealed ? `Hide ${field.label}` : `Reveal ${field.label}`}
                      onClick={() =>
                        setRevealed((current) => ({ ...current, [field.id]: !current[field.id] }))
                      }
                      className="shrink-0 rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground"
                    >
                      {isRevealed ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => startEdit(field.id)}
                    className="shrink-0 rounded-lg border border-border px-2 py-1.5 font-mono text-[10px] text-muted-foreground hover:text-foreground"
                  >
                    {stored ? "Edit" : "Add"}
                  </button>
                  {stored && (
                    <button
                      type="button"
                      aria-label={`Remove ${field.label}`}
                      onClick={() => remove(field.id)}
                      className="shrink-0 rounded-lg border border-border p-1.5 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  )}
                </div>
              )}
              <p className="mt-1 font-mono text-[9px] leading-3 text-muted-foreground">
                {field.hint}
              </p>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => void verifyGitHub()}
        disabled={verifying || !values.github}
        className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
      >
        {verifying ? (
          <Loader2 className="size-3 animate-spin" />
        ) : (
          <Github className="size-3" />
        )}
        {githubLogin ? `GitHub connected · @${githubLogin}` : "Verify GitHub connection"}
      </button>
    </div>
  );
}
