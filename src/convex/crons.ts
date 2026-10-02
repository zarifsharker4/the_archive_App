import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

/**
 * Automated cleanup lifecycle: hourly sweep marks every community file past
 * its 24-hour TTL as purged so it drops off the wall. Clients run the same
 * sweep on page load and also delete the Firebase blobs themselves.
 */
const crons = cronJobs();

crons.hourly(
  "purge expired community files",
  { minuteUTC: 12 },
  internal.community.runPurge,
);

export default crons;