import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Camera,
  CheckCircle2,
  FolderDown,
  MapPin,
  RefreshCw,
  Settings,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  getAllPermissionStatuses,
  isNativeCapacitorApp,
  openNativeAppSettings,
  openNativeStorageSettings,
  type PermissionKey,
  type PermissionStateValue,
  type PermissionStatuses,
  requestAllStartupPermissions,
  requestSinglePermission,
} from '../utils/permissions';

const BOS_LOGO_URL = '/assets/aistudio/received_2287619761786372_cf68ca57.jpeg';

interface StartupPermissionsScreenProps {
  onContinue: () => void;
}

const PERMISSION_ITEMS: Array<{
  key: PermissionKey;
  title: string;
  description: string;
  requiredLabel: string;
  icon: typeof Camera;
}> = [
  {
    key: 'camera',
    title: 'Camera Access',
    description: 'Scan rider QR passes instantly at Tambike and ride check-ins.',
    requiredLabel: 'Scanner',
    icon: Camera,
  },
  {
    key: 'location',
    title: 'GPS Location',
    description: 'Pin ride and Tambike meetup spots automatically on check-in.',
    requiredLabel: 'Tambike Map',
    icon: MapPin,
  },
  {
    key: 'storage',
    title: 'Downloads & Storage',
    description:
      'Save QR passes, CSVs, backups, and updates into Downloads/BoysOfSamu. (Android 13+ lists this as Photos & videos or All files access.)',
    requiredLabel: 'Files & Updates',
    icon: FolderDown,
  },
  {
    key: 'notifications',
    title: 'Notifications',
    description: 'Show download progress and app update alerts.',
    requiredLabel: 'Optional',
    icon: Bell,
  },
];

function StatusBadge({ status }: { status: PermissionStateValue }) {
  if (status === 'granted') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 text-[11px] font-semibold">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>Allowed</span>
      </span>
    );
  }
  if (status === 'denied') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 text-[11px] font-semibold">
        <XCircle className="w-3.5 h-3.5" />
        <span>Blocked</span>
      </span>
    );
  }
  if (status === 'unsupported') {
    return (
      <span className="inline-flex items-center px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[11px] font-semibold">
        Browser Managed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 text-[11px] font-semibold">
      Needs Access
    </span>
  );
}

export const StartupPermissionsScreen: React.FC<StartupPermissionsScreenProps> = ({
  onContinue,
}) => {
  const [statuses, setStatuses] = useState<PermissionStatuses>({
    camera: 'prompt',
    location: 'prompt',
    storage: 'prompt',
    notifications: 'prompt',
  });
  const [requestingAll, setRequestingAll] = useState(false);
  const [requestingKey, setRequestingKey] = useState<PermissionKey | null>(null);
  const isNative = isNativeCapacitorApp();

  const refreshStatuses = useCallback(async () => {
    const next = await getAllPermissionStatuses();
    setStatuses(next);
  }, []);

  useEffect(() => {
    void refreshStatuses();
    const onFocus = () => {
      void refreshStatuses();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [refreshStatuses]);

  const handleAllowAll = async () => {
    setRequestingAll(true);
    try {
      const next = await requestAllStartupPermissions();
      setStatuses(next);
    } finally {
      setRequestingAll(false);
    }
  };

  const handleAllowSingle = async (key: PermissionKey) => {
    setRequestingKey(key);
    try {
      await requestSinglePermission(key);
      await refreshStatuses();
    } finally {
      setRequestingKey(null);
    }
  };

  const hasDenied =
    statuses.camera === 'denied' ||
    statuses.location === 'denied' ||
    statuses.storage === 'denied';

  const coreAllReady =
    (statuses.camera === 'granted' || statuses.camera === 'unsupported') &&
    (statuses.location === 'granted' || statuses.location === 'unsupported') &&
    (statuses.storage === 'granted' || statuses.storage === 'unsupported');

  return (
    <div className="min-h-screen bg-[#F7F8FA] dark:bg-slate-950 flex items-center justify-center px-4 pt-[calc(var(--safe-area-inset-top,env(safe-area-inset-top,0px))+1rem)] pb-[calc(var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))+1rem)]">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="w-16 h-11 rounded-xl overflow-hidden bg-black border border-slate-800 flex items-center justify-center shrink-0 p-1">
            <img
              src={BOS_LOGO_URL}
              alt="Boys of Samu"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
              App Permissions Setup
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enable device access before opening Boys of Samu Tracker
            </p>
          </div>
        </div>

        <ul className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {PERMISSION_ITEMS.map((item) => {
            const Icon = item.icon;
            const current = statuses[item.key];
            const isBusy = requestingAll || requestingKey === item.key;

            return (
              <li
                key={item.key}
                className="p-3.5 flex items-center justify-between gap-3 bg-white dark:bg-slate-900"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        {item.title}
                      </p>
                      <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        {item.requiredLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1.5 shrink-0">
                  <StatusBadge status={current} />
                  {current !== 'granted' && current !== 'unsupported' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleAllowSingle(item.key)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-[11px] font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      {requestingKey === item.key ? 'Asking...' : 'Allow'}
                    </button>
                  )}
                  {isNative && item.key === 'storage' && (
                    <button
                      type="button"
                      onClick={() => openNativeStorageSettings()}
                      className="min-h-[30px] px-2 rounded-lg text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                    >
                      All Files Access
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        {hasDenied && (
          <div className="rounded-xl p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-2">
            <p className="leading-relaxed">
              One or more permissions were blocked. Open your{' '}
              {isNative ? 'Android App Settings → Permissions' : 'browser Site Settings'}{' '}
              and switch Camera, Location, and Files/Storage to <strong>Allow</strong>, then tap Recheck.
            </p>
            <div className="flex flex-wrap gap-2">
              {isNative && (
                <button
                  type="button"
                  onClick={() => openNativeAppSettings()}
                  className="min-h-[36px] px-3 rounded-lg bg-amber-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Open App Settings</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void refreshStatuses()}
                className="min-h-[36px] px-3 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Recheck</span>
              </button>
            </div>
          </div>
        )}

        <div className="space-y-2.5 pt-1">
          {!coreAllReady && (
            <button
              type="button"
              disabled={requestingAll}
              onClick={() => void handleAllowAll()}
              className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{requestingAll ? 'Requesting Permissions...' : 'Allow All Permissions'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onContinue}
            className={`w-full min-h-[46px] rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer ${
              coreAllReady
                ? 'bg-teal-700 hover:bg-teal-800 text-white'
                : 'border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            <span>{coreAllReady ? 'Open Boys of Samu Tracker' : 'Continue to App'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
