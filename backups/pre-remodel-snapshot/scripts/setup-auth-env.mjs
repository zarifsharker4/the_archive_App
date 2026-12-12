#!/usr/bin/env node
/**
 * Sets up the Convex Auth deployment environment variables:
 *
 *   JWT_PRIVATE_KEY — RS256 PKCS#8 private key the backend signs session JWTs with
 *   JWKS            — the matching public key set, used to validate those JWTs
 *   SITE_URL        — redirect base for email/OTP flows (https://<deployment>.convex.site)
 *   CONVEX_SITE_URL — token issuer; only set when missingAbsent is fine — skip if already configured
 *
 * Why: `npx convex deploy` does NOT create these on a fresh deployment. Without
 * JWT_PRIVATE_KEY every sign-in that mints a token fails with
 * "Missing environment variable `JWT_PRIVATE_KEY`" — that broke guest sign-in
 * AND the Dungeon Master backdoor with zero code errors.
 *
 * Usage (machine authenticated to Convex, e.g. `npx convex login`, or a deploy
 * key with deployment:env:write):
 *
 *   node scripts/setup-auth-env.mjs
 *   node scripts/setup-auth-env.mjs --site-url https://<deployment>.convex.site
 *
 * Secret values are generated locally and pushed straight to the deployment.
 * They are never printed and never written into the repository.
 */

import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";

const PINNED_SITE_URL = "https://dashing-duck-771.convex.site";

function siteUrl() {
  const flagIndex = process.argv.indexOf("--site-url");
  if (flagIndex !== -1 && process.argv[flagIndex + 1]) {
    return process.argv[flagIndex + 1];
  }
  if (process.env.SITE_URL) return process.env.SITE_URL;
  if (process.env.CONVEX_SITE_URL) return process.env.CONVEX_SITE_URL;
  return PINNED_SITE_URL;
}

function convexEnvSet(name, value) {
  // argv is passed directly (no shell), and `--` stops commander from
  // mishearing a PEM body as an option flag when a value starts with "-".
  const result = spawnSync("npx", ["convex", "env", "set", "--", name, value], {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });
  const ok = result.status === 0;
  // A CLI parse error can echo the argv back — strip every value before display.
  const text = `${result.stdout ?? ""}${result.stderr ?? ""}`
    .split("\n")
    .filter((line) => !line.includes(value) && !line.includes("BEGIN"))
    .join("\n")
    .trim();
  return { ok, text };
}

async function main() {
  const site = siteUrl();
  console.log(`Setting Convex Auth env vars (SITE_URL: ${site})...`);

  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const pub = publicKey.export({ type: "spki", format: "jwk" });
  const jwks = JSON.stringify({ keys: [{ kty: "RSA", alg: "RS256", use: "sig", n: pub.n, e: pub.e }] });

  const writeIndex = process.argv.indexOf("--write-files");
  if (writeIndex !== -1 && process.argv[writeIndex + 1]) {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    const dir = process.argv[writeIndex + 1];
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/jwt_private_key.pem`, privateKeyPem, { mode: 0o600 });
    writeFileSync(`${dir}/jwks.json`, jwks, { mode: 0o600 });
    writeFileSync(`${dir}/SITE_URL.txt`, `${site}\n`, { mode: 0o600 });
    console.log(
      `Wrote jwt_private_key.pem, jwks.json and SITE_URL.txt into ${dir}.`,
    );
    console.log("Paste each file's contents into Convex Dashboard → Settings →");
    console.log("Environment Variables, then delete the files. Do not commit them.");
    return;
  }

  const steps = [
    ["JWT_PRIVATE_KEY", privateKeyPem, "(generated fresh each run)"],
    ["JWKS", jwks, "(matches the generated private key)"],
    ["SITE_URL", site, site],
  ];

  let failed = false;
  for (const [name, value, shown] of steps) {
    const { ok, text } = convexEnvSet(name, value);
    if (ok) {
      console.log(`  ✓ ${name} set (value hidden)`);
    } else {
      failed = true;
      console.error(`  ✖ ${name}: ${text || `failed to set ${name} via the CLI (${shown})`}`);
    }
  }

  if (failed) {
    console.error(
      [
        "",
        "The environment could not be updated with the credentials in this shell.",
        "Two normal causes:",
        "  1. Not authenticated: run `npx convex login` first (opens a browser).",
        "  2. Deploy key lacks `deployment:env:write`. Instead open Convex",
        "     Dashboard → deployment → Settings → Environment Variables and add",
        "     JWT_PRIVATE_KEY / JWKS / SITE_URL there — the script can print a",
        "     generated pair to local files with --write-files <dir> without echoing.",
      ].join("\n"),
    );
    process.exit(1);
  }

  console.log("Done. Run `node scripts/verify-auth-env.mjs` or sign in again to confirm.");
}

main();
