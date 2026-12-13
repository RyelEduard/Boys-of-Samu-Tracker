import { useEffect, useId, useRef } from 'react';

interface BackHandlerEntry {
  id: string;
  close: () => void;
  pushedHistory: boolean;
}

declare global {
  interface Window {
    __bosHandleBack?: () => boolean;
  }
}

const backStack: BackHandlerEntry[] = [];
let fallbackHandler: (() => boolean) | null = null;
let listenersInstalled = false;
let ignoreNextPopstateCount = 0;

function closeTopPopup(): boolean {
  const top = backStack.pop();
  if (!top) return false;
  try {
    top.close();
  } catch {
    // ignore callback errors
  }
  return true;
}

function handleGlobalBack(): boolean {
  if (backStack.length > 0) {
    const top = backStack[backStack.length - 1];
    closeTopPopup();
    if (
      top?.pushedHistory &&
      typeof window !== 'undefined' &&
      window.history.state &&
      typeof window.history.state === 'object' &&
      (window.history.state as { bosBackId?: string }).bosBackId === top.id
    ) {
      ignoreNextPopstateCount += 1;
      window.history.back();
    }
    return true;
  }

  if (fallbackHandler) {
    try {
      return fallbackHandler();
    } catch {
      return false;
    }
  }

  return false;
}

function ensureBackListeners() {
  if (listenersInstalled || typeof window === 'undefined') return;
  listenersInstalled = true;

  window.__bosHandleBack = handleGlobalBack;

  window.addEventListener('popstate', () => {
    if (ignoreNextPopstateCount > 0) {
      ignoreNextPopstateCount -= 1;
      return;
    }
    if (backStack.length > 0) {
      closeTopPopup();
      return;
    }
    if (fallbackHandler) {
      try {
        fallbackHandler();
      } catch {
        // ignore fallback errors
      }
    }
  });
}

export function setFallbackBackHandler(handler: (() => boolean) | null): void {
  ensureBackListeners();
  fallbackHandler = handler;
}

export function useBackButtonHandler(isOpen: boolean, onClose: () => void): void {
  const id = useId();
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    ensureBackListeners();

    let pushedHistory = false;
    try {
      window.history.pushState({ bosBackId: id }, '');
      pushedHistory = true;
    } catch {
      pushedHistory = false;
    }

    const entry: BackHandlerEntry = {
      id,
      close: () => onCloseRef.current(),
      pushedHistory,
    };
    backStack.push(entry);

    return () => {
      const idx = backStack.findIndex((item) => item.id === id);
      if (idx !== -1) {
        const [removed] = backStack.splice(idx, 1);
        if (
          removed.pushedHistory &&
          window.history.state &&
          typeof window.history.state === 'object' &&
          (window.history.state as { bosBackId?: string }).bosBackId === id
        ) {
          ignoreNextPopstateCount += 1;
          window.history.back();
        }
      }
    };
  }, [id, isOpen]);
}
