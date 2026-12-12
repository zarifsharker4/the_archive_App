/**
 * Verifies the Dungeon Master sign-in fixes — the backdoor provider
 * (`src/convex/auth/masterHandoff.ts`) and the sign-in choice screen
 * (`src/pages/Auth.tsx`).
 *
 * The regressions this guards against:
 *
 *   1. **Sign-in that could never complete.** The provider used
 *      `retrieveAccount` in a try/catch that rethrew, but that helper THROWS
 *      `InvalidAccountId` (it never returns null) whenever the
 *      `master-handoff` provider link does not exist yet — which is every
 *      first sign-in — so a correct question/answer/PIN still failed with
 *      "That did not work." and the `createAccount` branch below it was
 *      unreachable, so a retry could never recover either.
 *   2. **A session landing on the wrong row.** `createAccount` linked via a
 *      *verified* email, which the handoff's own rows never are, so the
 *      session could land on a fresh tagless duplicate — dropping the owner
 *      into the "claim a @tag" gate instead of Master Control, or into an
 *      empty twin of their real account.
 *   3. **No explicit choice.** An owner email used to jump straight into the
 *      hidden challenge. The sign-in screen must now offer Google, GitHub and
 *      Guest side by side, and the Dungeon Master backdoor must stay behind a
 *      ten-second hold on the Archive mark rather than a visible button.
 *
 * Sections 1–3 exercise the mutation/authorize logic directly against an
 * in-memory stand-in for the Convex database; section 4 checks the screen
 * wiring at the source level.
 *
 * Run: bun run verify:master-auth
 */
import { readFileSync } from "node:fs";
import {
  grantMasterAccess,
  masterHandoff,
} from "../src/convex/auth/masterHandoff.ts";
import {
  MASTER_ANSWER,
  MASTER_PIN,
  MASTER_QUESTION,
  OWNER_EMAIL,
  OWNER_EMAILS,
  isOwnerEmail,
} from "../src/convex/util.ts";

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

// ── In-memory stand-in for the Convex database ─────────────────────────────
// Implements exactly the query surface `grantMasterAccess` and
// `findOwnerUser` touch: `query().withIndex().first()/unique()`,
// `query().take(n)`, `insert`, `get` and `patch`.
type Row = Record<string, unknown> & { _id: string };

function makeDb(seed: { users?: Row[]; authAccounts?: Row[] } = {}) {
  let next = 1;
  const tables: Record<string, Row[]> = {
    users: (seed.users ?? []).map((r) => ({ ...r })),
    authAccounts: (seed.authAccounts ?? []).map((r) => ({ ...r })),
  };

  const db = {
    query(table: string) {
      const rows = tables[table] ?? [];
      const builder = {
        withIndex(_name: string, fn: (q: unknown) => unknown) {
          const filters: Array<(r: Row) => boolean> = [];
          const q = {
            eq(field: string, value: unknown) {
              filters.push((r) => r[field] === value);
              return q;
            },
          };
          fn(q);
          const matched = () => rows.filter((r) => filters.every((f) => f(r)));
          return {
            async first() {
              return matched()[0] ?? null;
            },
            async unique() {
              const m = matched();
              if (m.length > 1) throw new Error("duplicate index entry");
              return m[0] ?? null;
            },
            async collect() {
              return matched();
            },
          };
        },
        async take(n: number) {
          return rows.slice(0, n);
        },
        async first() {
          return rows[0] ?? null;
        },
        async collect() {
          return rows.slice();
        },
      };
      return builder;
    },
    async insert(table: string, doc: Record<string, unknown>) {
      const row = { _creationTime: Date.now(), ...doc } as Row;
      row._id = `${table}:${next++}`;
      (tables[table] ??= []).push(row);
      return row._id;
    },
    async get(id: string) {
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r) => r._id === id);
        if (hit) return hit;
      }
      return null;
    },
    async patch(id: string, partial: Record<string, unknown>) {
      for (const rows of Object.values(tables)) {
        const hit = rows.find((r) => r._id === id);
        if (hit) {
          Object.assign(hit, partial);
          return;
        }
      }
      throw new Error(`no row ${id}`);
    },
  };

  return { db, tables };
}

type HandlerCtx = { db: ReturnType<typeof makeDb>["db"] };
const grant = grantMasterAccess as unknown as {
  _handler: (
    ctx: HandlerCtx,
    args: Record<string, string>,
  ) => Promise<{
    userId: string;
  }>;
};

const valid = {
  tag: "master_owner",
  pin: MASTER_PIN,
  question: MASTER_QUESTION,
  answer: MASTER_ANSWER,
};

console.log("\n[1] grantMasterAccess — target row resolution");
{
  const fresh = makeDb();
  const first = await grant._handler({ db: fresh.db }, valid);
  const created = await fresh.db.get(first.userId);
  ok(
    "a fresh database materialises the backdoor's owner row",
    created?.tag === "@master_owner" && created?.role === "master_owner",
    `got ${JSON.stringify(created)}`,
  );
  ok(
    "the canonical @zarif_sarker twin is created beside it",
    fresh.tables.users.some((u) => u.tag === "@zarif_sarker"),
  );
  const again = await grant._handler({ db: fresh.db }, valid);
  ok(
    "a second sign-in resolves the same row (no duplicates)",
    again.userId === first.userId && fresh.tables.users.length === 2,
    `users=${fresh.tables.users.length}`,
  );
}
{
  // An owner who normally signs in with the emailed code: one canonical row,
  // promoted by `ensureMasterOwner` — possibly quarantined by a wipe.
  const ownerRow = {
    _id: "u_real",
    tag: "@zarif_sarker",
    email: OWNER_EMAIL,
    role: "user",
    quarantined: true,
  };
  const db = makeDb({ users: [ownerRow] });
  const res = await grant._handler({ db: db.db }, valid);
  ok(
    "the backdoor lands IN the owner's real account, not a duplicate",
    res.userId === "u_real",
    `got ${res.userId}`,
  );
  const healed = await db.db.get("u_real");
  ok(
    "a quarantined/demoted owner row is healed before the session exists",
    healed?.role === "master_owner" && healed?.quarantined === false,
    JSON.stringify(healed),
  );
  ok(
    "exactly one user row exists after the sign-in",
    db.tables.users.length === 1,
    `users=${db.tables.users.length}`,
  );
}
{
  // Both rows exist: the backdoor's own row holds every past handoff
  // session's data, so it must win over the empty canonical twin.
  const db = makeDb({
    users: [
      { _id: "u_canon", tag: "@zarif_sarker", role: "master_owner" },
      { _id: "u_back", tag: "@master_owner", role: "user" },
    ],
  });
  const res = await grant._handler({ db: db.db }, valid);
  ok(
    "with both rows present the backdoor's data row is targeted",
    res.userId === "u_back",
    `got ${res.userId}`,
  );
  const healed = await db.db.get("u_back");
  ok(
    "the targeted row is promoted to master_owner",
    healed?.role === "master_owner",
  );
}

console.log("\n[2] grantMasterAccess — provider link bookkeeping");
{
  const db = makeDb();
  const res = await grant._handler({ db: db.db }, valid);
  const link = db.tables.authAccounts.find(
    (a) => a.provider === "master-handoff",
  );
  ok(
    "an authAccounts row points master-handoff at the session user",
    link?.providerAccountId === res.userId && link?.userId === res.userId,
    JSON.stringify(link),
  );
  await grant._handler({ db: db.db }, valid);
  ok(
    "re-signing never duplicates the provider link",
    db.tables.authAccounts.filter((a) => a.provider === "master-handoff")
      .length === 1,
  );
}
{
  // A stale link (e.g. an older promotion moved the owner tag) must be
  // re-pointed at the resolved row instead of leaving a dangling pointer.
  const db = makeDb({
    users: [{ _id: "u_now", tag: "@zarif_sarker", role: "master_owner" }],
    authAccounts: [
      {
        _id: "a1",
        provider: "master-handoff",
        providerAccountId: "u_now",
        userId: "u_stale",
      },
    ],
  });
  await grant._handler({ db: db.db }, valid);
  const link = db.tables.authAccounts.find(
    (a) => a.provider === "master-handoff" && a.providerAccountId === "u_now",
  );
  ok(
    "an existing link is re-pointed at the resolved owner row",
    link?.userId === "u_now",
    JSON.stringify(link),
  );
}

console.log(
  "\n[3] grantMasterAccess — every credential is re-validated server-side",
);
{
  const cases: Array<[string, Record<string, string>]> = [
    ["a wrong PIN is rejected", { ...valid, pin: "1234" }],
    ["a wrong question is rejected", { ...valid, question: "Who is your cat" }],
    ["a wrong answer is rejected", { ...valid, answer: "Someone else" }],
    ["a wrong handle is rejected", { ...valid, tag: "somebody_else" }],
  ];
  for (const [name, args] of cases) {
    const db = makeDb();
    let threw = false;
    try {
      await grant._handler({ db: db.db }, args);
    } catch {
      threw = true;
    }
    ok(name, threw && db.tables.users.length === 0);
  }
  const loose = makeDb();
  const res = await grant._handler(
    { db: loose.db },
    {
      tag: "@Master_Owner",
      pin: "101",
      question: `  ${MASTER_QUESTION.toUpperCase()}  `,
      answer: ` ${MASTER_ANSWER.toLowerCase()} `,
    },
  );
  ok(
    "casing / whitespace / numeric-PIN spellings still pass (mirrors the client)",
    Boolean(res.userId),
  );
}

console.log("\n[4] authorize — the credential gate");
{
  const authorize = (
    masterHandoff as unknown as {
      options: {
        authorize: (
          credentials: Record<string, unknown>,
          ctx: unknown,
        ) => Promise<{ userId: string } | null>;
      };
    }
  ).options.authorize;

  const ctx = {
    // The authorize code passes (ref, args); this stub only needs the result.
    async runMutation() {
      return { userId: "resolved_owner_row" };
    },
  };
  const good = {
    tag: "master_owner",
    email: OWNER_EMAIL,
    pin: MASTER_PIN,
    question: MASTER_QUESTION,
    answer: MASTER_ANSWER,
  };
  ok(
    "correct credentials mint a session for the resolved row",
    JSON.stringify(await authorize(good, ctx)) ===
      JSON.stringify({ userId: "resolved_owner_row" }),
  );
  const rejected: Array<[string, Record<string, unknown>]> = [
    [
      "a non-owner email never reaches the challenge",
      { ...good, email: "someone@example.com" },
    ],
    ["a wrong PIN is refused before any mutation", { ...good, pin: "9999" }],
    ["a wrong question is refused", { ...good, question: "nope" }],
    ["a wrong answer is refused", { ...good, answer: "nope" }],
    ["a wrong tag is refused", { ...good, tag: "admin" }],
  ];
  for (const [name, creds] of rejected) {
    let touched = false;
    const spy = {
      async runMutation() {
        touched = true;
        return { userId: "should_not_happen" };
      },
    };
    const out = await authorize(creds, spy);
    ok(name, out === null && !touched);
  }
}

console.log("\n[5] Screen wiring — the provider chooser and the hidden handoff call");
{
  const auth = read("src/pages/Auth.tsx");
  const backdoor = read("src/components/archive/MasterBackdoor.tsx");
  ok(
    "an owner who signs in through Google/GitHub lands in Master Control",
    auth.includes('role === "master_owner"') &&
      auth.includes('navigate("/dashboard/master"'),
  );
  ok(
    "the screen offers no emailed-link or password path",
    !auth.includes("Send Link to Email") &&
      !auth.includes("sendSignInLinkToEmail") &&
      !auth.includes('type="password"'),
  );
  ok(
    "no password field is offered anywhere on the screen",
    !auth.includes('type="password"'),
  );
  ok(
    "the backdoor is reached by holding the Archive mark for ten seconds",
    backdoor.includes("const HOLD_MS = 10_000") &&
      backdoor.includes('aria-label="The Archive"'),
  );
  ok(
    "both authorized Dungeon Master addresses are recognized",
    OWNER_EMAILS.length === 2 &&
      isOwnerEmail(OWNER_EMAIL) &&
      isOwnerEmail("thearchiveapp.hawkins@gmail.com") &&
      !isOwnerEmail("someone@example.com"),
  );
  ok(
    "both addresses reach the single canonical owner row",
    read("src/convex/masterProvision.ts").includes("OWNER_EMAILS") &&
      read("src/convex/auth/firebaseAuth.ts").includes("shouldLinkViaEmail") &&
      read("src/convex/referrals.ts").includes("ensureMasterOwner"),
  );
  ok(
    "an owner tag alone also routes straight to Master Control",
    auth.includes("isOwnerTag(resolvedTag)"),
  );
  ok(
    "the backdoor still signs in through the master-handoff provider",
    backdoor.includes('signIn("master-handoff"') &&
      backdoor.includes('navigate("/dashboard/master"'),
  );

  const provider = read("src/convex/auth/masterHandoff.ts");
  ok(
    "the provider no longer calls retrieveAccount (the InvalidAccountId throw)",
    !provider.includes("retrieveAccount("),
  );
  ok(
    "the provider no longer calls createAccount (the tagless duplicate path)",
    !provider.includes("createAccount("),
  );
  ok(
    "the provider resolves the owner row before minting the session",
    provider.includes("findOwnerUser"),
  );
}

console.log(`\n${pass} pass, ${fail} fail`);
if (fail > 0) process.exit(1);
