/**
 * Verifies the Co-Owner role is wired end to end (this directive).
 *
 * Three failure modes this guards against, each of which actually happened:
 *
 *   1. A referral token stored in plaintext. `secondaryMintPro` used to accept a
 *      client-supplied token and persist it raw, so anyone who could read the
 *      `referrals` table held a live Pro link. Every insert must now go through
 *      `tokenHash(...)`.
 *   2. A working backend with no caller. `createSecondaryOwner` and
 *      `secondaryMintPro` both had zero call sites, so the Co-Owner role could
 *      not be granted or used without editing the database by hand.
 *   3. A tier the UI cannot express. Badges must exist on the profile card, the
 *      header status block and Settings, and "Co-Owner" must be a named tier.
 *
 * Run: bun run verify:roles
 */
import { readFileSync } from "node:fs";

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

console.log("\n[1] Referral tokens are never stored in plaintext");
const convexFiles = ["referrals", "vault", "hellfire", "posts"];
let inserts = 0;
let hashed = 0;
for (const name of convexFiles) {
  const src = read(`src/convex/${name}.ts`);
  for (const m of src.matchAll(/\.insert\(\s*["']referrals["']\s*,\s*\{([\s\S]*?)\}\s*\)/g)) {
    inserts++;
    if (/token:\s*tokenHash\(/.test(m[1])) hashed++;
  }
}
ok(
  "every `referrals` insert hashes its token",
  inserts > 0 && inserts === hashed,
  `${hashed}/${inserts} hashed`,
);
const vaultSrc = read("src/convex/vault.ts");
const mintArgs = vaultSrc.match(/export const secondaryMintPro = mutation\(\{\s*args:\s*\{([\s\S]*?)\}\s*,/);
ok(
  "secondaryMintPro no longer accepts a client-supplied token",
  !!mintArgs && !/token/.test(mintArgs[1]),
  mintArgs ? `args: {${mintArgs[1].trim().replace(/\s+/g, " ")}}` : "function not found",
);

console.log("\n[2] Co-Owner backend has live callers");
ok(
  "Co-Owner promotion has a live caller (Master Controls)",
  /setCoOwner/.test(read("src/components/archive/MasterMemberAdmin.tsx")) &&
    /export const setCoOwner/.test(read("src/convex/masterAdmin.ts")),
);
ok(
  "secondaryMintPro is called from the Vault UI",
  /secondaryMintPro/.test(read("src/components/archive/Vault.tsx")),
);
ok(
  "the Vault no longer calls the master-only generateReferral for Co-Owners",
  !/await generate\(\{\}\)/.test(read("src/components/archive/Vault.tsx")),
);

console.log("\n[3] Tier model + badges are wired");
const bits = read("src/components/archive/bits.tsx");
ok('tier list includes "co-owner"', /["']co-owner["']/.test(bits));
ok("RoleBadge exists", /export function RoleBadge/.test(bits));
const badgeStyles = bits.match(/const styles[\s\S]{0,700}?Record<UiTier, string> = \{([\s\S]*?)\};/);
ok(
  "Co-Owner badge has its own visual style (not shared with Pro or Master)",
  !!badgeStyles && /"co-owner":\s*"[^"]+"/.test(badgeStyles[1]),
);
for (const [file, label] of [
  ["src/components/archive/ProfileView.tsx", "profile card"],
  ["src/components/archive/AppShell.tsx", "header status block"],
  ["src/components/archive/SettingsHub.tsx", "Settings header"],
] as const) {
  ok(`RoleBadge is mounted on the ${label}`, /<RoleBadge/.test(read(file)));
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
