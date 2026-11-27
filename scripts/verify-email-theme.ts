/**
 * Verification for the Hawkins Lab mail theme.
 *
 * Runs the two renderers the app actually posts to the Apps Script gateway and
 * asserts every element the owner specified is present in both messages:
 *
 *   • display name "Hawkins Lab-The Archive"
 *   • the sending <APP_URL>, the support mailbox and the neon "THE ARCHIVE"
 *     emblem (the TA tile)
 *   • a large code block for the OTP, a direct link for the magic link
 *   • a fifteen-minute lifetime and the "safely ignore" reassurance
 *   • HTML-escaping of interpolated values, no external images or <style>
 *
 * Usage (bundled first, because the Convex modules use extensionless imports):
 *
 *   esbuild scripts/verify-email-theme.ts --bundle --platform=node \
 *     --format=esm --outfile=.tmp/verify-email-theme.mjs
 *   node .tmp/verify-email-theme.mjs [--out public/__email-preview]
 *
 * `--out` also writes `otp.html` and `magic.html` so the messages can be opened
 * in a browser for a visual check.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ARCHIVE_DISPLAY_NAME,
  ARCHIVE_SUPPORT_EMAIL,
  archiveAppUrl,
} from "../src/convex/emailTheme";
import { renderArchiveOtpEmail } from "../src/convex/emailOtpTemplate";
import { renderMagicLinkEmail } from "../src/convex/magicLinkTemplate";

let failures = 0;
let checks = 0;

function check(label: string, condition: boolean, detail = ""): void {
  checks += 1;
  if (condition) {
    console.log(`  PASS  ${label}`);
    return;
  }
  failures += 1;
  console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
}

function missingFrom(haystack: string, needles: string[]): string[] {
  return needles.filter((needle) => !haystack.includes(needle));
}

const appUrl = archiveAppUrl();
const support = ARCHIVE_SUPPORT_EMAIL;

console.log("\nHawkins Lab mail theme\n======================");
console.log(`app url: ${appUrl}`);
console.log(`support: ${support}\n`);

// ── E-mail OTP ────────────────────────────────────────────────────────────
const otp = renderArchiveOtpEmail({
  code: "418207",
  email: "member@example.com",
  purpose: "Sign in to The Archive through email OTP",
  expiresMinutes: 15,
});

console.log("Email OTP");
check("subject names the display name", otp.subject.startsWith(ARCHIVE_DISPLAY_NAME));
check("subject carries the code", otp.subject.includes("418207"));
const otpIdentity = missingFrom(otp.html, [
  ARCHIVE_DISPLAY_NAME,
  appUrl,
  support,
  "Hawkins National Laboratory",
  ">TA<",
  "The Archive",
]);
check(
  "html has brand, site, support and emblem",
  otpIdentity.length === 0,
  `missing ${otpIdentity.join(", ")}`,
);
check("html shows the code block", otp.html.includes("418207") && otp.html.includes("access code"));
check("html states the 15-minute lifetime", /15 minutes/.test(otp.html));
check(
  "html tells the reader it is safe to ignore",
  /safely ignore this message/i.test(otp.html),
);
check("html has no external images", !/<img\b/i.test(otp.html));
check("html has no <style> block", !/<style\b/i.test(otp.html));
check("plain text carries the code", otp.text.includes("4 1 8 2 0 7"));
check("plain text states 15 minutes", otp.text.includes("15 minutes"));
check("plain text carries the support mailbox", otp.text.includes(support));
check("no unfilled placeholder leaked", !/undefined|\[object Object\]/.test(otp.html + otp.text));

// Interpolation must be escaped, not injected.
const escaped = renderArchiveOtpEmail({
  code: "123456",
  email: "<script>alert(1)</script>@example.com",
  purpose: '<b onmouseover="x">badge</b>',
  expiresMinutes: 15,
});
check(
  "untrusted values are HTML-escaped",
  !escaped.html.includes("<script>") && escaped.html.includes("&lt;script&gt;"),
);
check("badge markup is neutralised", !escaped.html.includes("<b onmouseover"));
check("badge text still renders", escaped.html.includes("&lt;b onmouseover"));

// ── Passwordless magic link ───────────────────────────────────────────────
const token = "a".repeat(64);
const link = `https://app.example.test/auth/magic?token=${token}`;
const magic = renderMagicLinkEmail({
  link,
  expiresMinutes: 15,
  email: "member@example.com",
});

console.log("\nPasswordless magic link");
check("subject names the display name", magic.subject.startsWith(ARCHIVE_DISPLAY_NAME));
const magicIdentity = missingFrom(magic.html, [
  ARCHIVE_DISPLAY_NAME,
  appUrl,
  support,
  ">TA<",
]);
check(
  "html has brand, sending site, support and emblem",
  magicIdentity.length === 0,
  `missing ${magicIdentity.join(", ")}`,
);
check("html contains the sign-in href", magic.html.includes(`href="${link}"`));
check("html repeats the link as text", magic.html.split(link).length >= 3);
check("html labels the button", magic.html.includes("Sign in to The Archive"));
check("html states the 15-minute lifetime", /15 minutes/.test(magic.html));
check(
  "html tells the reader it is safe to ignore",
  /safely ignore this message/i.test(magic.html),
);
check("html has no external images", !/<img\b/i.test(magic.html));
check("html has no <style> block", !/<style\b/i.test(magic.html));
check("plain text carries the link", magic.text.includes(link));
check("plain text states 15 minutes", magic.text.includes("15 minutes"));
check("no unfilled placeholder leaked", !/undefined|\[object Object\]/.test(magic.html + magic.text));

// ── Configured origins ────────────────────────────────────────────────────
// The live deployment carries APP_SITE_URL=https://<deployment>.convex.site.
// That is the backend, not the app: a mailed /auth/magic link built from it
// would have no route. The theme must fall back to the canonical frontend.
process.env.APP_SITE_URL = "https://dashing-duck-771.convex.site";
const guarded = renderArchiveOtpEmail({
  code: "999111",
  email: "member@example.com",
  purpose: "Guard check",
  expiresMinutes: 15,
});
check(
  "backend APP_SITE_URL is ignored for mailed links",
  guarded.html.includes("https://thearchiveapp.vercel.app") &&
    !/convex\.(site|cloud)/.test(guarded.html),
);
process.env.APP_SITE_URL = "https://staging.example.test";
const overridden = renderArchiveOtpEmail({
  code: "999222",
  email: "member@example.com",
  purpose: "Override check",
  expiresMinutes: 15,
});
check(
  "a real frontend override is honoured",
  overridden.html.includes("https://staging.example.test"),
);
process.env.APP_SITE_URL = appUrl;

// ── Optional browser previews ─────────────────────────────────────────────
const outIndex = process.argv.indexOf("--out");
if (outIndex !== -1) {
  const dir = process.argv[outIndex + 1] ?? ".tmp/email-preview";
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "otp.html"), otp.html, "utf8");
  writeFileSync(join(dir, "magic.html"), magic.html, "utf8");
  console.log(`\nWrote previews to ${dir}/otp.html and ${dir}/magic.html`);
}

console.log(`\n${checks - failures}/${checks} checks passed.`);
if (failures > 0) {
  console.error(`${failures} check(s) failed.`);
  process.exit(1);
}
process.exit(0);
