import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import {
  flush,
  getSnapshot,
  isOnline,
  registerHandler,
  startAutoFlush,
  subscribe,
  type PendingOp,
} from "@/lib/offline-queue";
import { useMutation } from "convex/react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

const subscribeStable = (listener: () => void) => subscribe(listener);

/**
 * Live view of the offline mutation journal for React.
 *
 * `useSyncExternalStore` subscribes straight to the LocalStorage-backed store,
 * so a pending badge reflects an enqueue from any component immediately — and
 * the subscription identity is module-stable so React never re-subscribes.
 */
export function usePendingOps(): PendingOp[] {
  return useSyncExternalStore(subscribeStable, getSnapshot, getSnapshot);
}

/**
 * Wire the queue to the backend and run the auto-flush loop.
 *
 * Every queued `kind` is bound to the real Convex mutation, so a replayed op is
 * indistinguishable from the original click. Mount this once near the app
 * shell; re-mounting is safe — handler bindings are deduped and in-flight
 * flushes are coalesced.
 */
export function useOfflineQueueRuntime(): {
  pending: number;
  online: boolean;
} {
  const ops = usePendingOps();
  const deleteDrop = useMutation(api.posts.deleteDrop);
  const restoreDrop = useMutation(api.posts.restoreDrop);
  const purgeDrop = useMutation(api.posts.purgeDrop);
  const updateDrop = useMutation(api.posts.updateDrop);
  const [online, setOnline] = useState(() => isOnline());

  useEffect(() => {
    const unbind = [
      registerHandler("posts.deleteDrop", async (args) => {
        await deleteDrop(args as { postId: Id<"posts"> });
      }),
      registerHandler("posts.restoreDrop", async (args) => {
        await restoreDrop(args as { postId: Id<"posts"> });
      }),
      registerHandler("posts.purgeDrop", async (args) => {
        await purgeDrop(args as { postId: Id<"posts"> });
      }),
      registerHandler("posts.updateDrop", async (args) => {
        await updateDrop(args as never);
      }),
    ];
    return () => unbind.forEach((off) => off());
  }, [deleteDrop, restoreDrop, purgeDrop, updateDrop]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void flush();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    const stop = startAutoFlush();
    return () => {
      stop();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  return { pending: ops.length, online };
}

/** Small helper used by action buttons: enqueue when the network is down. */
export function useIsOnline(): boolean {
  const [online, setOnline] = useState(() => isOnline());
  const update = useCallback(() => setOnline(isOnline()), []);
  useEffect(() => {
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [update]);
  return online;
}
