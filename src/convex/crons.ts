import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

/**
 * Automated cleanup lifecycle: hourly sweep marks every community file past
 * its 24-hour TTL as purged so it drops off the wall. Clients run the same
 * sweep on page load and also release the local IndexedDB bytes themselves.
 */
const crons = cronJobs();

crons.hourly(
  "purge expired community files",
  { minuteUTC: 12 },
  internal.community.runPurge,
);

/**
 * Section 9: Burn Notes past their hard 24h expiry are destroyed here. The
 * destructive read is transactional in notes.readBurnNote; this cron covers
 * notes nobody ever opened.
 */
crons.hourly(
  "burn expired notes",
  { minuteUTC: 27 },
  internal.notes.purgeExpired,
);

/**
 * Guest sessions never outlive the tab. A closed tab asks for an immediate
 * sweep (`guestCleanup.leave`); this interval is the safety net for a tab that
 * vanished without a `pagehide` — a guest with no heartbeat for 15 minutes is
 * deleted with everything it created.
 */
crons.interval(
  "purge abandoned guest accounts",
  { minutes: 10 },
  internal.guestCleanup.purgeStaleGuests,
);

/**
 * Forums: weekly scrub of stale Thursday overlay state so the table stays
 * small. Runs once per hour; keeps only the current and recent days.
 */
crons.hourly(
  "purge stale thursday state",
  { minuteUTC: 42 },
  internal.forums.purgeThursdayState,
);

export default crons;