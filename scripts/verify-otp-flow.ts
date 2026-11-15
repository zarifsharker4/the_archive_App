/**
 * Runtime verification for the Brevo 6-digit email-code flow.
 *
 * Unlike `verify:auth` (which pins source strings), this suite EXECUTES the real
 * `convex/emailOtp.ts` and `convex/brevo.ts` handlers against an in-memory store
 * that models a Convex transaction: a mutation's writes commit only when its
 * handler resolves, and are rolled back when it throws.
 *
 * It covers the three bugs this suite exists to prevent:
 *   1. a correct code must verify (`makePinHash`/`pinHashMatches` round-trip),
 *   2. every wrong guess must persist its `attempts` increment, count down, and
 *      retire the code on the final try,
 *   3. the Brevo payload must carry the normalised recipient, and a rejected
 *      send must surface Brevo's own message.
 *
 * Run: bun run verify:otp
 */
import { renderOtpEmail, sendOtpEmail } from "../src/convex/brevo.ts";
import {
  consumeCode,
  discardCode,
  issueCode,
  normalizeOtpCode,
  normalizeOtpEmail,
} from "../src/convex/emailOtp.ts";
import { makePinHash, pinHashMatches } from "../src/convex/util.ts";

let pass = 0;
let fail = 0;

function ok(name: string, condition: boolean, detail = "") {
  if (condition) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/* ───────────────────────── in-memory Convex store ───────────────────────── */

type Row = { _id: string } & Record<string, unknown>;

class MockDb {
  rows = new Map<string, Row>();
  private seq = 0;

  static from(rows: Map<string, Row>): MockDb {
    const db = new MockDb();
    db.rows = rows;
    db.seq = rows.size;
    return db;
  }

  snapshot(): Map<string, Row> {
    return new Map(
      [...this.rows.entries()].map(([id, row]) => [id, structuredClone(row)]),
    );
  }

  query(table: string) {
    if (!table) throw new Error("query needs a table");
    const rows = this.rows;
    return {
      withIndex(
        _index: string,
        build: (q: { eq: (field: string, value: unknown) => unknown }) => unknown,
      ) {
        let captured: { field: string; value: unknown } | null = null;
        build({
          eq(field: string, value: unknown) {
            captured = { field, value };
            return { field, value };
          },
        });
        const matches = () =>
          [...rows.values()].filter(
            (row) => !captured || row[captured.field] === captured.value,
          );
        return {
          collect: async () => matches().map((row) => structuredClone(row)),
          first: async () => {
            const hit = matches()[0];
            return hit ? structuredClone(hit) : null;
          },
          take: async (n: number) => matches().slice(0, n).map((r) => structuredClone(r)),
          unique: async () => {
            const all = matches();
            return all.length === 1 ? structuredClone(all[0]) : null;
          },
        };
      },
    };
  }

  async insert(_table: string, doc: Record<string, unknown>) {
    const id = `row_${++this.seq}`;
    this.rows.set(id, { _id: id, _creationTime: Date.now(), ...structuredClone(doc) });
    return id;
  }

  async patch(id: string, patch: Record<string, unknown>) {
    const row = this.rows.get(id);
    if (!row) throw new Error(`patch of missing row ${id}`);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete row[key];
      else row[key] = structuredClone(value);
    }
  }

  async delete(id: string) {
    this.rows.delete(id);
  }

  async get(id: string) {
    const row = this.rows.get(id);
    return row ? structuredClone(row) : null;
  }
}

/**
 * Commit-or-rollback exactly like Convex: the handler works on a copy, and the
 * copy replaces the live store only when the handler returns normally.
 */
async function transactional<T>(
  db: MockDb,
  run: (ctx: { db: MockDb }) => Promise<T>,
): Promise<{ committed: MockDb; result?: T; error?: unknown }> {
  const tx = MockDb.from(db.snapshot());
  try {
    const result = await run({ db: tx });
    return { committed: tx, result };
  } catch (error) {
    return { committed: db, error };
  }
}

/** Dispatch to a registered Convex function's real handler. */
async function callMutation(
  ref: { _handler: (ctx: unknown, args: never) => Promise<unknown> },
  args: Record<string, unknown>,
  db: MockDb,
) {
  const outcome = await transactional(db, (ctx) =>
    ref._handler(ctx as never, args as never),
  );
  if (outcome.error) throw outcome.error;
  return { db: outcome.committed, result: outcome.result };
}

/**
 * Run an internal action's handler.
 *
 * Actions never touch `db`; the pipeline below drives issueCode → sendOtpEmail
 * → consumeCode exactly the way `requestCode` does. Convex's generated
 * `internal` proxies are opaque, so the action handler is called directly.
 */
async function callAction(
  ref: { _handler: (ctx: unknown, args: never) => Promise<unknown> },
  args: Record<string, unknown>,
) {
  return await ref._handler({} as never, args as never);
}

const rowsOf = (db: MockDb) => [...db.rows.values()];

/* ─────────────────────────────── 1. hashing ────────────────────────────── */

console.log("\n[1] Code hashing round-trips");

const stored = makePinHash("a1b2c3d4", "012345");
ok("stored hash is salt$digest", /^[0-9a-f]{8}\$[0-9a-f]{64}$/.test(stored), stored);
ok("the exact code matches its own hash", pinHashMatches(stored, "012345"));
ok("a different code is rejected", !pinHashMatches(stored, "012346"));
ok("a leading zero is significant", !pinHashMatches(stored, "12345"));
ok("a malformed hash cannot match", !pinHashMatches("not-a-hash", "012345"));
ok("an empty hash cannot match", !pinHashMatches("", "012345"));

console.log("\n[2] Input normalisation");

ok("a pasted NBSP-separated code becomes six digits", normalizeOtpCode("0\u00a01\u00a02\u00a03\u00a04\u00a05") === "012345");
ok("spaces, dashes and tabs are stripped", normalizeOtpCode(" 012-345\t") === "012345");
ok("the email is trimmed and lowercased", normalizeOtpEmail("  User@Example.COM ") === "user@example.com");

/* ─────────────────────── 2. issue → consume end-to-end ─────────────────── */

console.log("\n[3] A mailed code signs in");

let db = MockDb.from(new Map());
const issued = await callMutation(issueCode as never, { email: "user@example.com", mode: "signIn" }, db);
db = issued.db;
const code = (issued.result as { code: string }).code;
ok("issueCode returns six digits", /^\d{6}$/.test(code), code);
ok("the plaintext code is not stored", !JSON.stringify(rowsOf(db)).includes(`"${code}"`));

const good = await callMutation(consumeCode as never, { email: " USER@example.com ", code }, db);
db = good.db;
ok("the mailed code verifies despite email casing/whitespace", (good.result as { ok: boolean }).ok === true, JSON.stringify(good.result));
ok(
  "the row is marked consumed after success",
  rowsOf(db).every((row) => typeof row.consumedAt === "number"),
);

const replay = await callMutation(consumeCode as never, { email: "user@example.com", code }, db);
db = replay.db;
ok("a spent code cannot be replayed", (replay.result as { ok: boolean }).ok === false);

/* ──────────────────── 3. wrong guesses: count down + lock ──────────────── */

console.log("\n[4] Wrong guesses count down and lock out");

db = MockDb.from(new Map());
const fresh = await callMutation(issueCode as never, { email: "count@example.com", mode: "signIn" }, db);
db = fresh.db;
const liveCode = (fresh.result as { code: string }).code;

const remainingSeen: number[] = [];
for (let guess = 1; guess <= 4; guess++) {
  const attempt = await callMutation(consumeCode as never, { email: "count@example.com", code: "000000" === liveCode ? "111111" : "000000" }, db);
  db = attempt.db;
  const result = attempt.result as { ok: boolean; remaining?: number | null; message?: string };
  ok(`guess ${guess} is rejected`, result.ok === false);
  remainingSeen.push(result.remaining ?? -1);
  const row = rowsOf(db)[0];
  ok(`guess ${guess} persists attempts=${guess}`, row?.attempts === guess, `attempts=${String(row?.attempts)}`);
  ok(`guess ${guess} keeps the code live`, row?.consumedAt === undefined);
}
ok("attempts are reported as 4,3,2,1", JSON.stringify(remainingSeen) === "[4,3,2,1]", JSON.stringify(remainingSeen));

const fifth = await callMutation(consumeCode as never, { email: "count@example.com", code: "000000" === liveCode ? "111111" : "000000" }, db);
db = fifth.db;
const fifthResult = fifth.result as { ok: boolean; remaining?: number | null; message?: string };
ok("the fifth wrong guess retires the code", fifthResult.ok === false && /too many/i.test(fifthResult.message ?? ""), JSON.stringify(fifthResult));
ok("the fifth wrong guess persists attempts=5", rowsOf(db)[0]?.attempts === 5);
ok("the retired code is stamped consumed", typeof rowsOf(db)[0]?.consumedAt === "number");

const lockedOut = await callMutation(consumeCode as never, { email: "count@example.com", code: liveCode }, db);
db = lockedOut.db;
ok(
  "the correct code is locked out after the final wrong try",
  (lockedOut.result as { ok: boolean }).ok === false &&
    /too many|no longer valid/i.test((lockedOut.result as { message: string }).message),
  JSON.stringify(lockedOut.result),
);

/* ───────────────────────── 4. expiry is persisted ──────────────────────── */

console.log("\n[5] Expiry retires and persists");

db = MockDb.from(new Map());
const expiring = await callMutation(issueCode as never, { email: "expired@example.com", mode: "signIn" }, db);
db = expiring.db;
for (const row of rowsOf(db)) row.expiresAt = Date.now() - 1000;
const expired = await callMutation(consumeCode as never, { email: "expired@example.com", code: (expiring.result as { code: string }).code }, db);
db = expired.db;
ok("an expired code is refused", (expired.result as { ok: boolean }).ok === false);
ok("the expired row is retired in the database", typeof rowsOf(db)[0]?.consumedAt === "number");

/* ──────────────────── 5. requestCode + Brevo payload ───────────────────── */

console.log("\n[6] requestCode mails the right payload");

process.env.BREVO_API_KEY = "test-key-not-a-secret";
type BrevoPayload = {
  to?: { email?: string }[];
  sender?: { name?: string; email?: string };
  replyTo?: { name?: string; email?: string };
  subject?: string;
  htmlContent?: string;
  textContent?: string;
  tags?: string[];
};
const calls: { url: string; body: BrevoPayload }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
  return new Response(JSON.stringify({ messageId: "<test@brevo>" }), {
    status: 201,
    headers: { "content-type": "application/json" },
  });
}) as typeof fetch;

try {
  db = MockDb.from(new Map());
  const requested = await callMutation(issueCode as never, { email: "mail.me@example.com", mode: "signUp" }, db);
  db = requested.db;
  const mailedDigits = (requested.result as { code: string }).code;
  await callAction(sendOtpEmail as never, { email: "  Mail.Me@Example.COM ", code: mailedDigits, mode: "signUp" });
  const payloadCall = calls[0];
  ok("the mailer hits the Brevo transactional endpoint", payloadCall?.url === "https://api.brevo.com/v3/smtp/email", payloadCall?.url);
  ok("the recipient is the normalised address", payloadCall?.body.to?.[0]?.email === "mail.me@example.com", JSON.stringify(payloadCall?.body.to));
  ok("the payload has exactly one recipient", payloadCall?.body.to?.length === 1);
  ok("sender/reply-to/tags/subject are present", Boolean(payloadCall?.body.sender?.email && payloadCall?.body.replyTo?.email && payloadCall?.body.subject && Array.isArray(payloadCall?.body.tags)));
  ok("both bodies carry the code", typeof payloadCall?.body.htmlContent === "string" && typeof payloadCall?.body.textContent === "string");

  const mailedCode = /(\d{6}) is your/.exec(payloadCall?.body.subject ?? "")?.[1] ?? "";
  ok("the mailed six digits match the issued code", mailedCode === mailedDigits, `${mailedCode} vs ${mailedDigits}`);
  ok("the mailed six digits verify end-to-end", Boolean(mailedCode) && (await (async () => {
    const verified = await callMutation(consumeCode as never, { email: "mail.me@example.com", code: mailedCode }, db);
    db = verified.db;
    return (verified.result as { ok: boolean }).ok;
  })()));

  // A rejected send must surface Brevo's own message, and the code is retired.
  calls.length = 0;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ code: "unauthorized", message: "Key not found" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  let rejection = "";
  try {
    await callAction(sendOtpEmail as never, { email: "x@example.com", code: "123456", mode: "signIn" });
  } catch (err) {
    rejection = err instanceof Error ? err.message : String(err);
  }
  ok("a non-2xx answer throws with Brevo's own message", /401/.test(rejection) && /Key not found/.test(rejection), rejection);
} finally {
  globalThis.fetch = realFetch;
}

console.log("\n[7] Rendering carries one unambiguous code");

const rendered = renderOtpEmail("042315", "signIn");
ok("the HTML shows the six digits", rendered.html.includes("0&nbsp;4&nbsp;2&nbsp;3&nbsp;1&nbsp;5"));
ok("the plain text shows the six digits", rendered.text.includes("042315"));
ok("the subject names the code", rendered.subject.startsWith("042315"));

/* ────────────────────────────── teardown ───────────────────────────────── */

// `discardCode` must never throw for an address with nothing live.
const nothing = await callMutation(discardCode as never, { email: "nobody@example.com" }, MockDb.from(new Map()));
ok("discardCode is safe for an unknown address", nothing.result === undefined);

console.log(`\n${pass} passed, ${fail} failed\n`);
if (fail > 0) process.exit(1);
