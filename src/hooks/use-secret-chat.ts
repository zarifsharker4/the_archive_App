import { useAuth } from "@/hooks/use-auth";
import {
  createSecretClone,
  deleteSecretClone,
  markSecretChatRead,
  readSecretChatState,
  secretChatAccess,
  setActiveSecretClone,
  setSecretChatMode,
  subscribeSecretChat,
  updateSecretClone,
  type SecretChatState,
  type SecretClone,
  type SecretCloneDraft,
  type SecretChatMode,
} from "@/lib/secret-chat";
import { useCallback, useEffect, useMemo, useState } from "react";

/**
 * Shared reader for the Echo Room clone book.
 *
 * The conversation list and the room itself both need the same state (name,
 * clones, preview, unread), and the room changes it while the list stays
 * mounted behind it. Every write therefore round-trips through
 * `lib/secret-chat`, which broadcasts a single local event; this hook is the
 * React subscription to it.
 */
export function useSecretChat() {
  const { user, isLoading } = useAuth();
  const [state, setState] = useState<SecretChatState>(() =>
    readSecretChatState(),
  );

  useEffect(() => subscribeSecretChat(() => setState(readSecretChatState())), []);

  const access = useMemo(() => secretChatAccess(user), [user]);

  const activeClone = useMemo(
    () =>
      state.clones.find((clone) => clone.id === state.activeCloneId) ?? null,
    [state.activeCloneId, state.clones],
  );

  const createClone = useCallback(
    (draft: SecretCloneDraft): SecretClone | null => createSecretClone(draft),
    [],
  );

  const editClone = useCallback(
    (id: string, draft: SecretCloneDraft): SecretClone | null =>
      updateSecretClone(id, draft),
    [],
  );

  const removeClone = useCallback((id: string) => deleteSecretClone(id), []);

  const selectClone = useCallback(
    (id: string) => setActiveSecretClone(id),
    [],
  );

  const selectMode = useCallback(
    (mode: SecretChatMode) => setSecretChatMode(mode),
    [],
  );

  const markRead = useCallback(() => markSecretChatRead(), []);

  return {
    state,
    access,
    isLoading,
    activeClone,
    createClone,
    editClone,
    removeClone,
    selectClone,
    selectMode,
    markRead,
  };
}
