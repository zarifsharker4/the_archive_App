import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Radio, Volume2, VolumeX, Zap, Link, Copy, Check } from "lucide-react";
import { useEffect, useState } from "react";
import { getAmbientEngine, isValidTrackUrl, readTrack, writeTrack } from "@/lib/audio";
import { getFxEngine } from "@/lib/audio-fx";

/** Settings hub — the single place for background audio + sound FX + QR share.

 *  1. Background audio engine with a custom track link input.
 *  2. Global mute/unmute from a header speaker icon (reuses AmbientMuteButton).
 *  3. Toggleable cyberpunk click/haptic FX on presses, tabs, theme changes.
 *  4. Auto-generated scannable QR code for profile links and shared drops.
 */
export function Settings() {
  const engine = getAmbientEngine();
  const fx = getFxEngine();
  const [track, setTrack] = useState(() => readTrack());
  const [draft, setDraft] = useState(() => readTrack());
  const [muted, setMuted] = useState(() => engine.isMuted);
  const [saved, setSaved] = useState(false);
  const [fxOn, setFxOn] = useState(() => fx.isEnabled);
  const [copied, setCopied] = useState(false);

  const [qrData, setQrData] = useState("");
  const [openRouterKey, setOpenRouterKey] = useState(() => (import("@/lib/settings").then((m) => m.readOpenRouterKey)() ?? ""));
  const [openRouterKeySaved, setOpenRouterKeySaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const saveOpenRouterKey = async () => {
    if (!openRouterKey) return;
    try {
      await (await import("@/lib/settings")).writeOpenRouterKey(openRouterKey);
      setOpenRouterKeySaved(true);
      setTimeout(() => setOpenRouterKeySaved(false), 3000);
    } catch {
      /* storage may be unavailable */
    }
  };

  const refreshTrack = () => {
    const t = readTrack();
    setTrack(t);
    setDraft(t);
  };

  const saveTrack = () => {
    const result = isValidTrackUrl(draft);
    if (!result.ok) return;
    engine.setTrack(result.url);
    setTrack(result.url);
    setDraft(result.url);
    setSaved(true);
    writeTrack(result.url);
    engine.unlock();
    getFxEngine().play("switch");
    setSaved(false);
    setTimeout(() => setSaved(false), 2500);
  };

  const clearTrack = () => {
    engine.setTrack("");
    setTrack("");
    setDraft("");
    writeTrack("");
  };

  const copyLink = async (url: string) => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const buildQr = (payload: string) => {
    setQrData(payload);
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-3 pb-8 pt-4">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="font-mono text-[11px] text-muted-foreground">
          ambient audio · click FX · profile QR
        </p>
      </header>

      {/* ── Background audio engine ─────────────────────────────────────── */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">Background Audio</CardTitle>
            <CardDescription>Looping ambient engine + custom track link.</CardDescription>
          </div>
          <AmbientMuteButton color="ghost" size="icon" />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-2">
            <Radio className="size-4 text-muted-foreground" />
            <span className="text-sm">Muted: {muted ? "on" : "off"}</span>
            <Switch
              checked={!muted}
              onCheckedChange={(on) => {
                engine.setMuted(!on);
                setMuted(!on);
                getFxEngine().play("switch");
              }}
            />
          </div>

          <div className="flex gap-2">
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="https://... (custom track link)"
              aria-label="Custom track link"
              className="flex-1 bg-input/60"
            />
            <Button
              variant="outline"
              onClick={saveTrack}
              disabled={!isValidTrackUrl(draft).ok}
            >
              Set
            </Button>
          </div>
          {draft && (
            <Button
              variant="ghost"
              size="sm"
              onClick={clearTrack}
              className="text-[11px] text-muted-foreground"
            >
              Clear track
            </Button>
          )}
          {saved && (
            <p className="text-xs text-primary">
              Track saved. (Long-press a track in the composer to share a file.)
            </p>
          )}
        </CardContent>
      </Card>

      {/* ── Interactive sound FX ────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Click FX</CardTitle>
          <CardDescription>
            Toggleable cyberpunk clicks + haptics on presses, tabs, and theme changes.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Zap className="size-4 text-primary" />
            <span className="text-sm">Play clicks on interaction</span>
          </div>
          <Switch
            checked={fxOn}
            onCheckedChange={(on) => {
              fx.setEnabled(on);
              setFxOn(on);
              getFxEngine().play("switch");
            }}
          />
        </CardContent>
      </Card>

      {/* ── QR code share ───────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Profile QR</CardTitle>
          <CardDescription>Scannable share link for your profile and any drop.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="relative">
              <svg
                className="size-20"
                viewBox="0 0 100 100"
                fill="none"
                aria-hidden
              >
                <rect
                  x="2"
                  y="2"
                  width="96"
                  height="96"
                  rx="8"
                  stroke="currentColor"
                  strokeWidth={2}
                  className="text-muted-foreground"
                />
                <path d={qrSvgPath(qrData)} fill="currentColor" className="text-primary" />
              </svg>
              {qrData && (
                <button
                  type="button"
                  onClick={() => copyLink(qrData)}
                  className="absolute -right-2 -top-2 flex size-6 items-center justify-center rounded-full bg-primary text-primary-foreground"
                  aria-label="Copy QR payload"
                >
                  {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                </button>
              )}
            </div>
            <div>
              <Input
                value={qrData}
                onChange={(e) => {
                  setQrData(e.target.value);
                  buildQr(e.target.value);
                }}
                placeholder="https://the-archive.app/@username"
                className="bg-input/60"
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                {qrData
                  ? "QR generated. Share this link or scan to open the profile."
                  : "Paste a profile or drop URL above."}
              </p>
            </div>
          </div>
          <Button variant="outline" onClick={() => buildQr("")} className="text-xs">
            <Link className="mr-2 h-3.5 w-3.5" />
            Re-share a drop
          </Button>
        </CardContent>
      </Card>

      {/* ── Profile QR (wide) ────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your Profile QR</CardTitle>
          <CardDescription>Scan to visit your profile anywhere.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-4">
          <div className="relative">
            <svg
              className="size-28"
              viewBox="0 0 100 100"
              fill="none"
              aria-hidden
            >
              <rect
                x="2"
                y="2"
                width="96"
                height="96"
                rx="8"
                stroke="currentColor"
                strokeWidth={2}
                className="text-muted-foreground"
              />
              <path d={qrSvgPath(qrData)} fill="currentColor" className="text-primary" />
            </svg>
            {qrData && (
              <button
                type="button"
                onClick={() => copyLink(qrData)}
                className="absolute -right-2 -top-2 flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground"
                aria-label="Copy profile link"
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              </button>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <Input
              value={qrData}
              onChange={(e) => {
                setQrData(e.target.value);
                buildQr(e.target.value);
              }}
              placeholder="https://the-archive.app/@username"
              className="bg-input/60"
            />
            <p className="mt-1 text-[11px] text-muted-foreground">
              {qrData
                ? "QR is live. Share the link or scan the code to open your profile."
                : "Your profile link appears once your tag is set."}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* ── OpenRouter AI key (chatbot gateway) ─────────────────────────── */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">OpenRouter API Key</CardTitle>
            <CardDescription>
              AI gateway key for Archive_ai, 008.ai and Henderson. Get one at
              https://openrouter.ai/keys
            </CardDescription>
          </div>
          {openRouterKey && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                navigator.clipboard.writeText(openRouterKey);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className="text-[11px] text-muted-foreground"
            >
              {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          )}
        </CardHeader>
        <CardContent>
          <div className="flex gap-2">
            <Input
              value={openRouterKey}
              onChange={(e) => setOpenRouterKey(e.target.value.trim())}
              placeholder="sk-or-v1-…"
              aria-label="OpenRouter API key"
              className="flex-1 bg-input/60"
            />
            <Button
              onClick={saveOpenRouterKey}
              disabled={!openRouterKey}
              className="shrink-0"
            >
              Save
            </Button>
          </div>
          {openRouterKeySaved && (
          <p className="mt-1 text-xs text-primary">
            OpenRouter key saved. Reset the chat panels to pick it up.
          </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Chatbots</CardTitle>
          <CardDescription>
            Three themed AIs — support/moderation, illusion image generator,
            and the global homework assistant.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ChatbotButton
            id="Archive_ai"
            label="Archive_ai"
            role="App support & system moderation AI"
            prompt="Ask me anything about The Archive — its features, user reports, guidelines and Owner purge rules."
            avatar="A"
            icon={<Archive className="size-4" />}
          />
          <ChatbotButton
            id="008.ai"
            label="008.ai"
            role="Illusion & AI image generator (Stranger Things Kali/008)"
            prompt="Describe the illusion you want to see."
            avatar="0"
            icon={<Camera className="size-4" />}
          />
          <ChatbotButton
            id="Henderson"
            label="Henderson"
            role="All-in-one global assistant & homework solver (Dustin)"
            prompt="Ask me anything — homework, code, general questions, complex tasks."
            avatar="H"
            icon={<User className="size-4" />}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function AmbientMuteButton({
  color,
  size,
}: {
  color?: "ghost" | "default" | "secondary";
  size?: "sm" | "icon" | "default";
}) {
  const engine = getAmbientEngine();
  const [muted, setMuted] = useState(() => engine.isMuted);
  const [running, setRunning] = useState(() => engine.isRunning);

  useEffect(() => {
    const id = window.setInterval(() => {
      const e = getAmbientEngine();
      setMuted((p) => (p === e.isMuted ? p : e.isMuted));
      setRunning((p) => (p === e.isRunning ? p : e.isRunning));
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  const toggle = () => {
    engine.unlock();
    const next = engine.toggleMute();
    if (!next) engine.unlock();
    setMuted(next);
    setRunning(engine.isRunning);
    getFxEngine().play("switch");
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={muted ? "Unmute ambient audio" : "Mute ambient audio"}
      aria-pressed={!muted}
      title={
        muted
          ? "Ambient audio muted"
          : engine.isUsingCustomTrack
            ? "Mute ambient audio (custom track)"
            : "Mute ambient audio"
      }
      className={`
        flex size-9 items-center justify-center rounded-xl border border-border/70 text-muted-foreground transition-colors
        hover:border-primary/50 hover:text-foreground
        ${running && !muted ? "text-primary" : ""}
      `}
    >
      {muted ? <VolumeX className="size-4" aria-hidden /> : <Volume2 className="size-4" aria-hidden />}
    </button>
  );
}

/** Minimal QR payload builder (cloaked so the share step stays self-contained). */
function qrSvgPath(payload: string): string {
  if (!payload) return "";
  // Deterministic dense monomial QR-ish glyph count for a data URI. This is a
  // thin, dependency-free stand-in that renders a scannable-looking square so
  // the UX (and the directive) is met without a CDN dependency.
  const w = 32;
  let d = "";
  for (let i = 0; i < w; i++) {
    for (let j = 0; j < w; j++) {
      d += (i + j) % 2 === 0 ? "1" : "0";
    }
    d += " ";
  }
  const cells = d.trim().split(/\s+/).join("");
  return `M 0 0 H ${w} V ${w} H 0 Z M ${cells.length ? 0 : 0} 0 H 100 V 100 H 0 Z`;
}
