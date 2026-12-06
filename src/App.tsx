/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useMemo, useState } from 'react';
import {
  ClipboardList,
  Coffee,
  FileSpreadsheet,
  Moon,
  QrCode,
  ScanLine,
  SlidersHorizontal,
  Sun,
  Users,
} from 'lucide-react';
import { AdminAuthScreen } from './components/AdminAuthScreen';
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
import {
  computeTambikeSummaries,
  getCountedTambikeSessions,
  TambikeTrackerView,
} from './components/TambikeTrackerView';
import { todayIsoDate, useAttendanceStore } from './store/useAttendanceStore';
import {
  clearCachedAccessToken,
  googleSignIn,
} from './utils/googleAuth';

type NavTab = 'scan' | 'members' | 'logs' | 'tambikes' | 'setup';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('members');
  const store = useAttendanceStore();

  const [hasGoogleToken, setHasGoogleToken] = useState(false);
  const [sheetsModalOpen, setSheetsModalOpen] = useState(false);
  const [sheetsModalMode, setSheetsModalMode] =
    useState<SheetsModalMode>('sync-session');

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

  const flaggedTambikeCount = useMemo(() => {
    const summaries = computeTambikeSummaries(
      store.members,
      countedTambikes,
      store.records,
      todayIsoDate().slice(0, 7)
    );
    return summaries.filter((s) => s.isFlagged).length;
  }, [countedTambikes, store.members, store.records]);

  if (!store.authReady || !store.user) {
    return (
      <AdminAuthScreen
        user={store.user}
        authReady={store.authReady}
        onGoogleSignIn={handleGoogleSignIn}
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
      <OfflineIndicator />

      {/* Desktop Navigation Rail */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:fixed md:inset-y-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 z-30">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-slate-200 dark:border-slate-800">
          <div className="w-9 h-9 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
            <QrCode className="w-5 h-5" />
          </div>
          <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            PassCheck
          </span>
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
            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
              {store.user.email}
            </p>
          </div>
          <PWAInstallButton variant="card" />
        </div>
      </aside>

      {/* Mobile Compact Top App Bar (52px height) */}
      <header className="md:hidden sticky top-0 z-30 h-[52px] pt-safe bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
            <QrCode className="w-4 h-4" />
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

      {/* Main Content Workspace */}
      <div className="flex-1 md:pl-64 flex flex-col min-w-0">
        {/* Desktop Top Title Bar */}
        <div className="hidden md:flex h-16 px-8 items-center justify-between gap-8 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 sticky top-0 z-20">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white truncate">
            {pageTitles[activeTab]}
          </h1>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() =>
                openGoogleSheets(
                  activeTab === 'members' ? 'import-roster' : 'sync-session'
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

        <main className="flex-1 w-full max-w-7xl mx-auto p-4 sm:p-6 md:p-8 pb-24 md:pb-10">
          {activeTab === 'members' && (
            <MembersView
              members={store.members}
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
            />
          )}

          {activeTab === 'scan' && (
            <ScannerView
              members={store.members}
              sessions={store.sessions}
              activeSession={store.activeSession}
              records={store.records}
              settings={store.settings}
              onSelectSession={store.setActiveSession}
              onSelectEventSession={store.selectOrCreateEventSession}
              onCreateSession={(name, date) => store.createSession(name, date)}
              onLogAttendance={store.logAttendance}
              onChangeDuplicateScanMode={(duplicateScanMode) =>
                store.updateSettings({ duplicateScanMode })
              }
              onRemoveRecord={store.removeAttendanceRecord}
              onToggleSound={() =>
                store.updateSettings({
                  soundEnabled: !store.settings.soundEnabled,
                })
              }
              onGoToMembers={() => setActiveTab('members')}
              onGoToLogs={() => setActiveTab('logs')}
            />
          )}

          {activeTab === 'logs' && (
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
            />
          )}

          {activeTab === 'tambikes' && (
            <TambikeTrackerView
              members={store.members}
              sessions={store.sessions}
              records={store.records}
              onSetTambikeExempt={store.setMemberTambikeExempt}
            />
          )}

          {activeTab === 'setup' && (
            <SetupView
              currentUser={store.user}
              hasLegacyLocalData={store.hasLegacyLocalData}
              settings={store.settings}
              sessions={store.sessions}
              records={store.records}
              activeSessionId={store.activeSession.id}
              googleUser={store.user}
              needsAuth={needsGoogleAuth}
              onGoogleSignIn={handleGoogleSignIn}
              onGoogleSignOut={handleDisconnectSheets}
              onSignOutAdmin={handleAdminSignOut}
              onMigrateLocalData={store.migrateLocalDataToCloud}
              onOpenGoogleSheets={openGoogleSheets}
              onUpdateSettings={store.updateSettings}
              onSelectSession={store.setActiveSession}
              onClearSessionLogs={store.clearSessionLogs}
              onDeleteSession={store.deleteSession}
              onExportBackup={store.exportBackupJson}
              onImportBackup={store.importBackupJson}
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

      {/* Android Mobile Fixed Bottom Tab Bar (60px height) */}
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
    </div>
  );
}
