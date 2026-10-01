import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export interface ComposerRequest {
  /** Pre-load a generated file (e.g. slide-to-PDF output). */
  file?: File;
  /** When set, the drop is sent as a DM attachment instead of a feed post. */
  dmTag?: string;
}

interface ComposerContextValue {
  openComposer: (request?: ComposerRequest) => void;
}

const ComposerContext = createContext<ComposerContextValue | null>(null);

interface InternalState extends ComposerRequest {
  open: boolean;
  nonce: number;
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

  const Composer = lazyComposer();
  return (
    <ComposerContext.Provider value={value}>
      {children}
      <Composer
        open={state.open}
        onClose={close}
        preloadFile={state.file}
        dmTag={state.dmTag}
        nonce={state.nonce}
      />
    </ComposerContext.Provider>
  );
}

// Lazy import keeps jspdf/jszip out of the initial chunk.
import { lazy, Suspense } from "react";
const ComposerDialog = lazy(() => import("./Composer"));

function lazyComposer() {
  return function Composer(props: {
    open: boolean;
    onClose: () => void;
    preloadFile?: File;
    dmTag?: string;
    nonce: number;
  }) {
    if (!props.open) return null;
    return (
      <Suspense fallback={null}>
        <ComposerDialog {...props} />
      </Suspense>
    );
  };
}

export function useComposer(): ComposerContextValue {
  const ctx = useContext(ComposerContext);
  if (!ctx) throw new Error("useComposer must be used within ComposerProvider");
  return ctx;
}
