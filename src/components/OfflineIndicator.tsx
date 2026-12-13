import React from 'react';
import { CloudUpload, RefreshCw, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface OfflineIndicatorProps {
  pendingCount?: number;
  isFlushing?: boolean;
  onSyncNow?: () => void;
}

export const OfflineIndicator: React.FC<OfflineIndicatorProps> = ({
  pendingCount = 0,
  isFlushing = false,
  onSyncNow,
}) => {
  const isOnline = useOnlineStatus();

  if (isOnline && pendingCount === 0) return null;

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed top-[calc(var(--safe-area-inset-top,env(safe-area-inset-top,0px))+3.75rem)] right-3 sm:top-[calc(var(--safe-area-inset-top,env(safe-area-inset-top,0px))+1rem)] sm:right-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white shadow-md"
      >
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
        <span className="whitespace-nowrap">
          {pendingCount > 0
            ? `Offline Mode · ${pendingCount} queued`
            : 'Offline Mode · Scans queue locally'}
        </span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-[calc(var(--safe-area-inset-top,env(safe-area-inset-top,0px))+3.75rem)] right-3 sm:top-[calc(var(--safe-area-inset-top,env(safe-area-inset-top,0px))+1rem)] sm:right-4 z-50 flex items-center gap-2 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white shadow-md"
    >
      <CloudUpload className="w-3.5 h-3.5 shrink-0" />
      <span className="font-mono tabular-nums whitespace-nowrap">
        {pendingCount} queued
      </span>
      {onSyncNow && (
        <button
          type="button"
          onClick={onSyncNow}
          disabled={isFlushing}
          className="min-h-[28px] px-2.5 rounded-lg bg-white/20 hover:bg-white/30 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${isFlushing ? 'animate-spin' : ''}`} />
          <span>{isFlushing ? 'Syncing' : 'Sync Now'}</span>
        </button>
      )}
    </div>
  );
};
