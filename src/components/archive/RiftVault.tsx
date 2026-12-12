import {
  Clock,
  FileText,
  Fingerprint,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LockOpen,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useCoins } from "@/hooks/use-coins";
import {
  addRiftFile,
  addRiftItem,
  biometricSupport,
  createRiftVault,
  hasBiometric,
  hasSecretWord,
  registerBiometric,
  setSecretWord,
  unlockWithSecretWord,
  unlockWithWebAuthn,
  deleteRiftItem,
  destroyRiftVault,
  formatRemaining,
  listRiftItems,
  lockRiftVault,
  riftIsUnlocked,
  riftFileBlob,
  riftItemOpen,
  riftVaultExists,
  unlockRiftVault,
  type RiftItem,
  type RiftKind,
} from "@/lib/rift-vault";
import { formatBytes } from "@/lib/format";
import { saveBlob } from "@/lib/zip";
import { cn } from "@/lib/utils";

/**
 * RIFT VAULT — encrypted dead drops with an optional time lock.
 *
 * Nothing here is sent to a server: the passcode derives an AES-GCM key in the
 * browser and only ciphertext is stored. A drop stays sealed until BOTH its
 * passcode gate is open (the vault is unlocked) and its own unlock time has
 * arrived.
 */

type Phase = "create" | "locked" | "open";

const KIND_LABEL: Record<RiftKind, string> = {
  note: "Secret note",
  link: "Hidden link",
  file: "File reference",
};

const KIND_ICON = {
  note: FileText,
  link: Link2,
  file: FileText,
} as const;

/** Preview and download for a sealed file once the vault is open. */
function RiftFileView({ item }: { item: RiftItem }) {
  const [url, setUrl] = useState<string | null>(null);
  const file = item.file;

  useEffect(() => {
    const blob = riftFileBlob(item);
    if (!blob) return;
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [item]);

  if (!file) return null;
  const isImage = /^image\//i.test(file.mime);
  const isText =
    /^text\//i.test(file.mime) || /json|xml|csv|markdown|javascript/i.test(file.mime);

  return (
    <div className="mt-1.5 space-y-2 rounded-lg border border-border bg-background/60 px-2.5 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
          {file.name}
        </span>
        <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
          {formatBytes(file.size)}
        </span>
        <button
          type="button"
          onClick={() => {
            const blob = riftFileBlob(item);
            if (blob) saveBlob(blob, file.name);
          }}
          className="cursor-pointer rounded-md border border-primary/50 bg-primary/10 px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-primary transition-colors hover:bg-primary/20"
        >
          Download
        </button>
      </div>
      {isImage && url && (
        <img
          src={url}
          alt={file.name}
          className="max-h-56 w-full rounded-lg border border-border object-contain"
        />
      )}
      {isText && url && (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex font-mono text-[10px] uppercase tracking-widest text-primary underline"
        >
          Open preview
        </a>
      )}
    </div>
  );
}

export function RiftVault() {
  const { tag } = useCoins();
  const account = tag ?? "guest";

  const [phase, setPhase] = useState<Phase>(() => {
    if (!riftVaultExists(account)) return "create";
    return riftIsUnlocked(account) ? "open" : "locked";
  });
  const [items, setItems] = useState<RiftItem[]>([]);
  const [passcode, setPasscode] = useState("");
  const [confirmPasscode, setConfirmPasscode] = useState("");
  // Second doors: a secret word and a platform biometric credential.
  const [unlockWord, setUnlockWord] = useState("");
  const [newWord, setNewWord] = useState("");
  const [bioPlatform, setBioPlatform] = useState(false);
  const [bioSaved, setBioSaved] = useState(() => hasBiometric(account));
  const [wordSaved, setWordSaved] = useState(() => hasSecretWord(account));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [kind, setKind] = useState<RiftKind>("note");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [unlockLocal, setUnlockLocal] = useState("");
  // A real file sealed alongside the notes: bytes are encrypted, never uploaded.
  const [pickedFile, setPickedFile] = useState<File | null>(null);

  useEffect(() => {
    let alive = true;
    void biometricSupport().then((support) => {
      if (alive) setBioPlatform(support.platform);
    });
    return () => {
      alive = false;
    };
  }, []);

  const unlockByWord = async () => {
    if (busy || !unlockWord.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await unlockWithSecretWord(account, unlockWord);
      if (!result.ok) {
        setError(result.reason ?? "That secret word does not open this vault.");
        return;
      }
      setItems(await listRiftItems(account));
      setPhase("open");
      setUnlockWord("");
      toast.success("Rift Vault opened with the secret word");
    } finally {
      setBusy(false);
    }
  };

  const unlockByBiometric = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await unlockWithWebAuthn(account);
      if (!result.ok) {
        setError(result.reason ?? "The biometric check did not pass.");
        return;
      }
      setItems(await listRiftItems(account));
      setPhase("open");
      toast.success("Rift Vault opened with fingerprint or face");
    } finally {
      setBusy(false);
    }
  };

  const saveSecretWord = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await setSecretWord(account, newWord);
      if (!result.ok) {
        toast.error(result.reason ?? "The secret word could not be saved.");
        return;
      }
      setWordSaved(true);
      setNewWord("");
      toast.success("Secret word added", {
        description: "It opens the vault alongside the passcode.",
      });
    } finally {
      setBusy(false);
    }
  };

  const enrollBiometric = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await registerBiometric(account);
      if (!result.ok) {
        toast.error(result.reason ?? "No biometric key could be enrolled.");
        return;
      }
      setBioSaved(true);
      toast.success("Fingerprint or face enrolled", {
        description: "This device can now open the vault on its own.",
      });
    } finally {
      setBusy(false);
    }
  };

  // One-second ticker: a sealed drop opens the moment its time lock lifts.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Hydrate the list when the vault was already unlocked this session.
  useEffect(() => {
    if (phase !== "open") return;
    let cancelled = false;
    void listRiftItems(account).then((rows) => {
      if (!cancelled) setItems(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [account, phase]);

  const create = async () => {
    if (busy) return;
    if (passcode.trim().length < 4) {
      setError("Use at least 4 characters for the passcode.");
      return;
    }
    if (passcode !== confirmPasscode) {
      setError("The two passcodes do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await createRiftVault(account, passcode);
      if (!result.ok) {
        setError(result.reason ?? "The vault could not be created.");
        return;
      }
      setPasscode("");
      setConfirmPasscode("");
      setPhase("open");
      setItems([]);
      toast.success("Rift Vault created", {
        description: "Only this passcode can open what you store here.",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The vault could not be created.");
    } finally {
      setBusy(false);
    }
  };

  const unlock = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await unlockRiftVault(account, passcode);
      if (!result.ok) {
        setError(result.reason ?? "Wrong passcode.");
        return;
      }
      setPasscode("");
      const rows = await listRiftItems(account);
      setItems(rows);
      setPhase("open");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The vault could not open.");
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const unlockAt = unlockLocal ? Date.parse(unlockLocal) : null;
      if (unlockAt !== null && (!Number.isFinite(unlockAt) || unlockAt <= Date.now())) {
        setError("The unlock time must be in the future.");
        return;
      }
            const result = pickedFile
        ? await addRiftFile(account, { file: pickedFile, title: title || pickedFile.name, unlockAt })
        : await addRiftItem(account, {
            kind,
            title,
            body,
            unlockAt,
          });

      if (!result.ok) {
        setError(result.reason ?? "That drop could not be sealed.");
        return;
      }
      setTitle("");
      setBody("");
      setUnlockLocal("");
      setKind("note");
      setPickedFile(null);
      setItems(await listRiftItems(account));
      toast.success("Drop sealed", {
        description: unlockAt
          ? `It stays sealed until ${new Date(unlockAt).toLocaleString()}.`
          : "It is readable now — the vault passcode is the only lock.",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "That drop could not be sealed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-3 pb-10 pt-4">
      <header>
        <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-primary/80">
          encrypted · device only
        </p>
        <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight">
          <ShieldCheck className="size-5 text-primary" aria-hidden />
          Rift Vault
        </h1>
        <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
          Dead drops sealed with AES-GCM and a passcode you never store. Add an
          unlock time and the drop cannot be read before it, even with the code.
        </p>
      </header>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 font-mono text-[11px] text-destructive"
        >
          {error}
        </p>
      )}

      {phase === "create" && (
        <section className="space-y-3 rounded-2xl border border-border bg-card/50 p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Lock className="size-4 text-primary" aria-hidden /> Create the vault
          </h2>
          <p className="text-[11px] leading-5 text-muted-foreground">
            Choose the passcode that will derive the encryption key. It is never
            stored or sent anywhere, and there is no recovery code.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              type="password"
              value={passcode}
              onChange={(event) => setPasscode(event.target.value)}
              placeholder="Passcode"
              aria-label="New Rift Vault passcode"
              autoComplete="new-password"
              className="rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-primary/70"
            />
            <input
              type="password"
              value={confirmPasscode}
              onChange={(event) => setConfirmPasscode(event.target.value)}
              placeholder="Repeat passcode"
              aria-label="Repeat Rift Vault passcode"
              autoComplete="new-password"
              className="rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-primary/70"
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void create()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ShieldCheck className="size-3.5" />}
            Create Rift Vault
          </button>
        </section>
      )}

      {phase === "locked" && (
        <section className="space-y-3 rounded-2xl border border-border bg-card/50 p-4">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <Lock className="size-4 text-primary" aria-hidden /> Vault sealed
          </h2>
          <p className="text-[11px] leading-5 text-muted-foreground">
            Pick a door. Locked drops stay invisible — not even their titles are
            readable until the vault opens.
          </p>

          {/* Door 1 — passcode */}
          <div className="flex gap-2">
            <input
              type="password"
              value={passcode}
              onChange={(event) => setPasscode(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void unlock();
              }}
              placeholder="Passcode"
              aria-label="Rift Vault passcode"
              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-primary/70"
            />
            <button
              type="button"
              disabled={busy || !passcode}
              onClick={() => void unlock()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-bold uppercase tracking-widest text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <LockOpen className="size-3.5" />}
              Passcode
            </button>
          </div>

          {/* Door 2 — secret word */}
          <div className="space-y-1 border-t border-border/60 pt-3">
            <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
              <KeyRound className="size-3" aria-hidden /> secret word
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={unlockWord}
                onChange={(event) => setUnlockWord(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void unlockByWord();
                }}
                placeholder={hasSecretWord(account) ? "Secret word" : "No secret word set"}
                aria-label="Rift Vault secret word"
                disabled={!hasSecretWord(account)}
                className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm outline-none focus:border-primary/70 disabled:opacity-50"
              />
              <button
                type="button"
                disabled={busy || !unlockWord.trim() || !hasSecretWord(account)}
                onClick={() => void unlockByWord()}
                className="cursor-pointer rounded-lg border border-border px-3 py-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
              >
                Open
              </button>
            </div>
          </div>

          {/* Door 3 — fingerprint / face */}
          <div className="space-y-1 border-t border-border/60 pt-3">
            <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
              <Fingerprint className="size-3" aria-hidden /> fingerprint / face
            </p>
            <button
              type="button"
              disabled={busy || !bioSaved}
              onClick={() => void unlockByBiometric()}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary disabled:opacity-40"
            >
              <Fingerprint className="size-3.5" aria-hidden />
              {bioSaved
                ? "Unlock with this device"
                : bioPlatform
                  ? "Enroll it first, from the open vault"
                  : "No biometric authenticator on this device"}
            </button>
            {!bioPlatform && (
              <p className="font-mono text-[9px] leading-4 text-muted-foreground/70">
                WebAuthn reports no platform authenticator here. The passcode and
                secret word still work.
              </p>
            )}
          </div>
        </section>
      )}

      {phase === "open" && (
        <>
          <section className="space-y-3 rounded-2xl border border-border bg-card/50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-bold">
                <Plus className="size-4 text-primary" aria-hidden /> Seal a new drop
              </h2>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    lockRiftVault(account);
                    setItems([]);
                    setPhase("locked");
                  }}
                  className="cursor-pointer rounded-lg border border-border px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground"
                >
                  Lock vault
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!window.confirm("Destroy the Rift Vault and every sealed drop?")) return;
                    destroyRiftVault(account);
                    setItems([]);
                    setPhase("create");
                    toast.success("Rift Vault destroyed");
                  }}
                  className="cursor-pointer rounded-lg border border-destructive/40 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-destructive/80 transition-colors hover:text-destructive"
                >
                  Destroy
                </button>
              </div>
            </div>

            {/* Second doors — added while the vault is open, because both
                wrap the live key. */}
            <div className="grid gap-2 rounded-xl border border-border/70 bg-background/40 p-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
                  <KeyRound className="size-3" aria-hidden />{" "}
                  {wordSaved ? "secret word set" : "add a secret word"}
                </p>
                <div className="flex gap-1.5">
                  <input
                    type="password"
                    value={newWord}
                    onChange={(event) => setNewWord(event.target.value)}
                    placeholder="New secret word"
                    aria-label="New secret word"
                    className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5 font-mono text-xs outline-none focus:border-primary/70"
                  />
                  <button
                    type="button"
                    disabled={busy || newWord.trim().length < 4}
                    onClick={() => void saveSecretWord()}
                    className="cursor-pointer rounded-lg border border-primary/60 bg-primary/10 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-primary transition-colors hover:bg-primary/20 disabled:opacity-40"
                  >
                    Save
                  </button>
                </div>
              </div>
              <div className="space-y-1.5">
                <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
                  <Fingerprint className="size-3" aria-hidden /> fingerprint / face
                </p>
                <button
                  type="button"
                  disabled={busy || !bioPlatform}
                  onClick={() => void enrollBiometric()}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-primary disabled:opacity-40"
                >
                  <Fingerprint className="size-3.5" aria-hidden />
                  {bioSaved
                    ? "Re-enroll this device"
                    : bioPlatform
                      ? "Enroll fingerprint / face"
                      : "Not available here"}
                </button>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  type
                </span>
                <select
                  value={kind}
                  onChange={(event) => setKind(event.target.value as RiftKind)}
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-primary/70"
                >
                  <option value="note">Secret note</option>
                  <option value="link">Hidden link</option>
                  <option value="file">File reference</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
                  unlock after (optional)
                </span>
                <input
                  type="datetime-local"
                  value={unlockLocal}
                  onChange={(event) => setUnlockLocal(event.target.value)}
                  aria-label="Time lock"
                  className="w-full rounded-lg border border-border bg-background px-2.5 py-2 font-mono text-xs outline-none focus:border-primary/70"
                />
              </label>
            </div>

            <input
              value={title}
              onChange={(event) => setTitle(event.target.value.slice(0, 80))}
              placeholder="Drop title (visible once the vault opens)"
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/70"
            />

            {/* Real files sit beside the notes: encrypted with the same key. */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-widest text-primary transition-colors hover:bg-primary/20">
                <Plus className="size-3" aria-hidden />
                {pickedFile ? "Change file" : "Seal a file"}
                <input
                  type="file"
                  className="hidden"
                  onChange={(event) => {
                    setPickedFile(event.target.files?.[0] ?? null);
                    event.target.value = "";
                  }}
                />
              </label>
              <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground">
                {pickedFile
                  ? `${pickedFile.name} · ${formatBytes(pickedFile.size)} · encrypted`
                  : "optional · any file up to 8 MB, stored encrypted on this device"}
              </span>
              {pickedFile && (
                <button
                  type="button"
                  onClick={() => setPickedFile(null)}
                  className="cursor-pointer rounded-md border border-border px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-destructive"
                >
                  Clear
                </button>
              )}
            </div>
            <textarea
              value={body}
              onChange={(event) => setBody(event.target.value.slice(0, 2000))}
              rows={3}
              placeholder="The note, URL or file reference"
              className="w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary/70"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void add()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-2 font-mono text-xs font-bold uppercase tracking-widest text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Lock className="size-3.5" />}
              Seal drop
            </button>
          </section>

          <section aria-label="Sealed drops" className="space-y-2">
            <h2 className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
              drops · {items.length}
            </h2>
            {items.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
                Nothing sealed yet. Your first drop stays encrypted on this
                device.
              </p>
            ) : (
              <ul className="space-y-2">
                {items.map((item) => {
                  const open = riftItemOpen(item, now);
                  const Icon = KIND_ICON[item.kind];
                  return (
                    <li
                      key={item.id}
                      className={cn(
                        "rounded-xl border p-3",
                        open
                          ? "border-border bg-card/40"
                          : "border-[#3a0a12] bg-[#0d0507]",
                      )}
                    >
                      <div className="flex items-start gap-2.5">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-primary/40 bg-primary/10 text-primary">
                          {open ? <Icon className="size-3.5" /> : <Lock className="size-3.5" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">
                            {item.title}
                          </p>
                          <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
                            {KIND_LABEL[item.kind]} ·{" "}
                            {new Date(item.createdAt).toLocaleString()}
                          </p>
                          {open ? (
                            item.file ? (
                              <RiftFileView item={item} />
                            ) : (
                              <p className="mt-1.5 whitespace-pre-wrap break-words rounded-lg border border-border bg-background/60 px-2.5 py-2 text-[12px] leading-5">
                                {item.body}
                              </p>
                            )
                          ) : (
                            <p className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-[#3a0a12] bg-[#120709] px-2.5 py-2 font-mono text-[10px] uppercase tracking-widest text-[#ff7a84]">
                              <Clock className="size-3" aria-hidden />
                              sealed · opens in{" "}
                              {formatRemaining((item.unlockAt ?? now) - now)}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            deleteRiftItem(account, item.id);
                            setItems((current) =>
                              current.filter((row) => row.id !== item.id),
                            );
                          }}
                          aria-label={`Delete ${item.title}`}
                          className="shrink-0 cursor-pointer rounded-md border border-border p-1 text-muted-foreground transition-colors hover:text-destructive"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                      {!open && (
                        <p className="mt-2 font-mono text-[9px] uppercase tracking-widest text-muted-foreground/70">
                          the passcode alone cannot open a time-locked drop
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
