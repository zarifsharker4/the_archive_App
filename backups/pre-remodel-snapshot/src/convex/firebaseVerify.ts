"use node";

import { v } from "convex/values";
import { X509Certificate, verify as verifySignature } from "node:crypto";
import { internalAction } from "./_generated/server";

/**
 * Firebase ID-token verification.
 *
 * The `firebase` credential provider (`auth/firebaseAuth.ts`) must never trust a
 * token handed to it by a browser, so every sign-in is verified here:
 *
 *  - signature against Google's published `securetoken` X.509 certificates,
 *    selected by the token's `kid` (RS256 only);
 *  - `aud` = this Firebase project, `iss` = its securetoken issuer;
 *  - `exp` / `iat` / `sub` presence and clock sanity.
 *
 * The token's `firebase.sign_in_provider` records which method produced it:
 * `google.com` / `github.com` for OAuth, `password` for email/password and
 * `phone` for SMS. The signature proves the identity either way; the verified
 * email claim is what may bind the account to an existing Archive row, and a
 * phone-only identity is accepted because it carries a verified phone number.
 *
 * No service account or admin SDK is involved, so nothing secret has to be
 * provisioned on the deployment. Google's certificates are cached in the
 * isolate for an hour; a rotation is picked up by re-fetching once when the
 * token's `kid` is unknown.
 */

const PROJECT_ID = "thearchiveapp-vercel-app";
const ISSUER = `https://securetoken.google.com/${PROJECT_ID}`;
const CERT_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
const CERT_TTL_MS = 60 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 60;

let certCache: { fetchedAt: number; certs: Record<string, string> } | null = null;

async function fetchCerts(): Promise<Record<string, string>> {
  const response = await fetch(CERT_URL);
  if (!response.ok) {
    throw new Error("Could not load Firebase signing certificates.");
  }
  const certs = (await response.json()) as Record<string, string>;
  certCache = { fetchedAt: Date.now(), certs };
  return certs;
}

async function certificateFor(kid: string): Promise<string> {
  let certs = certCache;
  if (!certs || Date.now() - certs.fetchedAt > CERT_TTL_MS) {
    certs = { fetchedAt: Date.now(), certs: await fetchCerts() };
  }
  if (!certs.certs[kid]) {
    // Rotation: one forced refresh before refusing the token.
    certs = { fetchedAt: Date.now(), certs: await fetchCerts() };
  }
  const pem = certs.certs[kid];
  if (!pem) throw new Error("Firebase session token is signed with an unknown key.");
  return pem;
}

function decodeSegment(segment: string): Record<string, unknown> {
  const json = Buffer.from(segment, "base64url").toString("utf8");
  const parsed = JSON.parse(json) as unknown;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Firebase session token is malformed.");
  }
  return parsed as Record<string, unknown>;
}

export const verifyIdToken = internalAction({
  args: { idToken: v.string() },
  handler: async (
    _ctx,
    { idToken },
  ): Promise<{
    uid: string;
    email: string;
    emailVerified: boolean;
    name: string;
    phone: string;
    provider: string;
  }> => {
    const parts = idToken.split(".");
    if (parts.length !== 3) throw new Error("Firebase session token is malformed.");
    const [rawHeader, rawPayload, rawSignature] = parts;

    const header = decodeSegment(rawHeader);
    const payload = decodeSegment(rawPayload);

    if (header.alg !== "RS256") {
      throw new Error("Firebase session token uses an unsupported algorithm.");
    }
    if (typeof header.kid !== "string" || !header.kid) {
      throw new Error("Firebase session token is missing its key id.");
    }

    const now = Math.floor(Date.now() / 1000);
    if (payload.aud !== PROJECT_ID) {
      throw new Error("Firebase session token was issued for another project.");
    }
    if (payload.iss !== ISSUER) {
      throw new Error("Firebase session token was issued by another authority.");
    }
    if (typeof payload.sub !== "string" || !payload.sub) {
      throw new Error("Firebase session token has no subject.");
    }
    if (typeof payload.exp !== "number" || payload.exp < now - CLOCK_SKEW_SECONDS) {
      throw new Error("Firebase session token has expired.");
    }
    if (typeof payload.iat !== "number" || payload.iat > now + CLOCK_SKEW_SECONDS) {
      throw new Error("Firebase session token is not valid yet.");
    }

    const pem = await certificateFor(header.kid);
    let valid = false;
    try {
      const publicKey = new X509Certificate(pem).publicKey;
      valid = verifySignature(
        "RSA-SHA256",
        Buffer.from(`${rawHeader}.${rawPayload}`),
        publicKey,
        Buffer.from(rawSignature, "base64url"),
      );
    } catch {
      valid = false;
    }
    if (!valid) throw new Error("Firebase session token signature is invalid.");

    const firebaseClaim = payload.firebase as
      | { sign_in_provider?: unknown }
      | undefined;
    const provider =
      typeof firebaseClaim?.sign_in_provider === "string"
        ? firebaseClaim.sign_in_provider
        : "";

    const email =
      typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    const phone =
      typeof payload.phone_number === "string" ? payload.phone_number.trim() : "";
    if (!email && !phone) {
      throw new Error(
        "That account has neither an email address nor a phone number on file. Use a Google, GitHub, email or phone account.",
      );
    }

    return {
      uid: payload.sub,
      email,
      emailVerified: payload.email_verified === true,
      name: typeof payload.name === "string" ? payload.name : "",
      phone,
      provider,
    };
  },
});
