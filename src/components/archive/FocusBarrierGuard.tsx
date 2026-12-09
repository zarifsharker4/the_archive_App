import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import {
  blockedLabel,
  isPathBlocked,
  subscribeBarrier,
} from "@/lib/focus-barrier";

/**
 * FOCUS BARRIER GUARD — holds the Workspace boundary on every navigation.
 *
 * Mounted once in the dashboard shell. When the barrier is active and the
 * next route sits inside a sealed room (Zcode by default), the request is
 * turned around and the user lands back in the Workspace with a calm notice.
 * Nothing is hidden: the destination simply stays shut until the barrier lifts.
 */
export function FocusBarrierGuard() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const check = () => {
      if (!isPathBlocked(location.pathname)) return;
      const label = blockedLabel(location.pathname);
      toast.error(`${label} is sealed by your focus barrier`, {
        description: "Vecna's Clock is still holding the Workspace boundary.",
      });
      navigate("/dashboard/workspace", { replace: true });
    };
    check();
    return subscribeBarrier(check);
  }, [location.pathname, navigate]);

  return null;
}
