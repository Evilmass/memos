import { useCallback, useEffect, useEffectEvent, useRef } from "react";

const HISTORY_STATE_KEY = "__memosOverlayDismissId";
const PENDING_BACK_TIMEOUT_MS = 500;
const sessionPrefix = Math.random().toString(36).slice(2);
let nextSequence = 0;

interface HistorySnapshot {
  href: string;
  key: unknown;
  idx: unknown;
}

interface OverlayEntry {
  id: string;
  base: HistorySnapshot;
  pushed: boolean;
  onDismiss: () => void;
}

interface PendingBack {
  base: HistorySnapshot;
  timer: ReturnType<typeof setTimeout>;
}

let activeEntry: OverlayEntry | null = null;
let queuedEntry: OverlayEntry | null = null;
let pendingBack: PendingBack | null = null;
let listenerAttached = false;

const readOverlayId = (state: unknown): string | undefined => {
  if (state && typeof state === "object" && HISTORY_STATE_KEY in state) {
    const value = (state as Record<string, unknown>)[HISTORY_STATE_KEY];
    return typeof value === "string" ? value : undefined;
  }
  return undefined;
};

const snapshotHistory = (): HistorySnapshot => {
  const state = window.history.state as Record<string, unknown> | null;
  return {
    href: window.location.href,
    key: state?.key,
    idx: state?.idx,
  };
};

const matchesSnapshot = (snapshot: HistorySnapshot): boolean => {
  const state = window.history.state as Record<string, unknown> | null;
  return window.location.href === snapshot.href && state?.key === snapshot.key && state?.idx === snapshot.idx;
};

const stripOverlayMarker = () => {
  const currentState = window.history.state;
  if (!currentState || typeof currentState !== "object" || !(HISTORY_STATE_KEY in currentState)) {
    return;
  }
  const { [HISTORY_STATE_KEY]: _removed, ...rest } = currentState as Record<string, unknown>;
  try {
    window.history.replaceState(Object.keys(rest).length > 0 ? rest : null, "");
  } catch {
    // Ignore restricted history environments.
  }
};

const clearPendingBack = () => {
  if (!pendingBack) return;
  clearTimeout(pendingBack.timer);
  pendingBack = null;
};

const detachListenerIfIdle = () => {
  if (!listenerAttached || activeEntry || queuedEntry || pendingBack) return;
  window.removeEventListener("popstate", handlePopState, true);
  listenerAttached = false;
};

const pushEntry = (entry: OverlayEntry) => {
  entry.base = snapshotHistory();
  const currentState =
    window.history.state && typeof window.history.state === "object" ? (window.history.state as Record<string, unknown>) : {};
  try {
    window.history.pushState({ ...currentState, [HISTORY_STATE_KEY]: entry.id }, "");
    entry.pushed = true;
    activeEntry = entry;
  } catch {
    entry.pushed = false;
  }
};

const flushQueuedEntry = () => {
  if (!queuedEntry || pendingBack) return;
  const next = queuedEntry;
  queuedEntry = null;
  pushEntry(next);
  detachListenerIfIdle();
};

const handlePopState = (event: PopStateEvent) => {
  if (pendingBack) {
    const expectedBase = pendingBack.base;
    clearPendingBack();
    if (matchesSnapshot(expectedBase)) {
      event.stopImmediatePropagation();
    }
    flushQueuedEntry();
    detachListenerIfIdle();
    return;
  }

  if (!activeEntry) {
    detachListenerIfIdle();
    return;
  }

  const entry = activeEntry;
  if (readOverlayId(window.history.state) === entry.id) {
    return;
  }

  activeEntry = null;
  entry.pushed = false;
  if (matchesSnapshot(entry.base)) {
    event.stopImmediatePropagation();
  }
  entry.onDismiss();
  detachListenerIfIdle();
};

const attachListener = () => {
  if (listenerAttached) return;
  window.addEventListener("popstate", handlePopState, true);
  listenerAttached = true;
};

const acquireEntry = (entry: OverlayEntry) => {
  attachListener();
  if (pendingBack) {
    queuedEntry = entry;
    return;
  }
  pushEntry(entry);
  detachListenerIfIdle();
};

const releaseEntry = (entry: OverlayEntry, options: { popHistory: boolean }) => {
  if (queuedEntry === entry) {
    queuedEntry = null;
    detachListenerIfIdle();
    return;
  }

  if (activeEntry !== entry) {
    detachListenerIfIdle();
    return;
  }

  activeEntry = null;
  if (!entry.pushed) {
    detachListenerIfIdle();
    return;
  }
  entry.pushed = false;

  if (readOverlayId(window.history.state) !== entry.id) {
    detachListenerIfIdle();
    return;
  }

  if (!options.popHistory) {
    stripOverlayMarker();
    detachListenerIfIdle();
    return;
  }

  attachListener();
  clearPendingBack();
  const base = entry.base;
  const timer = setTimeout(() => {
    clearPendingBack();
    flushQueuedEntry();
    detachListenerIfIdle();
  }, PENDING_BACK_TIMEOUT_MS);
  pendingBack = { base, timer };
  window.history.back();
};

/**
 * Pushes a lightweight history guard while a full-screen overlay is open so the
 * browser/mobile back action dismisses the overlay instead of navigating away.
 * Returns a `releaseGuard` callback for explicit UI dismissal so the guard entry
 * is popped cleanly even when the parent unmounts the overlay upon close.
 */
export const useHistoryBackDismiss = (active: boolean, onDismiss: () => void): (() => void) => {
  const dismiss = useEffectEvent(onDismiss);
  const mountedRef = useRef(true);
  const entryRef = useRef<OverlayEntry | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!active || typeof window === "undefined") {
      return;
    }

    const entry: OverlayEntry = {
      id: `${sessionPrefix}:${++nextSequence}`,
      base: snapshotHistory(),
      pushed: false,
      onDismiss: () => dismiss(),
    };
    entryRef.current = entry;

    acquireEntry(entry);
    return () => {
      if (entryRef.current === entry) {
        entryRef.current = null;
      }
      releaseEntry(entry, { popHistory: mountedRef.current });
    };
  }, [active]);

  return useCallback(() => {
    const entry = entryRef.current;
    if (!entry) return;
    entryRef.current = null;
    releaseEntry(entry, { popHistory: true });
  }, []);
};
