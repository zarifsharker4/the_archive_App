/**
 * AI credential selection — shared by the buffered action (`chat:send`) and the
 * streaming endpoint (`/ai/stream`), and deliberately free of any Convex or
 * `process.env` dependency so it can be checked without a deployment
 * (`bun run verify:ai-keys`).
 *
 * The rule it encodes: a *present but rejected* deployment key is not the same
 * as no key at all. The live deployment carried three bound provider keys that
 * the providers answered 401/403 for, so `chat:send` and `/ai/stream` failed
 * for every message while the panel only showed Convex's redacted "Server
 * Error". Trying the Dungeon Master's saved key as a second candidate means the
 * owner can restore the assistants from Settings → Owner Controls — inside the
 * app — without deployment access, and the failure text now says which key the
 * provider refused.
 */

export interface AiKeyCandidate {
  key: string;
  /** Where the key came from. Diagnostic only; never surfaced with the value. */
  source: "deployment" | "master" | "personal";
}

function clean(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  return value.length > 0 ? value : null;
}

/**
 * Ordered, de-duplicated keys one AI request may use.
 *
 * A key the caller saved for themselves is an **explicit replacement**, not a
 * first preference: a user who pastes their own paid key expects their key to
 * be the one that is billed, so their key is the only candidate when present.
 * Without one, the deployment key (the system-wide default) is tried first and
 * the Dungeon Master's saved key second — so a key the provider refuses can be
 * replaced from inside the app without deployment access.
 *
 * Identical or blank values collapse, so the same credential is never billed
 * twice for one message.
 */
export function keyCandidates(
  deploymentKey: string | null | undefined,
  masterKey: string | null | undefined,
  personalKey?: string | null,
): AiKeyCandidate[] {
  const personal = clean(personalKey);
  if (personal) return [{ key: personal, source: "personal" }];

  const candidates: AiKeyCandidate[] = [];
  const seen = new Set<string>();

  const push = (
    raw: string | null | undefined,
    source: AiKeyCandidate["source"],
  ) => {
    const key = clean(raw);
    if (!key || seen.has(key)) return;
    seen.add(key);
    candidates.push({ key, source });
  };

  push(deploymentKey, "deployment");
  push(masterKey, "master");
  return candidates;
}

/**
 * A precise failure line naming the provider, the HTTP status and the short
 * reason. This replaces the opaque "The AI provider dismissed the request":
 * the owner needs to know *which* credential was refused and *why* (an invalid
 * key, exhausted credit, a quota, a retired model) to fix it in one step.
 */
export function aiFailureDiagnostic(
  providerLabel: string,
  status: number,
  reason?: string | null,
): string {
  const clean = (reason ?? "").trim();
  const head = status
    ? `${providerLabel} (HTTP ${status})`
    : `${providerLabel} (no response)`;
  if (clean) return `${head}: ${clean}`;
  if (status === 401 || status === 403) return `${head}: the API key was rejected`;
  if (status === 402) return `${head}: insufficient credits`;
  if (status === 429) return `${head}: rate limited — try again shortly`;
  if (status === 404) return `${head}: the model or endpoint was not found`;
  if (status === 400) return `${head}: the provider rejected the request`;
  return `${head}: the request failed`;
}

/**
 * The sentence a user sees when every candidate failed.
 *
 * `attempts` counts individual provider requests; `modelsPerKey` is the model
 * list length. More attempts than models means more than one key was refused,
 * which is the difference between "fix the key" and "both keys are dead" — the
 * owner needs to know which, because only the second one requires a new key.
 */
export function aiFailureMessage(
  lastStatus: number,
  attempts: number,
  modelsPerKey: number,
  options: { personal?: boolean } = {},
): string {
  const everyKeyRejected = modelsPerKey > 0 && attempts > modelsPerKey;

  if ((lastStatus === 401 || lastStatus === 403) && options.personal) {
    return (
      "Your own AI key was rejected by the provider. Update or remove it in " +
      "API Integrations → My AI keys to fall back to the system key."
    );
  }
  if (lastStatus === 401 || lastStatus === 403) {
    return everyKeyRejected
      ? "The AI provider rejected both the deployment key and the Dungeon Master's saved key. " +
          "Save a working key in Settings → Owner Controls, or set OPENROUTER_API_KEY / " +
          "GEMINI_API_KEY / HARRINGTON_AI_API_KEY on the deployment."
      : "The AI provider rejected the configured key. The Dungeon Master can save a working key in " +
          "Settings → Owner Controls.";
  }
  if (lastStatus === 402) {
    return "The AI provider account is out of credit (HTTP 402). Top it up or save a different key in Settings → Owner Controls.";
  }
  if (lastStatus === 429) {
    return "The AI provider is rate limiting right now. Try again shortly.";
  }
  if (lastStatus) {
    return `The AI provider rejected the request (HTTP ${lastStatus}).`;
  }
  return "The assistant returned an empty reply.";
}
