import React from 'react';
import { ArrowDownCircle, Loader2, RefreshCw, X } from 'lucide-react';
import type { AppUpdaterState } from '../utils/appUpdater';

interface AppUpdateBannerProps {
  updater: AppUpdaterState;
  onInstallUpdate: () => void;
  onDismiss: () => void;
}

export const AppUpdateBanner: React.FC<AppUpdateBannerProps> = ({
  updater,
  onInstallUpdate,
  onDismiss,
}) => {
  const isWorking =
    updater.status === 'downloading' || updater.status === 'applying';
  const currentKey = updater.availableVersion || 'pwa-refresh';
  const isAvailable =
    updater.status === 'available' && updater.dismissedVersion !== currentKey;
  const isError =
    updater.status === 'error' &&
    Boolean(updater.availableVersion) &&
    updater.dismissedVersion !== currentKey;

  if (!isAvailable && !isWorking && !isError) {
    return null;
  }

  const versionLabel = updater.availableVersion
    ? updater.isNative
      ? `v${updater.availableVersion}`
      : updater.availableVersion
    : 'New version';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`mb-4 rounded-2xl border px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
        isError
          ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800'
          : 'bg-teal-50 dark:bg-teal-950/50 border-teal-200 dark:border-teal-800'
      }`}
    >
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        <div
          className={`w-10 h-10 rounded-xl text-white flex items-center justify-center shrink-0 ${
            isError ? 'bg-amber-600' : 'bg-teal-700'
          }`}
        >
          {isWorking ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <ArrowDownCircle className="w-5 h-5" />
          )}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            {isError
              ? `Update ${versionLabel} failed to install`
              : updater.status === 'downloading'
                ? `Downloading update (${updater.downloadPercent}%)`
                : updater.status === 'applying'
                  ? 'Installing update and reloading...'
                  : 'App update ready to install'}
          </p>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 truncate">
            {isError
              ? updater.errorMessage || 'Download failed. Try again or install the APK from GitHub Releases.'
              : `${versionLabel} · ${
                  updater.isNative
                    ? 'Updates in-app without reinstalling APK'
                    : 'Quick reload to apply latest features'
                }`}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {isError && updater.releaseUrl && (
          <a
            href={updater.releaseUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-3.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center justify-center whitespace-nowrap"
          >
            Download APK
          </a>
        )}
        <button
          type="button"
          disabled={isWorking}
          onClick={onInstallUpdate}
          className="flex-1 sm:flex-initial min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
        >
          {isWorking ? (
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          ) : (
            <RefreshCw className="w-4 h-4 shrink-0" />
          )}
          <span>
            {updater.status === 'downloading'
              ? `${updater.downloadPercent}%`
              : updater.status === 'applying'
                ? 'Reloading...'
                : isError
                  ? 'Retry'
                  : 'Update Now'}
          </span>
        </button>

        {!isWorking && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss update notification"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-teal-200 dark:border-teal-800 text-slate-600 dark:text-slate-300 hover:bg-teal-100/70 dark:hover:bg-teal-900/60 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
};
