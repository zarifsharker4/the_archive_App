/**
 * Vecna001 — public surface of the remodeled OpenUltron module.
 *
 * ISOLATED. This barrel is imported by the Master Controls test bench only.
 * It is not mounted in any user flow, so the existing Vecna is untouched.
 *
 * Provenance: `github.com/zarifsharker4/Vecna001` (the OpenUltron codebase).
 * All Ultron identity markers are renamed to Vecna. Mail, notes and the full
 * tool surface are preserved and permission-gated. No Node-only dependency is
 * used, so the same code is valid for an Android build and a PC build.
 */

export {
  VECNA001_CONFIG,
  VECNA001_DEFAULT_API_KEY,
  VECNA001_PERMISSION_HINTS,
  VECNA001_PERMISSION_LABELS,
  VECNA001_SCOPES,
  VECNA001_TEST_KEYS,
  VECNA001_TEST_TRANSPORT,
  emptyVecna001Permissions,
  normalizeVecna001Permissions,
  resolveVecna001Key,
  resolveVecna001TestKeys,
  type Vecna001Config,
  type Vecna001Permissions,
  type Vecna001ResolvedKey,
  type Vecna001Scope,
  type Vecna001SeedKey,
} from "./config";
export { VECNA001_PERSONA, VECNA001_SYSTEM } from "./persona";
export {
  Vecna001Capabilities,
  Vecna001ParkedError,
  Vecna001PermissionError,
  runSimulatedToolTest,
  simulateVecna001Tool,
  type Vecna001Host,
  type Vecna001MailMessage,
  type Vecna001Note,
  type Vecna001TestResult,
} from "./capabilities";
export {
  VECNA001_TOOL_GROUPS,
  VECNA001_TOOLS,
  findVecna001Tool,
  type Vecna001ToolSpec,
} from "./tools";
export {
  askVecna001,
  askVecna001Pool,
  type Vecna001Message,
  type Vecna001PoolAttempt,
  type Vecna001PoolReply,
  type Vecna001Reply,
} from "./client";
