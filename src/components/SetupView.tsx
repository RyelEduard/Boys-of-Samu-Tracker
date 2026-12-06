import React, { useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  CloudUpload,
  Copy,
  Download,
  FileSpreadsheet,
  LogOut,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  UserX,
  Vibrate,
  Volume2,
} from 'lucide-react';
import type {
  AdminRequest,
  AdminUser,
  AppSettings,
  AttendanceRecord,
  Session,
} from '../types/attendance';
import { formatEventLabel } from '../store/useAttendanceStore';
import { GoogleSignInButton } from './GoogleSignInButton';
import type { SheetsModalMode } from './GoogleSheetsModal';
import { PWAInstallButton } from './PWAInstallButton';

interface SetupViewProps {
  currentUser: User;
  isBootstrappedAdmin: boolean;
  admins: AdminUser[];
  adminRequests: AdminRequest[];
  hasLegacyLocalData: boolean;
  settings: AppSettings;
  sessions: Session[];
  records: AttendanceRecord[];
  activeSessionId: string;
  googleUser: User | null;
  needsAuth: boolean;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onSignOutAdmin: () => Promise<void>;
  onApproveAdminRequest: (req: AdminRequest) => Promise<void>;
  onRejectAdminRequest: (req: AdminRequest) => Promise<void>;
  onAddAdminManually: (uid: string, email: string, displayName: string) => Promise<void>;
  onRemoveAdmin: (uid: string) => Promise<void>;
  onMigrateLocalData: () => Promise<boolean>;
  onOpenGoogleSheets: (mode: SheetsModalMode) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onSelectSession: (id: string) => void;
  onClearSessionLogs: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => Promise<boolean> | boolean;
}

export const SetupView: React.FC<SetupViewProps> = ({
  currentUser,
  isBootstrappedAdmin,
  admins,
  adminRequests,
  hasLegacyLocalData,
  settings,
  sessions,
  records,
  activeSessionId,
  googleUser,
  needsAuth,
  onGoogleSignIn,
  onGoogleSignOut,
  onSignOutAdmin,
  onApproveAdminRequest,
  onRejectAdminRequest,
  onAddAdminManually,
  onRemoveAdmin,
  onMigrateLocalData,
  onOpenGoogleSheets,
  onUpdateSettings,
  onSelectSession,
  onClearSessionLogs,
  onDeleteSession,
  onExportBackup,
  onImportBackup,
}) => {
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [importMessage, setImportMessage] = useState<string>('');
  const [signingIn, setSigningIn] = useState(false);

  const [copiedUid, setCopiedUid] = useState(false);
  const [showAddAdminForm, setShowAddAdminForm] = useState(false);
  const [manualUid, setManualUid] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualName, setManualName] = useState('');
  const [adminStatusMsg, setAdminStatusMsg] = useState('');
  const [adminErrorMsg, setAdminErrorMsg] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [migratingLocal, setMigratingLocal] = useState(false);
  const [migrationMessage, setMigrationMessage] = useState('');

  const pendingRequests = adminRequests.filter((r) => r.status === 'pending');

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const ok = await onImportBackup(text);
    setImportMessage(
      ok
        ? 'Backup restored to Cloud Firestore.'
        : 'Invalid backup file. Please choose a PassCheck JSON export.'
    );
  };

  const handleSignInClick = async () => {
    setSigningIn(true);
    try {
      await onGoogleSignIn();
    } finally {
      setSigningIn(false);
    }
  };

  const handleCopyUid = async () => {
    try {
      await navigator.clipboard.writeText(currentUser.uid);
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleAddAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setAdminErrorMsg('');
    setAdminStatusMsg('');
    try {
      await onAddAdminManually(manualUid, manualEmail, manualName);
      setManualUid('');
      setManualEmail('');
      setManualName('');
      setShowAddAdminForm(false);
      setAdminStatusMsg('Admin added to Cloud Firestore.');
    } catch (err) {
      setAdminErrorMsg(
        err instanceof Error ? err.message : 'Unable to add admin.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleMigrateClick = async () => {
    setMigratingLocal(true);
    setMigrationMessage('');
    try {
      const ok = await onMigrateLocalData();
      setMigrationMessage(
        ok
          ? 'Local roster, sessions, and check-ins synced to Cloud Firestore.'
          : 'Could not import local data.'
      );
    } finally {
      setMigratingLocal(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left Column: Cloud Admin Team, Google Sheets, Android App & Preferences */}
      <div className="lg:col-span-6 space-y-5">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Admin Team &amp; Cloud Sync
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 truncate">
                  Signed in as {currentUser.email}
                  {isBootstrappedAdmin ? ' · Owner Admin' : ''}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onSignOutAdmin}
              className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Your Admin UID
              </p>
              <p className="text-xs font-mono text-slate-800 dark:text-slate-200 truncate">
                {currentUser.uid}
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyUid}
              aria-label="Copy admin UID"
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              {copiedUid ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          {adminErrorMsg && (
            <p className="text-xs font-medium text-rose-700 dark:text-rose-400">
              {adminErrorMsg}
            </p>
          )}
          {adminStatusMsg && (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              {adminStatusMsg}
            </p>
          )}

          {pendingRequests.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Pending Admin Requests ({pendingRequests.length})
              </p>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                {pendingRequests.map((req) => (
                  <li
                    key={req.uid}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {req.displayName}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {req.email}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onApproveAdminRequest(req)}
                        className="min-h-[36px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRejectAdminRequest(req)}
                        className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <UserX className="w-3.5 h-3.5" />
                        <span>Decline</span>
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Approved Co-Admins ({admins.length})
              </p>
              <button
                type="button"
                onClick={() => setShowAddAdminForm((v) => !v)}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Add by UID</span>
              </button>
            </div>

            {showAddAdminForm && (
              <form
                onSubmit={handleAddAdminSubmit}
                className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
              >
                <input
                  type="text"
                  required
                  value={manualUid}
                  onChange={(e) => setManualUid(e.target.value)}
                  placeholder="Firebase User UID"
                  className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="email"
                    required
                    value={manualEmail}
                    onChange={(e) => setManualEmail(e.target.value)}
                    placeholder="Admin Email"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <input
                    type="text"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder="Name (optional)"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddAdminForm(false)}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyAction}
                    className="min-h-[36px] px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    Save Admin
                  </button>
                </div>
              </form>
            )}

            {admins.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Other admins who create an account and verify their email can request access, and you can approve them here for real-time multi-device sync.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                {admins.map((admin) => (
                  <li
                    key={admin.uid}
                    className="px-3 py-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {admin.displayName}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {admin.email}
                      </p>
                    </div>
                    {admin.uid !== currentUser.uid && (
                      <button
                        type="button"
                        onClick={() => onRemoveAdmin(admin.uid)}
                        aria-label={`Remove admin ${admin.email}`}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {hasLegacyLocalData && (
          <section className="bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                <CloudUpload className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Existing Local Attendance Found
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Import your previously saved on-device members, sessions, and check-ins into Cloud Firestore so all admins can access them.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleMigrateClick}
              disabled={migratingLocal}
              className="w-full min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <CloudUpload className="w-4 h-4" />
              <span>
                {migratingLocal ? 'Uploading to Cloud...' : 'Import Local Data to Cloud'}
              </span>
            </button>
            {migrationMessage && (
              <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                {migrationMessage}
              </p>
            )}
          </section>
        )}

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Google Sheets Sync
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {needsAuth
                  ? 'Sign in with Google to import your group roster and sync ride attendance logs directly to Google Sheets.'
                  : `Connected as ${googleUser?.email ?? 'Google User'}${
                      settings.linkedSheetTitle
                        ? ` · Linked sheet: ${settings.linkedSheetTitle}`
                        : ''
                    }`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {needsAuth ? (
              <GoogleSignInButton
                onClick={handleSignInClick}
                disabled={signingIn}
                label={signingIn ? 'Signing in...' : 'Sign in with Google'}
              />
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onOpenGoogleSheets('sync-session')}
                  className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Manage Google Sheets</span>
                </button>
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Disconnect Sheets</span>
                </button>
              </>
            )}
          </div>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Android App Installation
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Install PassCheck on your Android home screen to launch full-screen, scan QR passes with your rear camera, and sync attendance in real time.
              </p>
            </div>
          </div>

          <div className="pt-1">
            <PWAInstallButton variant="card" />
          </div>
        </section>
      </div>

      {/* Right Column: Preferences, Sessions & Backup */}
      <div className="lg:col-span-6 space-y-5">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Preferences &amp; Feedback
          </h2>

          <div>
            <label
              htmlFor="settings-group-name"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Group / Organization Name
            </label>
            <input
              id="settings-group-name"
              type="text"
              value={settings.groupName}
              onChange={(e) => onUpdateSettings({ groupName: e.target.value })}
              placeholder="My Group"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            <div className="py-3 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Volume2 className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Scan Audio Chime
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Play confirmation tone when a pass scans
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.soundEnabled}
                onClick={() =>
                  onUpdateSettings({ soundEnabled: !settings.soundEnabled })
                }
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  settings.soundEnabled
                    ? 'bg-teal-700'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform ${
                    settings.soundEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Vibrate className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Android Haptic Vibration
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Vibrate device on successful check-in
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.vibrationEnabled}
                onClick={() =>
                  onUpdateSettings({
                    vibrationEnabled: !settings.vibrationEnabled,
                  })
                }
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  settings.vibrationEnabled
                    ? 'bg-teal-700'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform ${
                    settings.vibrationEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="pt-3 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {settings.theme === 'dark' ? (
                  <Moon className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                ) : (
                  <Sun className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                )}
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Appearance
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Light or dark theme
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ theme: 'light' })}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                    settings.theme === 'light'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Light
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ theme: 'dark' })}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                    settings.theme === 'dark'
                      ? 'bg-slate-950 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Dark
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Attendance Sessions
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {sessions.length} total
            </span>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {sessions.map((session) => {
              const count = records.filter((r) => r.sessionId === session.id).length;
              const isActive = session.id === activeSessionId;
              return (
                <li
                  key={session.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onSelectSession(session.id)}
                    className="min-w-0 text-left flex-1 cursor-pointer"
                  >
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {session.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      {session.date} · {formatEventLabel(session.eventType)} · {count} check-ins
                      {isActive ? ' · Active' : ''}
                    </p>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {count > 0 && (
                      <button
                        type="button"
                        onClick={() => onClearSessionLogs(session.id)}
                        className="min-h-[40px] px-2.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteSession(session.id)}
                      aria-label={`Delete session ${session.name}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Backup &amp; Restore Data
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Export your entire cloud roster, QR member IDs, and attendance logs as a JSON file, or restore a backup to Cloud Firestore.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onExportBackup}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Export JSON</span>
            </button>

            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>Restore JSON</span>
            </button>
          </div>

          {importMessage && (
            <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
              {importMessage}
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
