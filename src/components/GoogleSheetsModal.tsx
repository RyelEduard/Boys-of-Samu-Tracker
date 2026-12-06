import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { formatEventLabel } from '../store/useAttendanceStore';
import type { AttendanceRecord, Member, Session } from '../types/attendance';
import { clearCachedAccessToken, getAccessToken, googleSignIn } from '../utils/googleAuth';
import {
  buildRosterSheetRows,
  buildSessionSheetRows,
  createAttendanceSpreadsheet,
  getSpreadsheetMetadata,
  GoogleTokenExpiredError,
  listUserSpreadsheets,
  readSheetValues,
  writeRowsToSheetTab,
  type DriveSpreadsheetItem,
  type SpreadsheetMetadata,
} from '../utils/googleSheets';
import { GoogleSignInButton } from './GoogleSignInButton';

export type SheetsModalMode = 'sync-session' | 'sync-roster' | 'import-roster';

interface GoogleSheetsModalProps {
  isOpen: boolean;
  initialMode: SheetsModalMode;
  googleUser: User | null;
  needsAuth: boolean;
  members: Member[];
  activeSession: Session;
  records: AttendanceRecord[];
  groupName: string;
  linkedSheetId?: string;
  linkedSheetTitle?: string;
  onLinkSheet: (sheetId: string, sheetTitle: string) => void;
  onImportMembers: (rowsText: string) => Promise<number> | number;
  onAuthUpdated: (user: User, token: string) => void;
  onSignedOut: () => void;
  onClose: () => void;
}

export const GoogleSheetsModal: React.FC<GoogleSheetsModalProps> = ({
  isOpen,
  initialMode,
  googleUser,
  needsAuth,
  members,
  activeSession,
  records,
  groupName,
  linkedSheetId,
  linkedSheetTitle,
  onLinkSheet,
  onImportMembers,
  onAuthUpdated,
  onSignedOut,
  onClose,
}) => {
  const [mode, setMode] = useState<SheetsModalMode>(initialMode);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Spreadsheet browser state
  const [files, setFiles] = useState<DriveSpreadsheetItem[]>([]);
  const [searchFiles, setSearchFiles] = useState('');
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [newSheetName, setNewSheetName] = useState('');
  const [creatingSheet, setCreatingSheet] = useState(false);

  // Selected spreadsheet metadata
  const [metadata, setMetadata] = useState<SpreadsheetMetadata | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(false);

  // Target tab selection for Sync
  const [targetTabTitle, setTargetTabTitle] = useState('');
  const [confirmingSync, setConfirmingSync] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);

  // Import state
  const [importTabTitle, setImportTabTitle] = useState('');
  const [previewRows, setPreviewRows] = useState<string[][]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [hasHeaderRow, setHasHeaderRow] = useState(true);
  const [nameCol, setNameCol] = useState(0);
  const [roleCol, setRoleCol] = useState<number>(-1);
  const [codeCol, setCodeCol] = useState<number>(-1);

  const defaultTabForMode = useCallback(
    (m: SheetsModalMode) => {
      if (m === 'sync-roster') return 'Group Roster';
      const label = formatEventLabel(activeSession.eventType);
      return `${label} ${activeSession.date}`.slice(0, 90);
    },
    [activeSession.date, activeSession.eventType]
  );

  useEffect(() => {
    if (!isOpen) return;
    setMode(initialMode);
    setErrorMsg('');
    setSuccessMsg('');
    setConfirmingSync(false);
    setTargetTabTitle(defaultTabForMode(initialMode));
  }, [isOpen, initialMode, defaultTabForMode]);

  const onLinkSheetRef = useRef(onLinkSheet);
  onLinkSheetRef.current = onLinkSheet;
  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;
  const linkedSheetInfoRef = useRef({ linkedSheetId, linkedSheetTitle });
  linkedSheetInfoRef.current = { linkedSheetId, linkedSheetTitle };

  const handleApiError = useCallback((err: unknown) => {
    if (err instanceof GoogleTokenExpiredError) {
      clearCachedAccessToken();
      onSignedOutRef.current();
      setErrorMsg('Your Google session expired. Please sign in with Google again.');
      return;
    }
    if (err instanceof Error) {
      try {
        const parsed = JSON.parse(err.message) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed?.error) {
          setErrorMsg(
            `Firestore ${parsed.operationType ?? 'operation'} on "${parsed.path ?? 'collection'}" failed: ${parsed.error}`
          );
          return;
        }
      } catch {
        // Not a JSON Firestore error
      }
      setErrorMsg(err.message);
      return;
    }
    setErrorMsg('Unable to reach Google Sheets right now.');
  }, []);

  const loadFiles = useCallback(
    async (query = '') => {
      const token = await getAccessToken();
      if (!token) return;
      setLoadingFiles(true);
      setErrorMsg('');
      try {
        const list = await listUserSpreadsheets(token, query);
        setFiles(list);
      } catch (err) {
        handleApiError(err);
      } finally {
        setLoadingFiles(false);
      }
    },
    [handleApiError]
  );

  const loadMetadata = useCallback(
    async (sheetId: string) => {
      const token = await getAccessToken();
      if (!token || !sheetId) return;
      setLoadingMeta(true);
      setErrorMsg('');
      try {
        const meta = await getSpreadsheetMetadata(token, sheetId);
        setMetadata(meta);
        const current = linkedSheetInfoRef.current;
        if (
          meta.spreadsheetId !== current.linkedSheetId ||
          meta.title !== current.linkedSheetTitle
        ) {
          onLinkSheetRef.current(meta.spreadsheetId, meta.title);
        }
        if (meta.sheets.length > 0) {
          setImportTabTitle(meta.sheets[0].title);
        }
      } catch (err) {
        handleApiError(err);
      } finally {
        setLoadingMeta(false);
      }
    },
    [handleApiError]
  );

  useEffect(() => {
    if (!isOpen || needsAuth) return;
    loadFiles('');
    if (linkedSheetId) {
      loadMetadata(linkedSheetId);
    }
  }, [isOpen, needsAuth, linkedSheetId, loadFiles, loadMetadata]);

  useEffect(() => {
    if (!isOpen || needsAuth || mode !== 'import-roster' || !metadata || !importTabTitle) {
      return;
    }
    let active = true;
    const fetchPreview = async () => {
      const token = await getAccessToken();
      if (!token) return;
      setLoadingPreview(true);
      setErrorMsg('');
      try {
        const rows = await readSheetValues(
          token,
          metadata.spreadsheetId,
          importTabTitle,
          'A1:Z200'
        );
        if (!active) return;
        setPreviewRows(rows);
        if (rows.length > 0) {
          const header = rows[0].map((c) => c.toLowerCase().trim());
          const foundName = header.findIndex(
            (h) => h.includes('name') || h.includes('rider') || h.includes('member')
          );
          const foundRole = header.findIndex(
            (h) => h.includes('role') || h.includes('group') || h.includes('team')
          );
          const foundCode = header.findIndex(
            (h) => h.includes('id') || h.includes('code') || h.includes('pass')
          );
          setNameCol(foundName >= 0 ? foundName : 0);
          setRoleCol(foundRole);
          setCodeCol(foundCode);
        }
      } catch (err) {
        if (active) handleApiError(err);
      } finally {
        if (active) setLoadingPreview(false);
      }
    };
    fetchPreview();
    return () => {
      active = false;
    };
  }, [isOpen, needsAuth, mode, metadata, importTabTitle, handleApiError]);

  if (!isOpen) return null;

  const handleLogin = async () => {
    setIsSigningIn(true);
    setErrorMsg('');
    try {
      const res = await googleSignIn();
      onAuthUpdated(res.user, res.accessToken);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.'
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleLogout = () => {
    clearCachedAccessToken();
    setMetadata(null);
    setFiles([]);
    onSignedOut();
  };

  const handleCreateSpreadsheet = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = await getAccessToken();
    if (!token) return;
    setCreatingSheet(true);
    setErrorMsg('');
    try {
      const title =
        newSheetName.trim() || `${groupName || 'Group'} Attendance`;
      const created = await createAttendanceSpreadsheet(
        token,
        title,
        defaultTabForMode(mode)
      );
      setMetadata(created);
      onLinkSheet(created.spreadsheetId, created.title);
      setNewSheetName('');
      setSuccessMsg(`Created spreadsheet "${created.title}".`);
      loadFiles('');
    } catch (err) {
      handleApiError(err);
    } finally {
      setCreatingSheet(false);
    }
  };

  const handleConfirmSync = async () => {
    if (!metadata || !targetTabTitle.trim()) return;
    const token = await getAccessToken();
    if (!token) {
      setErrorMsg('Please sign in with Google again before syncing.');
      return;
    }

    setIsSyncing(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const rows =
        mode === 'sync-roster'
          ? buildRosterSheetRows(members, groupName)
          : buildSessionSheetRows(members, activeSession, records);

      const updatedMeta = await writeRowsToSheetTab(
        token,
        metadata.spreadsheetId,
        targetTabTitle.trim(),
        rows
      );
      setMetadata(updatedMeta);
      setConfirmingSync(false);
      setSuccessMsg(
        `Synced ${rows.length - 1} member row(s) to "${targetTabTitle.trim()}" in "${updatedMeta.title}".`
      );
    } catch (err) {
      handleApiError(err);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRunImport = async () => {
    const startIdx = hasHeaderRow ? 1 : 0;
    const dataRows = previewRows.slice(startIdx);
    const lines = dataRows
      .map((row) => {
        const name = (row[nameCol] ?? '').trim();
        if (!name) return '';
        const role = roleCol >= 0 ? (row[roleCol] ?? '').trim() : '';
        const code = codeCol >= 0 ? (row[codeCol] ?? '').trim() : '';
        return [name, role, code].join(', ');
      })
      .filter(Boolean);

    if (lines.length === 0) {
      setErrorMsg('No member names found in the selected column.');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    try {
      const added = await onImportMembers(lines.join('\n'));
      setSuccessMsg(`Imported ${added} member(s) and generated their QR passes.`);
    } catch (err) {
      handleApiError(err);
    }
  };

  const sessionRecords = records.filter((r) => r.sessionId === activeSession.id);
  const presentCount = sessionRecords.length;
  const absentCount = Math.max(0, members.length - presentCount);
  const existingTabMatch = metadata?.sheets.some(
    (s) => s.title.toLowerCase() === targetTabTitle.trim().toLowerCase()
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="google-sheets-modal-title"
        className="w-full sm:max-w-2xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 sm:hidden shrink-0" />

        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="google-sheets-modal-title"
                className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate"
              >
                Google Sheets Integration
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {googleUser?.email
                  ? `Signed in as ${googleUser.email}`
                  : 'Connect your Google account to sync attendance & rosters'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Sheets dialog"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {errorMsg && (
            <div className="rounded-xl p-3.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100 text-xs sm:text-sm flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="rounded-xl p-3.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100 text-xs sm:text-sm flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {needsAuth ? (
            <div className="py-6 text-center space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto leading-relaxed">
                {googleUser
                  ? 'Please sign in again to refresh your Google Sheets permission for this session.'
                  : 'Sign in with Google to browse your spreadsheets, import members to generate QR passes, and sync attendance logs.'}
              </p>
              <div className="flex justify-center">
                <GoogleSignInButton
                  onClick={handleLogin}
                  disabled={isSigningIn}
                  label={isSigningIn ? 'Signing in...' : 'Sign in with Google'}
                />
              </div>
            </div>
          ) : (
            <>
              {/* Account + Mode Tabs */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl self-start">
                  {(
                    [
                      { id: 'sync-session', label: 'Sync Attendance' },
                      { id: 'sync-roster', label: 'Sync Roster' },
                      { id: 'import-roster', label: 'Import Members' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setMode(tab.id);
                        setConfirmingSync(false);
                        setErrorMsg('');
                        setSuccessMsg('');
                        setTargetTabTitle(defaultTabForMode(tab.id));
                      }}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                        mode === tab.id
                          ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleLogout}
                  className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              </div>

              {/* Linked Spreadsheet Picker or Creator */}
              {!metadata ? (
                <div className="space-y-4">
                  <form
                    onSubmit={handleCreateSpreadsheet}
                    className="flex flex-col sm:flex-row gap-2.5"
                  >
                    <input
                      type="text"
                      value={newSheetName}
                      onChange={(e) => setNewSheetName(e.target.value)}
                      placeholder={`New spreadsheet title (${groupName || 'Group'} Attendance)`}
                      className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                    <button
                      type="submit"
                      disabled={creatingSheet}
                      className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{creatingSheet ? 'Creating...' : 'Create New Sheet'}</span>
                    </button>
                  </form>

                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 bg-slate-50 dark:bg-slate-950">
                      <Search className="w-4 h-4 text-slate-400 shrink-0" />
                      <input
                        type="text"
                        value={searchFiles}
                        onChange={(e) => setSearchFiles(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            loadFiles(searchFiles);
                          }
                        }}
                        placeholder="Search your Google Sheets..."
                        className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => loadFiles(searchFiles)}
                        className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        Search
                      </button>
                    </div>

                    {loadingFiles ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        Loading your spreadsheets...
                      </div>
                    ) : files.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">
                        No spreadsheets found. Create a new Google Sheet above.
                      </div>
                    ) : (
                      <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
                        {files.map((f) => (
                          <li key={f.id}>
                            <button
                              type="button"
                              onClick={() => loadMetadata(f.id)}
                              className="w-full px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center justify-between gap-3 cursor-pointer"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                  {f.name}
                                </span>
                              </div>
                              {f.modifiedTime && (
                                <span className="text-xs text-slate-400 font-mono shrink-0">
                                  {new Date(f.modifiedTime).toLocaleDateString()}
                                </span>
                              )}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              ) : (
                /* Selected Spreadsheet Workspace */
                <div className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Selected Google Sheet
                      </p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {loadingMeta ? 'Loading spreadsheet...' : metadata.title}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <a
                        href={metadata.spreadsheetUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open Sheet</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          setMetadata(null);
                          setConfirmingSync(false);
                        }}
                        className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Change</span>
                      </button>
                    </div>
                  </div>

                  {/* MODE 1 & 2: Sync Attendance or Sync Roster (with MANDATORY confirmation dialog) */}
                  {(mode === 'sync-session' || mode === 'sync-roster') && (
                    <div className="space-y-4">
                      {!confirmingSync ? (
                        <>
                          <div className="space-y-2">
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Destination Tab Name
                            </label>
                            <input
                              type="text"
                              value={targetTabTitle}
                              onChange={(e) => setTargetTabTitle(e.target.value)}
                              placeholder="Enter tab name"
                              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                            />
                            {metadata.sheets.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">
                                  Existing tabs:
                                </span>
                                {metadata.sheets.map((s) => (
                                  <button
                                    key={s.sheetId}
                                    type="button"
                                    onClick={() => setTargetTabTitle(s.title)}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    {s.title}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                            {mode === 'sync-session' ? (
                              <>
                                <p className="font-semibold text-slate-900 dark:text-white">
                                  Session to Sync: {activeSession.name}
                                </p>
                                <p className="font-mono tabular-nums">
                                  {members.length} total rows · {presentCount} Present · {absentCount} Absent
                                </p>
                              </>
                            ) : (
                              <>
                                <p className="font-semibold text-slate-900 dark:text-white">
                                  Group Roster to Sync: {groupName}
                                </p>
                                <p className="font-mono tabular-nums">
                                  {members.length} group members with Pass IDs
                                </p>
                              </>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={members.length === 0 || !targetTabTitle.trim()}
                            onClick={() => setConfirmingSync(true)}
                            className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Upload className="w-4 h-4" />
                            <span>Review &amp; Sync to Google Sheets</span>
                          </button>
                        </>
                      ) : (
                        /* Explicit User Confirmation Before Modifying Google Sheet */
                        <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                            Confirm Google Sheets Update
                          </h3>
                          <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                            {existingTabMatch
                              ? `This will clear columns A:Z and overwrite tab "${targetTabTitle.trim()}" in "${metadata.title}" with ${members.length} row(s).`
                              : `This will create a new tab "${targetTabTitle.trim()}" in "${metadata.title}" and write ${members.length} row(s).`}
                          </p>
                          <div className="flex items-center gap-2.5 pt-1">
                            <button
                              type="button"
                              onClick={() => setConfirmingSync(false)}
                              disabled={isSyncing}
                              className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-sm font-semibold cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={handleConfirmSync}
                              disabled={isSyncing}
                              className="flex-1 min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                            >
                              {isSyncing && <RefreshCw className="w-4 h-4 animate-spin" />}
                              <span>{isSyncing ? 'Syncing...' : 'Confirm & Sync'}</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* MODE 3: Import Members from Google Sheets (Read-only) */}
                  {mode === 'import-roster' && (
                    <div className="space-y-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                          Source Sheet Tab
                        </label>
                        <select
                          value={importTabTitle}
                          onChange={(e) => setImportTabTitle(e.target.value)}
                          className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-teal-600"
                        >
                          {metadata.sheets.map((s) => (
                            <option key={s.sheetId} value={s.title}>
                              {s.title}
                            </option>
                          ))}
                        </select>
                      </div>

                      {loadingPreview ? (
                        <p className="text-xs text-slate-500">Reading sheet rows...</p>
                      ) : previewRows.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          This tab has no data rows yet.
                        </p>
                      ) : (
                        <>
                          <div className="grid grid-cols-3 gap-2.5">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                                Name Column *
                              </label>
                              <select
                                value={nameCol}
                                onChange={(e) => setNameCol(Number(e.target.value))}
                                className="w-full min-h-[40px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                              >
                                {(previewRows[0] ?? []).map((cell, idx) => (
                                  <option key={idx} value={idx}>
                                    Col {idx + 1}: {cell || '(empty)'}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                                Role Column
                              </label>
                              <select
                                value={roleCol}
                                onChange={(e) => setRoleCol(Number(e.target.value))}
                                className="w-full min-h-[40px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                              >
                                <option value={-1}>None (Member)</option>
                                {(previewRows[0] ?? []).map((cell, idx) => (
                                  <option key={idx} value={idx}>
                                    Col {idx + 1}: {cell || '(empty)'}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                                Pass ID Column
                              </label>
                              <select
                                value={codeCol}
                                onChange={(e) => setCodeCol(Number(e.target.value))}
                                className="w-full min-h-[40px] px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                              >
                                <option value={-1}>Auto-generate</option>
                                {(previewRows[0] ?? []).map((cell, idx) => (
                                  <option key={idx} value={idx}>
                                    Col {idx + 1}: {cell || '(empty)'}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={hasHeaderRow}
                              onChange={(e) => setHasHeaderRow(e.target.checked)}
                              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                            />
                            <span>First row is a header row</span>
                          </label>

                          <button
                            type="button"
                            onClick={handleRunImport}
                            className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Plus className="w-4 h-4" />
                            <span>
                              Import {Math.max(0, previewRows.length - (hasHeaderRow ? 1 : 0))}{' '}
                              Members &amp; Generate QR Passes
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
