import { formatBytes } from "@/lib/format";
import { saveBlob } from "@/lib/zip";
import { snapdom } from "@zumer/snapdom";
import { FileText, Ghost } from "lucide-react";
import { forwardRef, useState, type RefObject } from "react";
import { toast } from "sonner";

export interface GhostCardContent {
  toTag: string;
  body?: string;
  attachment?: {
    fileName: string;
    mime: string;
    originalSize: number;
    compressedSize: number;
    onDeviceOnly: boolean;
  };
  colorSeed: number;
  createdAt: number;
}

/** Deterministic neon hue pair for the card backdrop. */
function palette(seed: number) {
  const hue = ((seed % 360) + 360) % 360;
  const hue2 = (hue + 120) % 360;
  return {
    glowA: `hsl(${hue} 100% 55%)`,
    glowB: `hsl(${hue2} 100% 60%)`,
    accent: `hsl(${hue} 100% 65%)`,
  };
}

/**
 * Cyberpunk share card for an anonymous Ghost Drop. Rendered with inline
 * styles (solid colors + gradients) so a snapdom rasterization reproduces it
 * pixel-perfectly in the exported PNG.
 */
export const GhostCard = forwardRef<HTMLDivElement, GhostCardContent>(
  function GhostCard({ toTag, body, attachment, colorSeed, createdAt }, ref) {
    const p = palette(colorSeed);
    const date = new Date(createdAt);
    const dateLabel = `${date.toLocaleDateString(undefined, {
      day: "2-digit",
      month: "short",
    })} · ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

    return (
      <div
        ref={ref}
        style={{
          width: 380,
          maxWidth: "88vw",
          position: "relative",
          overflow: "hidden",
          borderRadius: 20,
          border: "1px solid #1E2638",
          background: "#000000",
          color: "#E8F4FF",
          fontFamily:
            "'Inter', ui-sans-serif, system-ui, -apple-system, sans-serif",
          boxShadow: `0 0 0 1px ${p.glowA}22, 0 0 44px ${p.glowA}26`,
        }}
      >
        {/* neon backdrop */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: `radial-gradient(140% 90% at 85% -10%, ${p.glowA}2e 0%, transparent 55%), radial-gradient(120% 90% at 0% 110%, ${p.glowB}24 0%, transparent 55%)`,
          }}
        />
        {/* scanlines */}
        <div
          style={{
            position: "absolute",
            inset: 0,
            background:
              "repeating-linear-gradient(0deg, rgba(255,255,255,0.02) 0px, rgba(255,255,255,0.02) 1px, transparent 1px, transparent 3px)",
            pointerEvents: "none",
          }}
        />

        <div style={{ position: "relative", padding: "22px 22px 18px" }}>
          {/* header */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 18,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontFamily:
                  "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace",
                fontSize: 11,
                letterSpacing: "0.3em",
                color: p.accent,
                textShadow: `0 0 10px ${p.glowA}88`,
              }}
            >
              <Ghost size={15} color={p.accent} />
              GHOST DROP
            </div>
            <div
              style={{
                fontFamily:
                  "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace",
                fontSize: 9,
                letterSpacing: "0.22em",
                color: "#7C8DA6",
                border: "1px solid #1E2638",
                borderRadius: 999,
                padding: "3px 8px",
              }}
            >
              #ANONYMOUS
            </div>
          </div>

          {/* message */}
          {body ? (
            <p
              style={{
                margin: 0,
                fontSize: 19,
                lineHeight: 1.55,
                fontWeight: 500,
                color: "#E8F4FF",
                wordBreak: "break-word",
                whiteSpace: "pre-wrap",
              }}
            >
              {body}
            </p>
          ) : (
            <p
              style={{
                margin: 0,
                fontSize: 19,
                lineHeight: 1.55,
                fontWeight: 500,
                color: "#7C8DA6",
              }}
            >
              You've been ghosted a file…
            </p>
          )}

          {/* attachment chip */}
          {attachment && (
            <div
              style={{
                marginTop: 14,
                display: "flex",
                alignItems: "center",
                gap: 10,
                border: "1px solid #1E2638",
                background: "#0B0E14",
                borderRadius: 12,
                padding: "10px 12px",
              }}
            >
              <FileText size={16} color={p.accent} />
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontFamily:
                      "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace",
                    fontSize: 11,
                    fontWeight: 600,
                    color: "#E8F4FF",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {attachment.fileName}
                </div>
                <div
                  style={{
                    fontFamily:
                      "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace",
                    fontSize: 9,
                    color: "#7C8DA6",
                    marginTop: 2,
                  }}
                >
                  {formatBytes(attachment.originalSize)} →{" "}
                  {formatBytes(attachment.compressedSize)} · JSZip
                </div>
              </div>
            </div>
          )}

          {/* footer */}
          <div
            style={{
              marginTop: 20,
              paddingTop: 14,
              borderTop: "1px solid #1E2638",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontFamily:
                "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace",
              fontSize: 11,
            }}
          >
            <span style={{ color: p.accent, textShadow: `0 0 8px ${p.glowA}66` }}>
              → {toTag}
            </span>
            <span style={{ color: "#7C8DA6" }}>{dateLabel}</span>
          </div>
          <div
            style={{
              marginTop: 8,
              fontFamily:
                "'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace",
              fontSize: 8,
              letterSpacing: "0.34em",
              color: "#4A5568",
              textAlign: "center",
            }}
          >
            THE ARCHIVE · ZERO-TRACE · NO LOGIN
          </div>
        </div>
      </div>
    );
  },
);

/** Rasterize the card to PNG via snapdom (embeds loaded fonts for fidelity). */
async function cardToBlob(el: HTMLElement): Promise<Blob> {
  return await snapdom.toBlob(el, {
    scale: 2,
    backgroundColor: "#000000",
    embedFonts: true,
  });
}

export function useGhostCardExport(
  cardRef: RefObject<HTMLElement | null>,
  fileNamePrefix = "ghost-drop",
) {
  const [busy, setBusy] = useState(false);

  const withCard = async (fn: (el: HTMLElement) => Promise<void>) => {
    const el = cardRef.current;
    if (!el || busy) return;
    setBusy(true);
    try {
      await fn(el);
    } catch (err) {
      console.warn("[ghost-card] export failed:", err);
      toast.error("Could not render the card", {
        description: "Try again in a moment.",
      });
    } finally {
      setBusy(false);
    }
  };

  const download = () =>
    withCard(async (el) => {
      const blob = await cardToBlob(el);
      saveBlob(blob, `${fileNamePrefix}-${Date.now()}.png`);
      toast.success("Card saved", { description: "ghost-drop.png" });
    });

  const share = () =>
    withCard(async (el) => {
      const blob = await cardToBlob(el);
      const file = new File([blob], `${fileNamePrefix}.png`, {
        type: "image/png",
      });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: "Ghost Drop" });
        return;
      }
      saveBlob(blob, `${fileNamePrefix}-${Date.now()}.png`);
      toast.info("Sharing not supported here", {
        description: "Saved the card image instead.",
      });
    });

  return { download, share, busy };
}
