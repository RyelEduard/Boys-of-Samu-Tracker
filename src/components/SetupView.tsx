import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowDownCircle,
  CheckCircle2,
  CloudUpload,
  Download,
  FileSpreadsheet,
  Link2,
  Loader2,
  LogOut,
  MapPin,
  Moon,
  RefreshCw,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  UserPlus,
  Vibrate,
  Volume2,
  WifiOff,
} from 'lucide-react';
import type {
  AppSettings,
  ApprovedAdmin,
  AttendanceRecord,
  LiveLocationState,
  LocationSnapshot,
  Session,
} from '../types/attendance';
import {
  formatEventLabel,
  FOUNDING_OWNER_EMAIL,
} from '../store/useAttendanceStore';
import type { AppUpdaterState } from '../utils/appUpdater';
import { formatLocationLabel } from '../utils/location';
import { GoogleSignInButton } from './GoogleSignInButton';
import type { SheetsModalMode } from './GoogleSheetsModal';
import { PWAInstallButton } from './PWAInstallButton';

interface SetupViewProps {
  currentUser: User;
  approvedAdmins: ApprovedAdmin[];
  hasLegacyLocalData: boolean;
  settings: AppSettings;
  liveLocation: LiveLocationState;
  updater: AppUpdaterState;
  sessions: Session[];
  records: AttendanceRecord[];
  activeSessionId: string;
  googleUser: User | null;
  needsAuth: boolean;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onSignOutAdmin: () => Promise<void>;
  onAddApprovedAdmin: (input: {
    email: string;
    name: string;
    role: 'Chairman / BOD' | 'Admin';
  }) => Promise<{ ok: boolean; error?: string }>;
  onRemoveApprovedAdmin: (
    email: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onMigrateLocalData: () => Promise<boolean>;
  onOpenGoogleSheets: (mode: SheetsModalMode) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onRefreshLocation: (force?: boolean) => Promise<LocationSnapshot | null>;
  onCheckForUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  onSetOtaGithubRepo: (repo: string) => string;
  onRevertToBuiltinBundle: () => Promise<void>;
  onSelectSession: (id: string) => void;
  onClearSessionLogs: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onExportBackup: () => void;
  onImportBackup: (jsonText: string) => Promise<boolean> | boolean;
  onOpenPermissionsSetup: () => void;
}

export const SetupView: React.FC<SetupViewProps> = ({
  currentUser,
  approvedAdmins,
  hasLegacyLocalData,
  settings,
  liveLocation,
  updater,
  sessions,
  records,
  activeSessionId,
  googleUser,
  needsAuth,
  onGoogleSignIn,
  onGoogleSignOut,
  onSignOutAdmin,
  onAddApprovedAdmin,
  onRemoveApprovedAdmin,
  onMigrateLocalData,
  onOpenGoogleSheets,
  onUpdateSettings,
  onRefreshLocation,
  onCheckForUpdates,
  onInstallUpdate,
  onSetOtaGithubRepo,
  onRevertToBuiltinBundle,
  onSelectSession,
  onClearSessionLogs,
  onDeleteSession,
  onExportBackup,
  onImportBackup,
  onOpenPermissionsSetup,
}) => {
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [importMessage, setImportMessage] = useState<string>('');
  const [signingIn, setSigningIn] = useState(false);
  const [sheetsAuthError, setSheetsAuthError] = useState('');
  const [migratingLocal, setMigratingLocal] = useState(false);
  const [migrationMessage, setMigrationMessage] = useState('');
  const [repoInput, setRepoInput] = useState(updater.githubRepo);
  const [repoSavedMsg, setRepoSavedMsg] = useState('');
  const [adminEmailInput, setAdminEmailInput] = useState('');
  const [adminNameInput, setAdminNameInput] = useState('');
  const [adminRoleInput, setAdminRoleInput] = useState<'Admin' | 'Chairman / BOD'>('Admin');
  const [adminFeedback, setAdminFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [savingAdmin, setSavingAdmin] = useState(false);

  useEffect(() => {
    setRepoInput(updater.githubRepo);
  }, [updater.githubRepo]);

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
    setSheetsAuthError('');
    try {
      await onGoogleSignIn();
    } catch (err) {
      setSheetsAuthError(
        err instanceof Error ? err.message : 'Google sign-in failed.'
      );
    } finally {
      setSigningIn(false);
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
      {/* Left Column: Cloud Admin Account, Google Sheets, Android App & Preferences */}
      <div className="lg:col-span-6 space-y-5">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Admin Account &amp; Cloud Sync
                </h2>
                {(() => {
                  const currentEmailLower = (currentUser.email ?? '').trim().toLowerCase();
                  const currentAdmin = approvedAdmins.find((a) => a.email === currentEmailLower);
                  const roleLabel =
                    currentAdmin?.role ??
                    (currentEmailLower === FOUNDING_OWNER_EMAIL ? 'App Owner' : 'Admin');
                  return (
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                        roleLabel === 'App Owner'
                          ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                          : 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300'
                      }`}
                    >
                      {roleLabel}
                    </span>
                  );
                })()}
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 truncate">
                Signed in as {currentUser.email} · Real-time Firestore active
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOutAdmin}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </section>

        {/* Approved Admins Security Allowlist */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Approved Admins (Security Lock)
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Only approved admin emails on this list can sign in and access Boys of Samu rosters, passes, or logs.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
              {approvedAdmins.some((a) => a.email === FOUNDING_OWNER_EMAIL)
                ? approvedAdmins.length
                : approvedAdmins.length + 1}{' '}
              approved
            </span>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!adminEmailInput.trim()) return;
              setSavingAdmin(true);
              setAdminFeedback(null);
              try {
                const res = await onAddApprovedAdmin({
                  email: adminEmailInput,
                  name: adminNameInput,
                  role: adminRoleInput,
                });
                if (res.ok) {
                  setAdminFeedback({
                    ok: true,
                    msg: `${adminEmailInput.trim().toLowerCase()} approved for admin access.`,
                  });
                  setAdminEmailInput('');
                  setAdminNameInput('');
                } else {
                  setAdminFeedback({
                    ok: false,
                    msg: res.error || 'Could not add admin.',
                  });
                }
              } finally {
                setSavingAdmin(false);
              }
            }}
            className="space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="email"
                required
                value={adminEmailInput}
                onChange={(e) => setAdminEmailInput(e.target.value)}
                placeholder="officer@gmail.com"
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <input
                type="text"
                value={adminNameInput}
                onChange={(e) => setAdminNameInput(e.target.value)}
                placeholder="Officer name (optional)"
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Approved admin role"
                value={adminRoleInput}
                onChange={(e) =>
                  setAdminRoleInput(
                    e.target.value === 'Chairman / BOD' ? 'Chairman / BOD' : 'Admin'
                  )
                }
                className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="Admin">Admin</option>
                <option value="Chairman / BOD">Chairman / BOD</option>
              </select>

              <button
                type="submit"
                disabled={savingAdmin}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span>{savingAdmin ? 'Saving...' : 'Approve Admin Email'}</span>
              </button>
            </div>
          </form>

          {adminFeedback && (
            <p
              className={`text-xs font-medium ${
                adminFeedback.ok
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-rose-700 dark:text-rose-400'
              }`}
            >
              {adminFeedback.msg}
            </p>
          )}

          <ul className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-xl overflow-hidden">
            {!approvedAdmins.some((a) => a.email === FOUNDING_OWNER_EMAIL) && (
              <li className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/50">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    App Owner
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {FOUNDING_OWNER_EMAIL} · App Owner
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                  App Owner
                </span>
              </li>
            )}
            {approvedAdmins.map((admin) => {
              const isOwner = admin.email === FOUNDING_OWNER_EMAIL;
              const isSelf =
                admin.email === (currentUser.email ?? '').trim().toLowerCase();
              const locked = isOwner || isSelf;
              return (
                <li
                  key={admin.email}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {admin.name}
                      {isSelf ? ' (You)' : ''}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {admin.email} · {isOwner ? 'App Owner' : admin.role}
                    </p>
                  </div>
                  {locked ? (
                    <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                      {isOwner ? 'App Owner' : 'Active'}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await onRemoveApprovedAdmin(admin.email);
                        if (!res.ok && res.error) {
                          setAdminFeedback({ ok: false, msg: res.error });
                        }
                      }}
                      aria-label={`Revoke admin access for ${admin.email}`}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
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
                {settings.appsScriptUrl || settings.linkedSheetUrl || settings.linkedSheetId
                  ? `Direct link active${
                      settings.linkedSheetTitle
                        ? ` · ${settings.linkedSheetTitle}`
                        : ''
                    }${
                      settings.appsScriptUrl
                        ? ' (Sync & Import ready)'
                        : ' (Import ready)'
                    }`
                  : !needsAuth
                    ? `Connected as ${googleUser?.email ?? 'Google User'}${
                        settings.linkedSheetTitle
                          ? ` · Linked sheet: ${settings.linkedSheetTitle}`
                          : ''
                      }`
                    : 'Link a Google Sheet directly with a URL (works with any email and Android APK), or sign in with Google.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenGoogleSheets('sync-session')}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Link2 className="w-4 h-4" />
              <span>
                {settings.appsScriptUrl || settings.linkedSheetUrl || !needsAuth
                  ? 'Manage Google Sheets'
                  : 'Link Google Sheet Directly'}
              </span>
            </button>

            {needsAuth ? (
              <GoogleSignInButton
                onClick={handleSignInClick}
                disabled={signingIn}
                label={signingIn ? 'Signing in...' : 'Sign in with Google'}
              />
            ) : (
              <button
                type="button"
                onClick={onGoogleSignOut}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Disconnect Google</span>
              </button>
            )}
          </div>

          {sheetsAuthError && (
            <div className="rounded-xl p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{sheetsAuthError}</span>
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                App Updates &amp; Installation
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                v{updater.currentVersion} ·{' '}
                {updater.isNative ? 'Android APK (OTA enabled)' : 'Web / PWA'}
                {updater.isNative && updater.activeBundleId !== 'builtin'
                  ? ' · Live updated'
                  : ''}
              </p>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {updater.isNative
                  ? 'Check for new versions and apply updates directly inside the app without downloading a new APK from GitHub.'
                  : 'Install PassCheck to your home screen or check for the latest web update.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {updater.status === 'available' ||
            updater.status === 'downloading' ||
            updater.status === 'applying' ? (
              <button
                type="button"
                disabled={
                  updater.status === 'downloading' ||
                  updater.status === 'applying'
                }
                onClick={() => void onInstallUpdate()}
                className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                {updater.status === 'downloading' ||
                updater.status === 'applying' ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <ArrowDownCircle className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {updater.status === 'downloading'
                    ? `Downloading ${updater.downloadPercent}%...`
                    : updater.status === 'applying'
                      ? 'Applying & reloading...'
                      : `Update Now${
                          updater.availableVersion && updater.isNative
                            ? ` (v${updater.availableVersion})`
                            : ''
                        }`}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={updater.status === 'checking'}
                onClick={() => void onCheckForUpdates()}
                className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <RefreshCw
                  className={`w-4 h-4 shrink-0 ${
                    updater.status === 'checking' ? 'animate-spin' : ''
                  }`}
                />
                <span>
                  {updater.status === 'checking'
                    ? 'Checking...'
                    : 'Check for Updates'}
                </span>
              </button>
            )}

            {updater.isNative && updater.activeBundleId !== 'builtin' && (
              <button
                type="button"
                onClick={() => void onRevertToBuiltinBundle()}
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>Revert to Built-in</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenPermissionsSetup}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Device Permissions</span>
            </button>

            {updater.githubRepo && (
              <a
                href={`https://github.com/${updater.githubRepo}/releases`}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>Download Releases</span>
              </a>
            )}
          </div>

          {updater.status === 'up-to-date' && !updater.errorMessage && (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>You are running the latest version.</span>
            </p>
          )}

          {updater.errorMessage && (
            <div className="rounded-xl p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{updater.errorMessage}</span>
            </div>
          )}

          {updater.isNative && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <label
                htmlFor="ota-github-repo"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                GitHub Updates Repository (owner/repo)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="ota-github-repo"
                  type="text"
                  value={repoInput}
                  onChange={(e) => {
                    setRepoInput(e.target.value);
                    setRepoSavedMsg('');
                  }}
                  placeholder="username/passcheck"
                  className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <button
                  type="button"
                  onClick={() => {
                    const saved = onSetOtaGithubRepo(repoInput);
                    setRepoInput(saved);
                    setRepoSavedMsg(
                      saved
                        ? `Update source set to ${saved}`
                        : 'Enter a valid owner/repo (e.g. username/repo).'
                    );
                  }}
                  className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Save
                </button>
              </div>
              {repoSavedMsg && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  {repoSavedMsg}
                </p>
              )}
            </div>
          )}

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

            <div className="py-3 space-y-2.5">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <MapPin className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Automatic GPS Tambike Location
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Attach spot name &amp; coordinates when logging check-ins
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.locationEnabled}
                  onClick={() => {
                    const next = !settings.locationEnabled;
                    onUpdateSettings({ locationEnabled: next });
                    if (next) {
                      void onRefreshLocation(true);
                    }
                  }}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    settings.locationEnabled
                      ? 'bg-teal-700'
                      : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform ${
                      settings.locationEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {settings.locationEnabled && (
                <div className="pl-7 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span
                    className={
                      liveLocation.status === 'denied' ||
                      liveLocation.status === 'unavailable'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }
                  >
                    {liveLocation.status === 'locating'
                      ? 'Acquiring GPS fix...'
                      : liveLocation.status === 'ready'
                        ? `Current spot: ${formatLocationLabel(liveLocation)}`
                        : liveLocation.errorMessage ||
                          'Tap Test GPS to verify location permission.'}
                  </span>
                  <button
                    type="button"
                    disabled={liveLocation.status === 'locating'}
                    onClick={() => void onRefreshLocation(true)}
                    className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        liveLocation.status === 'locating' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>Test GPS</span>
                  </button>
                </div>
              )}
            </div>

            <div className="py-3 space-y-2.5">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <WifiOff className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Auto Scan-Only When Offline
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Open streamlined QR Scan-Only Mode when mobile data is off and queue check-ins locally
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.scanOnlyWhenOffline}
                  onClick={() =>
                    onUpdateSettings({
                      scanOnlyWhenOffline: !settings.scanOnlyWhenOffline,
                    })
                  }
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    settings.scanOnlyWhenOffline
                      ? 'bg-teal-700'
                      : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform ${
                      settings.scanOnlyWhenOffline
                        ? 'translate-x-5'
                        : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
              <div className="pl-7">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ manualScanOnlyMode: true })}
                  className="min-h-[38px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <ScanLine className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  <span>Enter Scan-Only Mode Now</span>
                </button>
              </div>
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
          {sessions.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No saved sessions yet. Dates appear here only once at least one attendance check-in is logged.
            </div>
          ) : (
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
          )}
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
