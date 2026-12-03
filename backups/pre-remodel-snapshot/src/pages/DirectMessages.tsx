import { ChatPanel } from "@/components/archive/ChatPanel";
import { useLocation } from "react-router";

export function DirectMessages() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const initialTag = params.get("tag") ?? null;

  return <ChatPanel variant="page" initialTag={initialTag} />;
}
