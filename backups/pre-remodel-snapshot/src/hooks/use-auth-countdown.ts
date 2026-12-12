import { useCallback, useEffect, useRef, useState } from "react";

/**
 * The visible 30-second wait clock used by Phone (SMS) and Email/Password.
 *
 * The countdown is deliberately owned by the auth screen rather than by a
 * provider: it starts when a request is sent, ticks down in real time, and is
 * stopped by every terminal outcome (success, error, cancellation, method
 * switch, unmount). One interval at most is ever live, and the deadline is kept
 * in a ref so React re-renders can never spawn a second timer.
 */
export const AUTH_COUNTDOWN_SECONDS = 30;

export interface AuthCountdown {
  /** Seconds left, or `null` when no timer is running. */
  secondsLeft: number | null;
  /** True while the clock is running (including at `0s`, waiting for a result). */
  isRunning: boolean;
  /** True once the full 30 seconds have elapsed without completion. */
  expired: boolean;
  /** Start (or restart) the 30-second clock. */
  start: () => void;
  /** Stop and hide the clock. */
  stop: () => void;
}

export function useAuthCountdown(): AuthCountdown {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const intervalRef = useRef<number | null>(null);
  const deadlineRef = useRef<number | null>(null);

  const clearIntervalOnly = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    clearIntervalOnly();
    deadlineRef.current = null;
    setSecondsLeft(null);
  }, [clearIntervalOnly]);

  const start = useCallback(() => {
    clearIntervalOnly();
    deadlineRef.current = Date.now() + AUTH_COUNTDOWN_SECONDS * 1000;
    setSecondsLeft(AUTH_COUNTDOWN_SECONDS);

    intervalRef.current = window.setInterval(() => {
      const deadline = deadlineRef.current;
      if (deadline === null) {
        clearIntervalOnly();
        return;
      }
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) {
        clearIntervalOnly();
        deadlineRef.current = null;
      }
    }, 1000);
  }, [clearIntervalOnly]);

  // Never leave an interval behind when the screen goes away.
  useEffect(() => {
    return () => {
      if (intervalRef.current !== null) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      deadlineRef.current = null;
    };
  }, []);

  return {
    secondsLeft,
    isRunning: secondsLeft !== null,
    expired: secondsLeft === 0,
    start,
    stop,
  };
}
