import {
  Coins,
  Infinity as InfinityIcon,
  Music4,
  Pause,
  Play,
  RotateCcw,
  Send,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import {
  EXPERIENCES,
  EXPERIENCE_SECTIONS,
  experiencesInSection,
} from "@/lib/experiences";
import {
  formatTrackSize,
  getExperienceAudio,
  listCustomTracks,
  saveExperienceTrack,
  type StoredExperienceTrack,
} from "@/lib/experience-audio";
import {
  dungeonMasterAdjust,
  getAccount,
  getDmActions,
  listEconomyAccounts,
  subscribeEconomy,
  type DmAction,
} from "@/lib/economy";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Master Controls → Background Music.
 *
 * One row per specialised UI. Each row plays that UI's default bed (or the
 * uploaded replacement), accepts an upload, and can revert to the default.
 * Volume and mute apply to whichever row is playing.
 */
export function MasterMusicCard() {
  const engine = getExperienceAudio();
  const state = useSyncExternalStore(engine.subscribe, engine.getSnapshot, () =>
    engine.getSnapshot(),
  );
  const [tracks, setTracks] = useState<StoredExperienceTrack[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = () => {
    void listCustomTracks().then(setTracks);
  };

  useEffect(() => {
    refresh();
  }, []);

  const trackFor = (id: string) => tracks.find((track) => track.id === id) ?? null;

  const upload = async (id: string, label: string, file: File | undefined) => {
    if (!file) return;
    setBusyId(id);
    try {
      await saveExperienceTrack(id, file);
      refresh();
      toast.success(`Background music replaced for ${label}`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not save that track",
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="glass rounded-2xl border-primary/30 p-4 sm:p-5" aria-label="Background music per UI">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Music4 className="size-4 text-primary" />
        Background Music
        <span className="rounded-full bg-primary/15 px-2 py-0.5 font-mono text-[10px] uppercase text-primary">
          per UI
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Every UI ships with a default background bed. Upload or change the track
        for any UI here; revert restores the default. Uploads stay on this device.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background/60 p-3">
        <button
          type="button"
          onClick={() => {
            if (state.playing) engine.pause();
            else if (state.experienceId) void engine.play(state.experienceId);
            else void engine.play(EXPERIENCES[0].id);
          }}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary/60 bg-primary/10 px-3 py-1.5 font-mono text-xs text-primary transition-colors hover:bg-primary/20"
        >
          {state.playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
          {state.playing ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          onClick={() => engine.toggleMute()}
          aria-pressed={state.muted}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 font-mono text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          {state.muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
          {state.muted ? "Muted" : "Sound on"}
        </button>
        <label className="flex min-w-[10rem] flex-1 items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            vol
          </span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(state.volume * 100)}
            onChange={(event) => engine.setVolume(Number(event.target.value) / 100)}
            aria-label="Background music volume"
            className="h-1.5 w-full cursor-pointer accent-[var(--primary)]"
          />
        </label>
        {state.error && (
          <p className="w-full font-mono text-[10px] text-destructive">{state.error}</p>
        )}
      </div>

      <div className="mt-3 space-y-4">
        {EXPERIENCE_SECTIONS.map((section) => (
          <div key={section.id}>
            <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
              {section.label}
            </p>
            <ul className="mt-1.5 space-y-1.5">
              {experiencesInSection(section.id).map((ui) => {
                const custom = trackFor(ui.id);
                const isPlaying =
                  state.playing && state.experienceId === ui.id;
                return (
                  <li
                    key={ui.id}
                    className={cn(
                      "flex flex-wrap items-center gap-2 rounded-xl border px-2.5 py-2",
                      isPlaying
                        ? "border-primary/50 bg-primary/10"
                        : "border-border/70 bg-card/50",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold">{ui.name}</p>
                      <p className="truncate font-mono text-[10px] text-muted-foreground">
                        {custom
                          ? `${custom.name} · ${formatTrackSize(custom.bytes)}`
                          : ui.defaultTrack}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void engine.toggle(ui.id)}
                      aria-label={`${isPlaying ? "Pause" : "Play"} ${ui.name} background music`}
                      className="cursor-pointer rounded-lg border border-border p-1.5 text-muted-foreground transition-colors hover:text-primary"
                    >
                      {isPlaying ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                    </button>
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2 py-1.5 font-mono text-[10px] text-muted-foreground transition-colors hover:text-primary">
                      <Upload className="size-3" />
                      {busyId === ui.id ? "Saving…" : custom ? "Change" : "Upload"}
                      <input
                        type="file"
                        accept="audio/*"
                        className="hidden"
                        onChange={(event) => {
                          void upload(ui.id, ui.name, event.target.files?.[0]);
                          event.target.value = "";
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        void engine.revertToDefault(ui.id).then(() => {
                          refresh();
                          toast.success(`${ui.name} back on its default track`);
                        });
                      }}
                      aria-label={`Revert ${ui.name} to default music`}
                      className="cursor-pointer rounded-lg border border-border p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <RotateCcw className="size-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Master Controls → Dungeon Master Coin Authority.
 *
 * The Dungeon Master holds unlimited coins: granting and deducting never
 * touches the DM's own balance. Every action is validated (numeric, positive,
 * sufficient funds for a deduction) and logged with timestamp, target, amount
 * and reason.
 */
export function DungeonMasterCoinsCard() {
  const { user } = useAuth();
  const actor = user?.tag ?? "@master";
  useSyncExternalStore(subscribeEconomy, getDmActions, getDmActions);
  const actions = getDmActions();
  const accounts = listEconomyAccounts();

  const [target, setTarget] = useState("");
  const [mode, setMode] = useState<"gift" | "deduct">("gift");
  const [allowOverdraft, setAllowOverdraft] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const cleanTarget = target.trim().replace(/^@+/, "");
  const targetBalance = cleanTarget ? getAccount(cleanTarget).balance : null;

  const submit = () => {
    const result = dungeonMasterAdjust({
      actor,
      target,
      mode,
      amount,
      note,
      allowOverdraft: mode === "deduct" ? allowOverdraft : undefined,
    });
    if (!result.ok) {
      toast.error(result.reason ?? "Could not apply that change");
      return;
    }
          toast.success(
      `${mode === "gift" ? "Gifted" : "Deducted"} ${amount} coins ${
        mode === "gift" ? "to" : "from"
      } @${cleanTarget} · balance ${
        Number.isFinite(result.balance ?? 0)
          ? (result.balance as number).toLocaleString()
          : "∞"
      }`,
    );
    setAmount("");
    setNote("");
  };

  return (
    <section className="glass rounded-2xl border-[var(--neon-2)]/40 p-4 sm:p-5" aria-label="Dungeon Master coin authority">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Coins className="size-4 text-[var(--neon-2)]" />
        Dungeon Master Coin Authority
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--neon-2)]/15 px-2 py-0.5 font-mono text-[10px] uppercase text-[var(--neon-2)]">
          <InfinityIcon className="size-3" /> unlimited
        </span>
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Send or deduct any amount for any account. The Dungeon Master balance is
        never charged; every action is logged below.
      </p>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            target @tag
          </span>
          <input
            value={target}
            onChange={(event) => setTarget(event.target.value.slice(0, 64))}
            placeholder="@Zarif_Sarker"
            aria-label="Target account tag"
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-[var(--neon-2)]"
          />
        </label>
        <label className="block">
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            amount
          </span>
          <input
            value={amount}
            onChange={(event) => setAmount(event.target.value.slice(0, 16))}
            inputMode="decimal"
            placeholder="250"
            aria-label="Coin amount"
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus:border-[var(--neon-2)]"
          />
        </label>
        <label className="block sm:col-span-2">
          <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            note / reason
          </span>
          <input
            value={note}
            onChange={(event) => setNote(event.target.value.slice(0, 120))}
            placeholder="Streak reward, event prize, correction…"
            aria-label="Reason for the coin change"
            className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs outline-none focus:border-[var(--neon-2)]"
          />
        </label>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {mode === "deduct" && (
          <label className="inline-flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
            <input
              type="checkbox"
              checked={allowOverdraft}
              onChange={(event) => setAllowOverdraft(event.target.checked)}
              aria-label="Allow deduction to push the balance below zero"
              className="size-3.5 accent-[var(--neon-2)]"
            />
            allow overdraft (below zero)
          </label>
        )}
        <div className="flex gap-1 rounded-lg border border-border p-0.5">
          {(["gift", "deduct"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setMode(option)}
              aria-pressed={mode === option}
              className={cn(
                "cursor-pointer rounded-md px-2.5 py-1 font-mono text-[11px] capitalize transition-colors",
                mode === option
                  ? option === "gift"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-destructive/20 text-destructive"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option === "gift" ? "gift" : "deduct"}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={submit}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--neon-2)]/60 bg-[var(--neon-2)]/10 px-3 py-1.5 font-mono text-xs font-semibold text-[var(--neon-2)] transition-colors hover:bg-[var(--neon-2)]/20"
        >
          <Send className="size-3.5" />
          {mode === "gift" ? "Send gift" : "Deduct coins"}
        </button>
        {targetBalance !== null && (
          <span className="font-mono text-[10px] text-muted-foreground">
            @{cleanTarget} holds {targetBalance.toLocaleString()} coins
          </span>
        )}
      </div>

      {accounts.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {accounts.slice(0, 8).map(({ key, account }) => (
            <button
              key={key}
              type="button"
              onClick={() => setTarget(`@${key}`)}
              className="cursor-pointer rounded-full border border-border px-2 py-1 font-mono text-[10px] text-muted-foreground transition-colors hover:border-[var(--neon-2)]/50 hover:text-foreground"
            >
              @{key} · {account.balance}
            </button>
          ))}
        </div>
      )}

      <div className="mt-3">
        <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted-foreground">
          action log
        </p>
        {actions.length === 0 ? (
          <p className="mt-1.5 rounded-lg border border-dashed border-border px-3 py-4 text-center text-[11px] text-muted-foreground">
            No Dungeon Master coin actions yet.
          </p>
        ) : (
          <ul className="mt-1.5 space-y-1">
            {actions.slice(0, 10).map((action: DmAction) => (
              <li
                key={action.id}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border/70 bg-card/50 px-2.5 py-1.5 font-mono text-[11px]"
              >
                <span
                  className={
                    action.mode === "gift" ? "text-emerald-400" : "text-destructive"
                  }
                >
                  {action.mode === "gift" ? "+" : "−"}
                  {action.amount}
                </span>
                <span className="text-foreground">{action.target}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {action.note}
                </span>
                <span className="text-muted-foreground/70">
                  {timeAgo(action.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
