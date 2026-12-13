/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { APIProvider, useApiIsLoaded } from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  ClipboardList,
  Coffee,
  FileSpreadsheet,
  Moon,
  ScanLine,
  SlidersHorizontal,
  Sun,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { AdminAuthScreen } from './components/AdminAuthScreen';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import {
  GoogleSheetsModal,
  type SheetsModalMode,
} from './components/GoogleSheetsModal';
import { LogsView } from './components/LogsView';
import { MembersView } from './components/MembersView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ScannerView } from './components/ScannerView';
import { SetupView } from './components/SetupView';
import { StartupPermissionsScreen } from './components/StartupPermissionsScreen';
import {
  TambikeMapModal,
  type MapPinPoint,
} from './components/TambikeMapModal';
import {
  computeTambikeSummaries,
  formatMonthLabel,
  getCountedTambikeSessions,
  type MemberTambikeSummary,
  TambikeTrackerView,
} from './components/TambikeTrackerView';
import { useAppUpdater } from './hooks/useAppUpdater';
import {
  FOUNDING_OWNER_EMAIL,
  todayIsoDate,
  useAttendanceStore,
} from './store/useAttendanceStore';
import type { AttendanceRecord, Session } from './types/attendance';
import {
  setFallbackBackHandler,
  useBackButtonHandler,
} from './utils/backNavigation';
import {
  clearCachedAccessToken,
  googleSignIn,
} from './utils/googleAuth';
import {
  hasCompletedPermissionsOnboarding,
  setPermissionsOnboardingDone,
} from './utils/permissions';

type NavTab = 'scan' | 'members' | 'logs' | 'tambikes' | 'setup';

const BOS_LOGO_URL = '/assets/aistudio/received_2287619761786372_cf68ca57.jpeg';

const GOOGLE_MAPS_API_KEY =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';

function MapsGeocodingSync({
  status,
  hasCoords,
  hasName,
  onSyncName,
}: {
  status: string;
  hasCoords: boolean;
  hasName: boolean;
  onSyncName: () => void;
}) {
  const isLoaded = useApiIsLoaded();

  useEffect(() => {
    if (isLoaded && status === 'ready' && hasCoords && !hasName) {
      onSyncName();
    }
  }, [hasCoords, hasName, isLoaded, onSyncName, status]);

  return null;
}

function AppWorkspace({
  onOpenPermissionsSetup,
}: {
  onOpenPermissionsSetup: () => void;
}) {
  const [activeTab, setActiveTab] = useState<NavTab>('members');
  const store = useAttendanceStore();
  const {
    updater,
    checkForUpdates,
    installUpdate,
    dismissUpdate,
    setGithubRepo,
    revertToBuiltin,
  } = useAppUpdater();

  const [hasGoogleToken, setHasGoogleToken] = useState(false);
  const [sheetsModalOpen, setSheetsModalOpen] = useState(false);
  const [sheetsModalMode, setSheetsModalMode] =
    useState<SheetsModalMode>('sync-session');
  const [tambikeExportState, setTambikeExportState] = useState<{
    monthLabel: string;
    summaries: MemberTambikeSummary[];
  } | null>(null);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [quotaBannerDismissed, setQuotaBannerDismissed] = useState(false);
  const [mapModalState, setMapModalState] = useState<{
    isOpen: boolean;
    heading: string;
    subheading?: string;
    primaryPoint: MapPinPoint | null;
    extraPoints: MapPinPoint[];
  }>({
    isOpen: false,
    heading: '',
    primaryPoint: null,
    extraPoints: [],
  });
  const [fullViewOverride, setFullViewOverride] = useState(false);

  useEffect(() => {
    if (store.isOnline) {
      setFullViewOverride(false);
    }
  }, [store.isOnline]);

  useEffect(() => {
    const handleQuota = () => {
      setGmpQuotaExceeded(true);
      setQuotaBannerDismissed(false);
    };
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  const needsGoogleAuth = !store.user || !hasGoogleToken;

  const openGoogleSheets = (mode: SheetsModalMode) => {
    setSheetsModalMode(mode);
    setSheetsModalOpen(true);
  };

  const handleGoogleSignIn = async () => {
    const res = await googleSignIn();
    store.setUser(res.user);
    setHasGoogleToken(Boolean(res.accessToken));
  };

  const { updateSettings, setUser: setStoreUser } = store;

  const handleLinkSheet = useCallback(
    (linkedSheetId: string, linkedSheetTitle: string) => {
      updateSettings({ linkedSheetId, linkedSheetTitle });
    },
    [updateSettings]
  );

  const handleSaveDirectLink = useCallback(
    (link: {
      linkedSheetId: string;
      linkedSheetTitle: string;
      linkedSheetUrl: string;
      appsScriptUrl: string;
    }) => {
      updateSettings(link);
    },
    [updateSettings]
  );

  const handleSheetsAuthUpdated = useCallback(
    (user: NonNullable<typeof store.user>, token: string) => {
      setStoreUser(user);
      setHasGoogleToken(Boolean(token));
    },
    [setStoreUser]
  );

  const handleDisconnectSheets = useCallback(async () => {
    clearCachedAccessToken();
    setHasGoogleToken(false);
  }, []);

  const handleSignedOutSheets = useCallback(() => {
    setHasGoogleToken(false);
  }, []);

  const handleCloseSheetsModal = useCallback(() => {
    setSheetsModalOpen(false);
  }, []);

  const handleAdminSignOut = async () => {
    setHasGoogleToken(false);
    await store.signOutAdmin();
  };

  const countedTambikes = useMemo(
    () => getCountedTambikeSessions(store.sessions, store.records),
    [store.sessions, store.records]
  );

  const currentMonthSummaries = useMemo(() => {
    return computeTambikeSummaries(
      store.members,
      countedTambikes,
      store.records,
      todayIsoDate().slice(0, 7)
    );
  }, [countedTambikes, store.members, store.records]);

  const flaggedTambikeCount = useMemo(
    () => currentMonthSummaries.filter((s) => s.isFlagged).length,
    [currentMonthSummaries]
  );

  const handleSyncTambikeMonthly = useCallback(
    (monthLabel: string, summaries: MemberTambikeSummary[]) => {
      setTambikeExportState({ monthLabel, summaries });
      setSheetsModalMode('sync-tambike-monthly');
      setSheetsModalOpen(true);
    },
    []
  );

  const handleOpenLocationMap = useCallback((point: MapPinPoint) => {
    setMapModalState({
      isOpen: true,
      heading: point.title,
      subheading: point.subtitle,
      primaryPoint: point,
      extraPoints: [],
    });
  }, []);

  const handleOpenSessionMap = useCallback(
    (session: Session, focusRecord?: AttendanceRecord) => {
      const sessionLocRecords = store.records.filter(
        (r) =>
          r.sessionId === session.id &&
          typeof r.latitude === 'number' &&
          typeof r.longitude === 'number'
      );

      const recordPoints: MapPinPoint[] = sessionLocRecords.map((r) => ({
        id: r.id,
        title: r.memberName,
        subtitle: session.name,
        latitude: r.latitude!,
        longitude: r.longitude!,
        accuracy: r.locationAccuracy,
        locationName: r.locationName,
      }));

      let primary: MapPinPoint | null = null;
      if (
        focusRecord &&
        typeof focusRecord.latitude === 'number' &&
        typeof focusRecord.longitude === 'number'
      ) {
        primary = {
          id: focusRecord.id,
          title: focusRecord.memberName,
          subtitle: session.name,
          latitude: focusRecord.latitude,
          longitude: focusRecord.longitude,
          accuracy: focusRecord.locationAccuracy,
          locationName: focusRecord.locationName,
        };
      } else if (
        typeof session.latitude === 'number' &&
        typeof session.longitude === 'number'
      ) {
        primary = {
          id: `session-${session.id}`,
          title: session.name,
          subtitle: session.date,
          latitude: session.latitude,
          longitude: session.longitude,
          accuracy: session.locationAccuracy,
          locationName: session.locationName,
        };
      } else if (recordPoints.length > 0) {
        primary = recordPoints[0];
      }

      if (!primary) return;

      setMapModalState({
        isOpen: true,
        heading: focusRecord ? `${focusRecord.memberName} Check-In` : session.name,
        subheading: focusRecord ? `${session.name} · ${session.date}` : session.date,
        primaryPoint: primary,
        extraPoints: recordPoints,
      });
    },
    [store.records]
  );

  const handleOpenAllTambikeSpotsMap = useCallback(() => {
    const spots: MapPinPoint[] = [];

    for (const session of [...countedTambikes].reverse()) {
      const sessionRecords = store.records.filter((r) => r.sessionId === session.id);
      const riderCount = new Set(sessionRecords.map((r) => r.memberId)).size;
      const firstCoordRec = sessionRecords.find(
        (r) => typeof r.latitude === 'number' && typeof r.longitude === 'number'
      );

      const lat =
        typeof session.latitude === 'number'
          ? session.latitude
          : firstCoordRec?.latitude;
      const lng =
        typeof session.longitude === 'number'
          ? session.longitude
          : firstCoordRec?.longitude;

      if (typeof lat !== 'number' || typeof lng !== 'number') continue;

      spots.push({
        id: `tambike-spot-${session.id}`,
        title: session.name,
        subtitle: `${session.date} · ${riderCount} rider${riderCount === 1 ? '' : 's'}`,
        latitude: lat,
        longitude: lng,
        accuracy: session.locationAccuracy ?? firstCoordRec?.locationAccuracy,
        locationName: session.locationName || firstCoordRec?.locationName,
      });
    }

    if (spots.length === 0) return;

    setMapModalState({
      isOpen: true,
      heading: 'All Tambike Spots',
      subheading: `${spots.length} GPS-pinned Tambike location${spots.length === 1 ? '' : 's'}`,
      primaryPoint: spots[0],
      extraPoints: spots.slice(1),
    });
  }, [countedTambikes, store.records]);

  const handleCloseMapModal = useCallback(() => {
    setMapModalState((prev) => ({ ...prev, isOpen: false }));
  }, []);

  const handleRefreshNameSync = useCallback(() => {
    void store.refreshCurrentLocation(false);
  }, [store.refreshCurrentLocation]);

  useBackButtonHandler(sheetsModalOpen, handleCloseSheetsModal);
  useBackButtonHandler(mapModalState.isOpen, handleCloseMapModal);

  const isOfflineAutoScanOnly =
    !store.isOnline && store.settings.scanOnlyWhenOffline && !fullViewOverride;
  const isScanOnlyMode =
    store.settings.manualScanOnlyMode || isOfflineAutoScanOnly;

  const isAuthenticatedWorkspace = Boolean(
    store.authReady && store.user && store.accessStatus === 'approved'
  );

  useEffect(() => {
    setFallbackBackHandler(() => {
      if (!isAuthenticatedWorkspace) return false;
      if (store.settings.manualScanOnlyMode) {
        store.updateSettings({ manualScanOnlyMode: false });
        return true;
      }
      if (!isScanOnlyMode && activeTab !== 'members') {
        setActiveTab('members');
        return true;
      }
      return false;
    });
    return () => setFallbackBackHandler(null);
  }, [
    activeTab,
    isAuthenticatedWorkspace,
    isScanOnlyMode,
    store.settings.manualScanOnlyMode,
    store.updateSettings,
  ]);

  const handleToggleScanOnlyMode = useCallback(() => {
    if (isScanOnlyMode) {
      if (store.settings.manualScanOnlyMode) {
        store.updateSettings({ manualScanOnlyMode: false });
      } else {
        setFullViewOverride(true);
      }
    } else if (!store.isOnline && store.settings.scanOnlyWhenOffline) {
      setFullViewOverride(false);
    } else {
      store.updateSettings({ manualScanOnlyMode: true });
    }
  }, [
    isScanOnlyMode,
    store.isOnline,
    store.settings.manualScanOnlyMode,
    store.settings.scanOnlyWhenOffline,
    store.updateSettings,
  ]);

  if (!store.authReady || !store.user || store.accessStatus !== 'approved') {
    return (
      <AdminAuthScreen
        user={store.user}
        authReady={store.authReady}
        accessStatus={store.accessStatus}
        onGoogleSignIn={handleGoogleSignIn}
        onRecheckAccess={store.recheckAdminAccess}
        onSignOut={handleAdminSignOut}
      />
    );
  }

  const navItems: Array<{
    id: NavTab;
    label: string;
    mobileLabel: string;
    icon: typeof ScanLine;
    badge?: number;
  }> = [
    { id: 'members', label: 'Passes', mobileLabel: 'Passes', icon: Users },
    { id: 'scan', label: 'Scanner', mobileLabel: 'Scanner', icon: ScanLine },
    { id: 'logs', label: 'Attendance Log', mobileLabel: 'Logs', icon: ClipboardList },
    {
      id: 'tambikes',
      label: 'Tambike Tracker',
      mobileLabel: 'Tambike',
      icon: Coffee,
      badge: flaggedTambikeCount > 0 ? flaggedTambikeCount : undefined,
    },
    { id: 'setup', label: 'Setup', mobileLabel: 'Setup', icon: SlidersHorizontal },
  ];

  const pageTitles: Record<NavTab, string> = {
    members: 'Group QR Passes',
    scan: 'QR Attendance Scanner',
    logs: 'Attendance Log',
    tambikes: 'Tambike Streak & Monthly Tracker',
    setup: 'Admin & App Setup',
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col md:flex-row">
      {GOOGLE_MAPS_API_KEY && (
        <MapsGeocodingSync
          status={store.liveLocation.status}
          hasCoords={
            typeof store.liveLocation.latitude === 'number' &&
            typeof store.liveLocation.longitude === 'number'
          }
          hasName={Boolean(store.liveLocation.locationName)}
          onSyncName={handleRefreshNameSync}
        />
      )}

      {gmpQuotaExceeded && !quotaBannerDismissed && (
        <div
          role="alert"
          className="fixed top-0 inset-x-0 z-50 bg-amber-50 dark:bg-amber-950 border-b border-amber-300 dark:border-amber-800 px-4 py-2.5 text-xs text-amber-950 dark:text-amber-100 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <p className="truncate">
              Google Maps Platform free demo quota limit reached — GPS coordinates continue saving locally.{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline"
              >
                Learn how to resolve quota errors
              </a>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setQuotaBannerDismissed(true)}
            aria-label="Dismiss Google Maps quota notice"
            className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-amber-200/50 dark:hover:bg-amber-900 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {!isScanOnlyMode && (
        <OfflineIndicator
          pendingCount={store.pendingScans.length}
          isFlushing={store.isFlushingQueue}
          onSyncNow={store.flushPendingScans}
        />
      )}

      {/* Desktop Navigation Rail */}
      {!isScanOnlyMode && (
        <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 z-30">
          <div className="h-16 px-4 flex items-center gap-3 border-b border-slate-200 dark:border-slate-800">
            <div className="w-12 h-9 rounded-lg overflow-hidden bg-black border border-slate-800 flex items-center justify-center shrink-0 p-0.5">
              <img
                src={BOS_LOGO_URL}
                alt="Boys of Samu"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <span className="block text-sm font-extrabold tracking-tight text-slate-900 dark:text-white truncate">
                Boys of Samu
              </span>
              <span className="block text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                QR Tracker
              </span>
            </div>
          </div>

          <nav className="flex-1 p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="flex-1 text-left">{item.label}</span>
                  {item.badge !== undefined && (
                    <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold font-mono tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              <p className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                {store.settings.groupName}
              </p>
              <p className="mt-0.5 font-mono tabular-nums">
                {store.members.length} members · {store.sessions.length} sessions
              </p>
              {(() => {
                const emailLower = (store.user?.email ?? '').trim().toLowerCase();
                const roleLabel =
                  store.approvedAdmins.find((a) => a.email === emailLower)?.role ??
                  (emailLower === FOUNDING_OWNER_EMAIL ? 'App Owner' : undefined);
                return (
                  <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {roleLabel ? `${roleLabel} · ` : ''}
                    {store.user?.email}
                  </p>
                );
              })()}
            </div>
            <PWAInstallButton variant="card" />
          </div>
        </aside>
      )}

      {/* Scan-Only Mode Dedicated Top Bar */}
      {isScanOnlyMode ? (
        <header className="sticky top-0 z-30 pt-safe bg-slate-950 text-white border-b border-slate-800 px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-7 rounded-md overflow-hidden bg-black border border-slate-800 flex items-center justify-center shrink-0 p-0.5">
              <img
                src={BOS_LOGO_URL}
                alt="Boys of Samu"
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm sm:text-base font-extrabold tracking-tight truncate">
                  Scan-Only Mode
                </span>
                {!store.isOnline && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-600 text-white text-[10px] font-bold shrink-0">
                    <WifiOff className="w-3 h-3" />
                    <span>No Mobile Data</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {!store.isOnline
                  ? `Offline roster ready (${store.members.length} members)${
                      store.pendingScans.length > 0
                        ? ` · ${store.pendingScans.length} queued`
                        : ''
                    }`
                  : store.pendingScans.length > 0
                    ? `${store.pendingScans.length} scan(s) queued for sync`
                    : 'Focused QR scanner active'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {store.isOnline && store.pendingScans.length > 0 && (
              <button
                type="button"
                disabled={store.isFlushingQueue}
                onClick={() => void store.flushPendingScans()}
                className="min-h-[38px] px-3 rounded-xl bg-teal-700 hover:bg-teal-600 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                {store.isFlushingQueue ? 'Syncing...' : `Sync (${store.pendingScans.length})`}
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleScanOnlyMode}
              className="min-h-[38px] px-3 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-100 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              {store.settings.manualScanOnlyMode ? 'Exit Scan-Only' : 'Full App'}
            </button>
          </div>
        </header>
      ) : (
        /* Mobile Compact Top App Bar (52px height) */
        <header className="md:hidden sticky top-0 z-30 h-[52px] pt-safe bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-7 rounded-md overflow-hidden bg-black border border-slate-800 flex items-center justify-center shrink-0 p-0.5">
              <img
                src={BOS_LOGO_URL}
                alt="Boys of Samu"
                className="w-full h-full object-contain"
              />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white truncate">
              {pageTitles[activeTab]}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={() =>
                store.updateSettings({
                  theme: store.settings.theme === 'dark' ? 'light' : 'dark',
                })
              }
              aria-label="Toggle dark mode"
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {store.settings.theme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
          </div>
        </header>
      )}

      {/* Main Content Workspace */}
      <div
        className={`flex-1 flex flex-col min-w-0 ${
          isScanOnlyMode ? '' : 'md:pl-64'
        }`}
      >
        {/* Desktop Top Title Bar */}
        {!isScanOnlyMode && (
          <div className="hidden md:flex h-16 px-8 items-center justify-between gap-8 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 sticky top-0 z-20">
            <h1 className="text-xl font-bold text-slate-900 dark:text-white truncate">
              {pageTitles[activeTab]}
            </h1>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() =>
                  openGoogleSheets(
                    activeTab === 'members'
                      ? 'import-roster'
                      : activeTab === 'tambikes'
                        ? 'sync-tambike-monthly'
                        : 'sync-session'
                  )
                }
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>
                  {store.settings.appsScriptUrl ||
                  store.settings.linkedSheetUrl ||
                  !needsGoogleAuth
                    ? 'Google Sheets'
                    : 'Link Google Sheet'}
                </span>
              </button>
              <button
                type="button"
                onClick={() =>
                  store.updateSettings({
                    theme: store.settings.theme === 'dark' ? 'light' : 'dark',
                  })
                }
                aria-label="Toggle color theme"
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {store.settings.theme === 'dark' ? (
                  <Sun className="w-4 h-4" />
                ) : (
                  <Moon className="w-4 h-4" />
                )}
              </button>
              {activeTab !== 'scan' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('scan')}
                  className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <ScanLine className="w-4 h-4" />
                  <span>Open Scanner</span>
                </button>
              )}
            </div>
          </div>
        )}

        <main
          className={`flex-1 w-full max-w-7xl mx-auto p-4 sm:p-6 md:p-8 ${
            isScanOnlyMode ? 'pb-8' : 'pb-24 md:pb-10'
          }`}
        >
          {!isScanOnlyMode && (
            <AppUpdateBanner
              updater={updater}
              onInstallUpdate={() => void installUpdate()}
              onDismiss={dismissUpdate}
            />
          )}
          {!isScanOnlyMode && activeTab === 'members' && (
            <MembersView
              members={store.members}
              sessions={store.sessions}
              records={store.records}
              groupName={store.settings.groupName}
              onAddMember={store.addMember}
              onBulkAddMembers={store.bulkAddMembers}
              onUpdateMember={store.updateMember}
              onDeleteMember={store.deleteMember}
              onUpdateGroupName={(groupName) =>
                store.updateSettings({ groupName })
              }
              onLoadSampleGroup={store.loadSampleGroup}
              onOpenGoogleSheets={openGoogleSheets}
              onOpenSessionMap={handleOpenSessionMap}
            />
          )}

          {(isScanOnlyMode || activeTab === 'scan') && (
            <ScannerView
              members={store.members}
              sessions={store.sessions}
              activeSession={store.activeSession}
              records={store.records}
              settings={store.settings}
              liveLocation={store.liveLocation}
              pendingScansCount={store.pendingScans.length}
              isFlushingQueue={store.isFlushingQueue}
              queueSyncError={store.queueSyncError}
              onFlushPendingScans={store.flushPendingScans}
              onSelectSession={store.setActiveSession}
              onSelectEventSession={store.selectOrCreateEventSession}
              onCreateSession={(name, date) => store.createSession(name, date)}
              onLogAttendance={store.logAttendance}
              onSwitchAttendanceEvent={store.switchAttendanceEvent}
              onChangeDuplicateScanMode={(duplicateScanMode) =>
                store.updateSettings({ duplicateScanMode })
              }
              onRemoveRecord={store.removeAttendanceRecord}
              onToggleSound={() =>
                store.updateSettings({
                  soundEnabled: !store.settings.soundEnabled,
                })
              }
              onToggleLocation={() =>
                store.updateSettings({
                  locationEnabled: !store.settings.locationEnabled,
                })
              }
              onRefreshLocation={store.refreshCurrentLocation}
              onOpenLocationMap={handleOpenLocationMap}
              isScanOnlyMode={isScanOnlyMode}
              onToggleScanOnlyMode={handleToggleScanOnlyMode}
              onGoToMembers={() => setActiveTab('members')}
              onGoToLogs={() => setActiveTab('logs')}
            />
          )}

          {!isScanOnlyMode && activeTab === 'logs' && (
            <LogsView
              members={store.members}
              sessions={store.sessions}
              activeSession={store.activeSession}
              records={store.records}
              onSelectSession={store.setActiveSession}
              onSelectEventSession={store.selectOrCreateEventSession}
              onCreateSession={(name, date) => store.createSession(name, date)}
              onExportCsv={store.exportSessionCsv}
              onMarkManualPresent={(member, sessionId) =>
                store.logAttendance(member, sessionId, 'manual')
              }
              onRemoveRecord={store.removeAttendanceRecord}
              onOpenGoogleSheets={openGoogleSheets}
              onOpenSessionMap={handleOpenSessionMap}
            />
          )}

          {!isScanOnlyMode && activeTab === 'tambikes' && (
            <TambikeTrackerView
              members={store.members}
              sessions={store.sessions}
              records={store.records}
              onSetTambikeExempt={store.setMemberTambikeExempt}
              onSyncMonthlyToSheets={handleSyncTambikeMonthly}
              onOpenSessionMap={handleOpenSessionMap}
              onOpenAllSpotsMap={handleOpenAllTambikeSpotsMap}
            />
          )}

          {!isScanOnlyMode && activeTab === 'setup' && (
            <SetupView
              currentUser={store.user}
              approvedAdmins={store.approvedAdmins}
              hasLegacyLocalData={store.hasLegacyLocalData}
              settings={store.settings}
              liveLocation={store.liveLocation}
              updater={updater}
              sessions={store.sessions}
              records={store.records}
              activeSessionId={store.activeSession.id}
              googleUser={store.user}
              needsAuth={needsGoogleAuth}
              onGoogleSignIn={handleGoogleSignIn}
              onGoogleSignOut={handleDisconnectSheets}
              onSignOutAdmin={handleAdminSignOut}
              onAddApprovedAdmin={store.addApprovedAdmin}
              onRemoveApprovedAdmin={store.removeApprovedAdmin}
              onMigrateLocalData={store.migrateLocalDataToCloud}
              onOpenGoogleSheets={openGoogleSheets}
              onUpdateSettings={store.updateSettings}
              onRefreshLocation={store.refreshCurrentLocation}
              onCheckForUpdates={checkForUpdates}
              onInstallUpdate={installUpdate}
              onSetOtaGithubRepo={setGithubRepo}
              onRevertToBuiltinBundle={revertToBuiltin}
              onSelectSession={store.setActiveSession}
              onClearSessionLogs={store.clearSessionLogs}
              onDeleteSession={store.deleteSession}
              onExportBackup={store.exportBackupJson}
              onImportBackup={store.importBackupJson}
              onOpenPermissionsSetup={onOpenPermissionsSetup}
            />
          )}
        </main>
      </div>

      <GoogleSheetsModal
        isOpen={sheetsModalOpen}
        initialMode={sheetsModalMode}
        googleUser={store.user}
        needsAuth={needsGoogleAuth}
        members={store.members}
        activeSession={store.activeSession}
        records={store.records}
        tambikeSummaries={
          tambikeExportState?.summaries ?? currentMonthSummaries
        }
        tambikeMonthLabel={
          tambikeExportState?.monthLabel ??
          formatMonthLabel(todayIsoDate().slice(0, 7))
        }
        groupName={store.settings.groupName}
        linkedSheetId={store.settings.linkedSheetId}
        linkedSheetTitle={store.settings.linkedSheetTitle}
        linkedSheetUrl={store.settings.linkedSheetUrl}
        appsScriptUrl={store.settings.appsScriptUrl}
        onLinkSheet={handleLinkSheet}
        onSaveDirectLink={handleSaveDirectLink}
        onImportMembers={store.bulkAddMembers}
        onAuthUpdated={handleSheetsAuthUpdated}
        onSignedOut={handleSignedOutSheets}
        onClose={handleCloseSheetsModal}
      />

      <TambikeMapModal
        isOpen={mapModalState.isOpen}
        heading={mapModalState.heading}
        subheading={mapModalState.subheading}
        primaryPoint={mapModalState.primaryPoint}
        extraPoints={mapModalState.extraPoints}
        hasMapsApiKey={Boolean(GOOGLE_MAPS_API_KEY)}
        onClose={handleCloseMapModal}
      />

      {/* Android Mobile Fixed Bottom Tab Bar (60px height) */}
      {!isScanOnlyMode && (
        <nav
          aria-label="Primary navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
        >
          <div className="grid grid-cols-5 h-[60px]">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors cursor-pointer ${
                    isActive
                      ? 'text-teal-700 dark:text-teal-400'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <div className="relative">
                    <Icon
                      className="w-[21px] h-[21px]"
                      strokeWidth={isActive ? 2.4 : 1.9}
                    />
                    {item.badge !== undefined && (
                      <span className="absolute -top-1.5 -right-2 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center font-mono tabular-nums">
                        {item.badge}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] sm:text-[11px] font-semibold tracking-tight whitespace-nowrap">
                    {item.mobileLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}

export default function App() {
  const [permissionsReady, setPermissionsReady] = useState<boolean>(() =>
    hasCompletedPermissionsOnboarding()
  );

  const handleCompletePermissions = useCallback(() => {
    setPermissionsOnboardingDone(true);
    setPermissionsReady(true);
  }, []);

  const handleOpenPermissionsSetup = useCallback(() => {
    setPermissionsReady(false);
  }, []);

  useBackButtonHandler(
    !permissionsReady && hasCompletedPermissionsOnboarding(),
    handleCompletePermissions
  );

  if (!permissionsReady) {
    return <StartupPermissionsScreen onContinue={handleCompletePermissions} />;
  }

  if (!GOOGLE_MAPS_API_KEY) {
    return (
      <AppWorkspace onOpenPermissionsSetup={handleOpenPermissionsSetup} />
    );
  }

  return (
    <APIProvider
      apiKey={GOOGLE_MAPS_API_KEY}
      libraries={['marker', 'geocoding']}
    >
      <AppWorkspace onOpenPermissionsSetup={handleOpenPermissionsSetup} />
    </APIProvider>
  );
}
