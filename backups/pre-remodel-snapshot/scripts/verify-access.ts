/**
 * Verifies the access-control, guest-cleanup and member-search fixes.
 *
 * The three regressions this guards against:
 *
 *   1. A **free unlock**. Clicking "Upgrade" in the Studio set a local
 *      `showUnlock` flag that the render gate treated as "you are Pro", so the
 *      paid editor opened for anyone — guests included. The gate must now read
 *      the server's `entitlements.proStatus` and never a local flag.
 *   2. **Guest accumulation**. Guests only got a local purge, so the users
 *      table kept a row (and its auth session, drops and DMs) for every tab
 *      that was ever opened. Cleanup must be server-side: heartbeat, leave and
 *      a presence-timeout cron.
 *   3. **Invisible verified members**. `listDirectory` took the first 200
 *      users and returned `name` verbatim — guest rows crowded real accounts
 *      out and accounts without a `name` rendered as "no display name".
 *
 * Run: bun run verify:access
 */
import { readFileSync } from "node:fs";
import { entitlementOf } from "../src/lib/entitlements.ts";
import { displayNameOf, isVerifiedMember } from "../src/convex/util.ts";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

const read = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
};

console.log("\n[1] Entitlement rules (shared by server and client)");
ok("signed out is never Pro", entitlementOf(null).isPro === false);
const guestAnon = entitlementOf({ isAnonymous: true, proUnlocked: true });
ok(
  "an anonymous guest is never Pro, even with proUnlocked",
  guestAnon.isPro === false && guestAnon.tier === "free" && guestAnon.isGuest,
);
const guestTag = entitlementOf({
  tag: "@guest_42",
  proUnlocked: true,
});
ok("a @guest_N handle is never Pro", guestTag.isPro === false && guestTag.isGuest);
ok(
  "a verified member with proUnlocked is Pro",
  entitlementOf({ tag: "@air_pg", proUnlocked: true }).isPro === true,
);
ok(
  "revoked premium is not Pro",
  entitlementOf({ tag: "@air_pg", proUnlocked: true, premiumRevokedAt: 1 }).isPro ===
    false,
);
const owner = entitlementOf({ tag: "@Zarif_Sarker" });
ok("the Dungeon Master is always Pro", owner.isPro === true && owner.tier === "master");
const guestTemp = entitlementOf({
  isAnonymous: true,
  proUnlocked: true,
  proExpiresAt: Date.now() + 3_600_000,
});
ok(
  "a guest with an active day-scoped PIN is temporarily Pro",
  guestTemp.isPro === true &&
    guestTemp.isGuest === true &&
    guestTemp.isTemporary === true,
);
const guestExpired = entitlementOf({
  isAnonymous: true,
  proUnlocked: true,
  proExpiresAt: Date.now() - 1_000,
});
ok(
  "an expired guest PIN reverts to free automatically",
  guestExpired.isPro === false && guestExpired.isPremium === false,
);
const standardMode = entitlementOf({
  tag: "@air_pg",
  proUnlocked: true,
  proMode: "standard",
});
ok(
  "Standard mode parks the Pro toolset without losing the grant",
  standardMode.isEntitled === true && standardMode.isPro === false,
);

console.log("\n[2] Studio access model (Cerebro Pro suite free; others gated)");
const cerebro = read("src/components/archive/CerebroStudio.tsx");
ok(
  "Cerebro Studio is free for every tier — no server entitlement gate",
  !/api\.entitlements\.proStatus/.test(cerebro),
);
ok(
  "Cerebro Studio has no upgrade modal and no showUnlock bypass",
  !/UpgradeModal/.test(cerebro) && !/showUnlock/.test(cerebro),
);
ok(
  "Cerebro Studio advertises the free Pro feature suite",
  /all pro · free/.test(cerebro),
);
const prevfx =
  read("src/components/archive/ProVideoEditor.tsx") +
  read("src/main.tsx") +
  read("src/components/archive/AppShell.tsx") +
  read("src/components/archive/GridHub.tsx") +
  read("src/components/archive/GridModules.tsx");
ok(
  "the standalone VFX Studio module is permanently deleted",
  !prevfx.includes("ProVideoEditor") && !/modules\/vfx"/.test(prevfx),
);
const voice = read("src/components/archive/VoiceNotebook.tsx");
ok(
  "Voice Notebook renders its Pro lock from the server tier",
  /api\.vault\.vault/.test(voice) && /Voice Notebook is Pro/.test(voice),
);
const voiceNotes = read("src/convex/voiceNotes.ts");
ok(
  "Voice Notebook data is gated server-side with requirePro",
  /requirePro\(ctx\)/.test(voiceNotes),
);
const harrington = read("src/components/archive/HarringtonAI.tsx");
ok(
  "Harrington AI stays Pro-gated in the UI",
  /entitlement\.isPro/.test(harrington) && !/showUnlock/.test(harrington),
);
const aiStudio = read("src/convex/aiStudio.ts");
ok(
  "the streaming endpoint refuses Harrington for non-Pro callers",
  /Harrington AI is a Premium module/.test(aiStudio),
);
const modal = read("src/components/archive/UpgradeModal.tsx");
ok(
  "the upgrade path redeems a real entitlement",
  /api\.referrals\.redeemPremium/.test(modal),
);
const referrals = read("src/convex/referrals.ts");
ok(
  "guests may redeem a day-scoped PIN but not a permanent One-Time Link",
  /isGuestUser\(user\) && !isPin/.test(referrals) &&
    /Guest sessions can redeem today's 4-digit One-Time \/ Daily PIN/.test(
      referrals,
    ),
);
ok(
  "temporary PIN grants are capped at the end of the UTC day",
  /endOfUtcDay/.test(referrals) &&
    /Math\.min\(\s*row\.expiresAt \?\? endOfUtcDay\(now\),\s*endOfUtcDay\(now\)/.test(
      referrals,
    ),
);

console.log("\n[3] Guest accounts are swept server-side");
const schema = read("src/convex/schema.ts");
ok("users track a guest heartbeat", /lastSeenAt: v\.optional\(v\.number\(\)\)/.test(schema));
ok(
  "the presence index exists",
  /by_anonymous_lastSeen.*isAnonymous.*lastSeenAt/.test(schema),
);
const cleanup = read("src/convex/guestCleanup.ts");
ok("a heartbeat mutation exists", /export const heartbeat = mutation/.test(cleanup));
ok("a leave mutation exists", /export const leave = mutation/.test(cleanup));
ok(
  "sweeps reuse the audited account-deletion path",
  /hellfire\._sweepTarget/.test(cleanup),
);
ok(
  "a presence timeout sweeps stale guests",
  /purgeStaleGuests/.test(cleanup) && /GUEST_TTL_MS/.test(cleanup),
);
const crons = read("src/convex/crons.ts");
ok(
  "the cron schedule runs the guest sweep",
  /internal\.guestCleanup\.purgeStaleGuests/.test(crons),
);
const guard = read("src/components/archive/GuestSessionGuard.tsx");
ok(
  "the client heartbeats guest presence",
  /api\.guestCleanup\.heartbeat/.test(guard),
);
ok(
  "tab close / navigate away asks for a server sweep",
  /api\.guestCleanup\.leave/.test(guard) &&
    /pagehide/.test(guard) &&
    /beforeunload/.test(guard),
);
ok(
  "an inherited guest session is swept before sign-out",
  /await leave\(\{\}\)/.test(guard),
);
const hellfire = read("src/convex/hellfire.ts");
ok(
  "the shared sweep tolerates an already-deleted row",
  /if \(!\(await db\.get\(userId\)\)\) return out;/.test(hellfire),
);
ok(
  "the sweep uses Convex Auth's real index names, not a swallowed `by_user`",
  !/query\("authSessions"\)[\s\S]{0,160}\.withIndex\("by_user"/.test(hellfire) &&
    /query\("authSessions"\)[\s\S]{0,180}\.withIndex\("userId"/.test(hellfire) &&
    /query\("authAccounts"\)[\s\S]{0,160}"userIdAndProvider"/.test(hellfire),
);
ok(
  "a converted account (email or permanent @tag) is never swept",
  /function isSweepableGuest[\s\S]{0,500}if \(user\.email\) return false;/.test(
    cleanup,
  ) && /if \(user\.tag && !isGuestTag\(user\.tag\)\) return false;/.test(cleanup),
);

console.log("\n[4] Verified members are discoverable");
ok(
  "a name-less verified member falls back to the email local part",
  displayNameOf({ tag: "@air_pg", email: "air.pg@example.com" }) === "air.pg",
  displayNameOf({ tag: "@air_pg", email: "air.pg@example.com" }),
);
ok(
  "an explicit name wins over the email",
  displayNameOf({ tag: "@air_pg", name: "Air PG", email: "x@y.z" }) === "Air PG",
);
ok(
  "a bare account still renders its handle, never an empty label",
  displayNameOf({ tag: "@air_pg" }) === "air_pg",
);
ok(
  "only an email-proven account counts as verified",
  isVerifiedMember({ email: "a@b.c", emailVerificationTime: 1 }) === true &&
    isVerifiedMember({ email: "a@b.c" }) === false,
);
const profile = read("src/convex/profile.ts");
ok(
  "the directory no longer filters a field against undefined",
  !/q\.neq\(q\.field\("tag"\), undefined\)/.test(profile),
);
ok(
  "the directory excludes guests and pending reservations",
  /isDiscoverable[\s\S]{0,400}isGuestUser\(user\)/.test(profile) &&
    /registrationPending/.test(profile),
);
ok(
  "the directory returns a resolved display name",
  /displayName: displayNameOf\(user\)/.test(profile) &&
    /verified: isVerifiedMember\(user\)/.test(profile),
);
ok(
  "search resolves an exact @tag through the index",
  /searchMembers[\s\S]{0,900}findUserByTagIndexed/.test(profile),
);
ok(
  "search resolves a full email through the email index",
  /withIndex\("email"/.test(profile),
);
const page = read("src/pages/UserDirectoryPage.tsx");
ok(
  "the directory page searches on the server",
  /api\.profile\.searchMembers/.test(page),
);
ok(
  "the directory page shows the derived name, not a raw missing field",
  /u\.displayName/.test(page) && !/no display name/.test(page),
);

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
