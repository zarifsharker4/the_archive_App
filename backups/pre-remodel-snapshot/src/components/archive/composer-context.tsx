import { PwaIntakeBridge } from "@/components/archive/PwaIntakeBridge";
import type { Id } from "@/convex/_generated/dataModel";
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export interface ComposerRequest {
  /** Pre-load a generated file (e.g. slide-to-PDF output). */
  file?: File;
  /**
   * Pre-load several files at once — the OS share sheet, file handlers and a
   * drag-and-drop handoff all deliver a list rather than a single file.
   */
  files?: File[];
  /** Prefill the caption (a shared link or the title of a shared page). */
  caption?: string;
  /**
   * When set, the drop is sent as a Cerebro (1:1) attachment instead of a feed
   * post. This is always a real @tag.
   */
  dmTag?: string;
  /**
   * When set, the drop is sent into a Hellfire (group) thread. A Hellfire is
   * addressed by id because its name is a label, not a @tag — passing the name
   * through `dmTag` is what used to produce "no inbox found for …" errors.
   */
  dmGroupId?: Id<"dmGroups">;
}

interface ComposerContextValue {
  openComposer: (request?: ComposerRequest) => void;
}

const ComposerContext = createContext<ComposerContextValue | null>(null);

interface InternalState extends ComposerRequest {
  open: boolean;
  nonce: number;
}

/** Everything the composer should preload, in a stable order. */
function preloadList(state: InternalState): File[] {
  const list: File[] = [];
  if (state.file) list.push(state.file);
  if (state.files) list.push(...state.files);
  return list;
}

const ComposerDialog = lazy(() => import("./Composer"));

/** Stable host so the lazily loaded dialog doesn't remount on provider renders. */
function ComposerHost(props: {
  open: boolean;
  onClose: () => void;
  preloadFiles: File[];
  initialCaption?: string;
  dmTag?: string;
  dmGroupId?: Id<"dmGroups">;
  nonce: number;
}) {
  if (!props.open) return null;
  return (
    <Suspense fallback={null}>
      <ComposerDialog {...props} />
    </Suspense>
  );
}

export function ComposerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<InternalState>({
    open: false,
    nonce: 0,
  });

  const openComposer = useCallback((request?: ComposerRequest) => {
    setState({ open: true, nonce: Date.now(), ...request });
  }, []);

  const close = useCallback(() => {
    setState((s) => ({ ...s, open: false }));
  }, []);

  const value = useMemo(() => ({ openComposer }), [openComposer]);
  const files = preloadList(state);

  return (
    <ComposerContext.Provider value={value}>
      {children}
      {/* OS launches (share target, file handlers) open the composer here. */}
      <PwaIntakeBridge onIntake={openComposer} />
      <ComposerHost
        open={state.open}
        onClose={close}
        preloadFiles={files}
        initialCaption={state.caption}
        dmTag={state.dmTag}
        dmGroupId={state.dmGroupId}
        nonce={state.nonce}
      />
    </ComposerContext.Provider>
  );
}

export function useComposer(): ComposerContextValue {
  const ctx = useContext(ComposerContext);
  if (!ctx) throw new Error("useComposer must be used within ComposerProvider");
  return ctx;
}
