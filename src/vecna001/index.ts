/**
 * Vecna001 — public surface of the remodeled OpenUltron module.
 *
 * PARKED / DORMANT. This barrel is intentionally not imported anywhere in the
 * app. It exists so the module can be reviewed and, when the next instruction
 * arrives, mounted from one place.
 *
 * Provenance: `github.com/zarifsharker4/Vecna001` (the OpenUltron codebase).
 * All Ultron identity markers are renamed to Vecna. Mail and notes hooks are
 * preserved and permission-gated. No Node-only dependency is used, so the same
 * code is valid for an Android build and a PC build.
 */

export {
  VECNA001_CONFIG,
  VECNA001_DEFAULT_API_KEY,
  VECNA001_PERMISSION_LABELS,
  resolveVecna001Key,
  type Vecna001Config,
  type Vecna001Permissions,
  type Vecna001Scope,
} from "./config";
export { VECNA001_PERSONA, VECNA001_SYSTEM } from "./persona";
export {
  Vecna001Capabilities,
  Vecna001ParkedError,
  Vecna001PermissionError,
  type Vecna001Host,
  type Vecna001MailMessage,
  type Vecna001Note,
} from "./capabilities";
export { askVecna001, type Vecna001Message, type Vecna001Reply } from "./client";
