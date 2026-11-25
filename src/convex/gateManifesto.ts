import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { isOwnerTag, requireUser } from "./util";
import { isOwnerHandle } from "../lib/entitlements";
import {
  DEFAULT_GATE_MANIFESTO,
  GATE_MANIFESTO_LIMITS,
  cleanManifestoHref,
  cleanManifestoLine,
  type GateManifestoConfig,
} from "../lib/gate-manifesto";

/**
 * BEYOND THE GATE — the manifesto master.
 *
 * One optional row keyed `beyond-the-gate.manifesto` holds:
 *   - the page copy (eyebrow, title, subtitle, body paragraphs, closing lines),
 *   - the bottom slot's slim manifesto button (label + destination),
 *   - an optional Featured Ad that replaces that button when enabled.
 *
 * The reader is public: `/beyond-the-gate` is a guest-facing page and The Grid's
 * bottom slot must render before any sign-in. Every write is Dungeon Master
 * only and re-checked server-side, so a client can never publish its own copy.
 */

const KEY = "beyond-the-gate.manifesto";

export interface GateManifestoDoc extends GateManifestoConfig {
  isCustom: boolean;
  updatedAt: number | null;
  updatedBy: string | null;
}

const DEFAULTS: GateManifestoDoc = {
  ...DEFAULT_GATE_MANIFESTO,
  isCustom: false,
  updatedAt: null,
  updatedBy: null,
};

function assertMaster(user: Doc<"users">): void {
  if (!isOwnerTag(user.tag) && !isOwnerHandle(user.tag)) {
    throw new Error("Dungeon Master privileges required.");
  }
}

/**
 * Paragraph-preserving body cleaner: normalise line endings, trim trailing
 * whitespace per line, collapse runs of blank lines and clamp the total size.
 * The public page splits on blank lines, so this is the whole paragraph model.
 */
function cleanBody(value: string | undefined): string {
  const raw = (value ?? "").replace(/\r\n?/g, "\n").slice(0, GATE_MANIFESTO_LIMITS.body);
  const clean = raw
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return clean || DEFAULT_GATE_MANIFESTO.body;
}

function rowToDoc(row: Doc<"gateManifesto">): GateManifestoDoc {
  return {
    eyebrow: row.eyebrow,
    title: row.title,
    subtitle: row.subtitle,
    body: row.body,
    closingLabel: row.closingLabel,
    signature: row.signature,
    buttonEnabled: row.buttonEnabled,
    buttonLabel: row.buttonLabel,
    buttonHref: row.buttonHref,
    featuredAdEnabled: row.featuredAdEnabled,
    adBadge: row.adBadge,
    adTitle: row.adTitle,
    adCopy: row.adCopy,
    adHref: row.adHref,
    adCtaLabel: row.adCtaLabel,
    isCustom: true,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy ?? null,
  };
}

/** Public read — falls back to the shipped copy when nothing is saved. */
export const get = query({
  args: {},
  handler: async (ctx): Promise<GateManifestoDoc> => {
    const row = await ctx.db
      .query("gateManifesto")
      .withIndex("by_key", (q) => q.eq("key", KEY))
      .first();
    if (!row) return { ...DEFAULTS };
    return rowToDoc(row);
  },
});

/**
 * Master-only: replace the whole configuration in one command.
 *
 * Every field is cleaned and clamped server-side; a cleared copy field falls
 * back to its shipped default so the manifesto can never render blank.
 */
export const set = mutation({
  args: {
    eyebrow: v.string(),
    title: v.string(),
    subtitle: v.string(),
    body: v.string(),
    closingLabel: v.string(),
    signature: v.string(),
    buttonEnabled: v.boolean(),
    buttonLabel: v.string(),
    buttonHref: v.string(),
    featuredAdEnabled: v.boolean(),
    adBadge: v.string(),
    adTitle: v.string(),
    adCopy: v.string(),
    adHref: v.string(),
    adCtaLabel: v.string(),
  },
  handler: async (ctx, args): Promise<GateManifestoDoc> => {
    const { user } = await requireUser(ctx);
    assertMaster(user);

    const config: GateManifestoConfig = {
      eyebrow: cleanManifestoLine(
        args.eyebrow,
        DEFAULT_GATE_MANIFESTO.eyebrow,
        GATE_MANIFESTO_LIMITS.eyebrow,
      ),
      title: cleanManifestoLine(
        args.title,
        DEFAULT_GATE_MANIFESTO.title,
        GATE_MANIFESTO_LIMITS.title,
      ),
      subtitle: cleanManifestoLine(
        args.subtitle,
        DEFAULT_GATE_MANIFESTO.subtitle,
        GATE_MANIFESTO_LIMITS.subtitle,
      ),
      body: cleanBody(args.body),
      closingLabel: cleanManifestoLine(
        args.closingLabel,
        DEFAULT_GATE_MANIFESTO.closingLabel,
        GATE_MANIFESTO_LIMITS.closingLabel,
      ),
      signature: cleanManifestoLine(
        args.signature,
        DEFAULT_GATE_MANIFESTO.signature,
        GATE_MANIFESTO_LIMITS.signature,
      ),
      buttonEnabled: args.buttonEnabled,
      buttonLabel: cleanManifestoLine(
        args.buttonLabel,
        DEFAULT_GATE_MANIFESTO.buttonLabel,
        GATE_MANIFESTO_LIMITS.buttonLabel,
      ),
      buttonHref: cleanManifestoHref(
        args.buttonHref,
        DEFAULT_GATE_MANIFESTO.buttonHref,
      ),
      featuredAdEnabled: args.featuredAdEnabled,
      adBadge: cleanManifestoLine(
        args.adBadge,
        DEFAULT_GATE_MANIFESTO.adBadge,
        GATE_MANIFESTO_LIMITS.adBadge,
      ),
      adTitle: cleanManifestoLine(
        args.adTitle,
        DEFAULT_GATE_MANIFESTO.adTitle,
        GATE_MANIFESTO_LIMITS.adTitle,
      ),
      adCopy: (args.adCopy ?? "")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, GATE_MANIFESTO_LIMITS.adCopy),
      // An empty ad destination is meaningful: the ad renders without a link.
      adHref: cleanManifestoHref(args.adHref, ""),
      adCtaLabel: cleanManifestoLine(
        args.adCtaLabel,
        DEFAULT_GATE_MANIFESTO.adCtaLabel,
        GATE_MANIFESTO_LIMITS.adCtaLabel,
      ),
    };

    const patch = {
      key: KEY,
      ...config,
      updatedAt: Date.now(),
      updatedBy: user.tag ?? undefined,
    };

    const existing = await ctx.db
      .query("gateManifesto")
      .withIndex("by_key", (q) => q.eq("key", KEY))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("gateManifesto", patch);
    }

    return {
      ...config,
      isCustom: true,
      updatedAt: patch.updatedAt,
      updatedBy: patch.updatedBy ?? null,
    };
  },
});

/** Master-only: drop the saved row and return to the shipped copy. */
export const reset = mutation({
  args: {},
  handler: async (ctx) => {
    const { user } = await requireUser(ctx);
    assertMaster(user);
    const row = await ctx.db
      .query("gateManifesto")
      .withIndex("by_key", (q) => q.eq("key", KEY))
      .first();
    if (row) await ctx.db.delete(row._id);
    return { ok: true as const, reset: !!row };
  },
});
