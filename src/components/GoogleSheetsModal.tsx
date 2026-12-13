import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Link2,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Unlink,
  Upload,
  X,
} from 'lucide-react';
import { formatEventLabel } from '../store/useAttendanceStore';
import type { AttendanceRecord, Member, Session } from '../types/attendance';
import {
  clearCachedAccessToken,
  getAccessToken,
  googleSignIn,
} from '../utils/googleAuth';
import {
  APPS_SCRIPT_TEMPLATE,
  buildMonthlyTambikeSheetRows,
  buildRosterSheetRows,
  buildSessionSheetRows,
  createAttendanceSpreadsheet,
  extractGoogleSheetId,
  fetchAppsScriptInfo,
  getSpreadsheetMetadata,
  GoogleTokenExpiredError,
  isValidAppsScriptUrl,
  listUserSpreadsheets,
  readPublicSheetCsv,
  readSheetValues,
  readSheetViaAppsScript,
  writeRowsToSheetTab,
  writeRowsViaAppsScript,
  type DriveSpreadsheetItem,
  type SpreadsheetMetadata,
} from '../utils/googleSheets';
import { computeSessionAttendanceSummary } from '../utils/sessionStats';
import { GoogleSignInButton } from './GoogleSignInButton';
import type { MemberTambikeSummary } from './TambikeTrackerView';

export type SheetsModalMode =
  | 'sync-session'
  | 'sync-roster'
  | 'sync-tambike-monthly'
  | 'import-roster';
type ConnectionMethod = 'direct' | 'oauth';

interface DirectSheetLinkPayload {
  linkedSheetId: string;
  linkedSheetTitle: string;
  linkedSheetUrl: string;
  appsScriptUrl: string;
}

interface GoogleSheetsModalProps {
  isOpen: boolean;
  initialMode: SheetsModalMode;
  googleUser: User | null;
  needsAuth: boolean;
  members: Member[];
  activeSession: Session;
  records: AttendanceRecord[];
  tambikeSummaries?: MemberTambikeSummary[];
  tambikeMonthLabel?: string;
  groupName: string;
  linkedSheetId?: string;
  linkedSheetTitle?: string;
  linkedSheetUrl?: string;
  appsScriptUrl?: string;
  onLinkSheet: (sheetId: string, sheetTitle: string) => void;
  onSaveDirectLink: (link: DirectSheetLinkPayload) => void;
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
  tambikeSummaries = [],
  tambikeMonthLabel = '',
  groupName,
  linkedSheetId,
  linkedSheetTitle,
  linkedSheetUrl,
  appsScriptUrl,
  onLinkSheet,
  onSaveDirectLink,
  onImportMembers,
  onAuthUpdated,
  onSignedOut,
  onClose,
}) => {
  const [mode, setMode] = useState<SheetsModalMode>(initialMode);
  const [connectionMethod, setConnectionMethod] =
    useState<ConnectionMethod>('direct');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Direct Sheet Link form state
  const [sheetUrlInput, setSheetUrlInput] = useState('');
  const [scriptUrlInput, setScriptUrlInput] = useState('');
  const [editingDirectLink, setEditingDirectLink] = useState(false);
  const [connectingDirect, setConnectingDirect] = useState(false);
  const [showScriptGuide, setShowScriptGuide] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);

  // OAuth Spreadsheet browser state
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

  const hasSavedDirectLink = Boolean(
    appsScriptUrl?.trim() || linkedSheetUrl?.trim() || linkedSheetId?.trim()
  );

  const defaultTabForMode = useCallback(
    (m: SheetsModalMode) => {
      if (m === 'sync-roster') return 'Group Roster';
      if (m === 'sync-tambike-monthly') {
        return `Tambike · ${tambikeMonthLabel || 'Monthly'}`.slice(0, 90);
      }
      const label = formatEventLabel(activeSession.eventType);
      return `${label} ${activeSession.date}`.slice(0, 90);
    },
    [activeSession.date, activeSession.eventType, tambikeMonthLabel]
  );

  const onLinkSheetRef = useRef(onLinkSheet);
  onLinkSheetRef.current = onLinkSheet;
  const onSaveDirectLinkRef = useRef(onSaveDirectLink);
  onSaveDirectLinkRef.current = onSaveDirectLink;
  const onSignedOutRef = useRef(onSignedOut);
  onSignedOutRef.current = onSignedOut;
  const linkedSheetInfoRef = useRef({
    linkedSheetId,
    linkedSheetTitle,
    linkedSheetUrl,
    appsScriptUrl,
  });
  linkedSheetInfoRef.current = {
    linkedSheetId,
    linkedSheetTitle,
    linkedSheetUrl,
    appsScriptUrl,
  };

  useEffect(() => {
    if (!isOpen) return;
    setMode(initialMode);
    setErrorMsg('');
    setSuccessMsg('');
    setConfirmingSync(false);
    setTargetTabTitle(defaultTabForMode(initialMode));
    setSheetUrlInput(
      linkedSheetUrl ||
        (linkedSheetId
          ? `https://docs.google.com/spreadsheets/d/${linkedSheetId}/edit`
          : '')
    );
    setScriptUrlInput(appsScriptUrl || '');

    if (appsScriptUrl || linkedSheetUrl) {
      setConnectionMethod('direct');
      setEditingDirectLink(false);
    } else if (!needsAuth) {
      setConnectionMethod('oauth');
    } else {
      setConnectionMethod('direct');
      setEditingDirectLink(!linkedSheetId);
    }
  }, [
    isOpen,
    initialMode,
    defaultTabForMode,
    appsScriptUrl,
    linkedSheetUrl,
    linkedSheetId,
    needsAuth,
  ]);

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

  const loadOAuthMetadata = useCallback(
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

  const loadDirectMetadata = useCallback(async () => {
    const cleanScript = appsScriptUrl?.trim() || '';
    const cleanSheetId = linkedSheetId?.trim() || '';
    const cleanSheetUrl = linkedSheetUrl?.trim() || '';

    if (cleanScript) {
      setLoadingMeta(true);
      setErrorMsg('');
      try {
        const meta = await fetchAppsScriptInfo(
          cleanScript,
          cleanSheetId || undefined
        );
        setMetadata(meta);
        if (meta.sheets.length > 0) {
          setImportTabTitle((prev) => prev || meta.sheets[0].title);
        }
        const current = linkedSheetInfoRef.current;
        if (
          meta.spreadsheetId !== current.linkedSheetId ||
          meta.title !== current.linkedSheetTitle
        ) {
          onSaveDirectLinkRef.current({
            linkedSheetId: meta.spreadsheetId,
            linkedSheetTitle: meta.title,
            linkedSheetUrl: cleanSheetUrl || meta.spreadsheetUrl,
            appsScriptUrl: cleanScript,
          });
        }
      } catch (err) {
        handleApiError(err);
      } finally {
        setLoadingMeta(false);
      }
      return;
    }

    if (cleanSheetId) {
      setMetadata({
        spreadsheetId: cleanSheetId,
        title: linkedSheetTitle || 'Linked Google Sheet',
        spreadsheetUrl:
          cleanSheetUrl ||
          `https://docs.google.com/spreadsheets/d/${cleanSheetId}/edit`,
        sheets: [],
      });
    } else {
      setMetadata(null);
    }
  }, [
    appsScriptUrl,
    linkedSheetId,
    linkedSheetTitle,
    linkedSheetUrl,
    handleApiError,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    if (connectionMethod === 'direct') {
      if (!editingDirectLink && hasSavedDirectLink) {
        loadDirectMetadata();
      }
      return;
    }

    if (needsAuth) return;
    loadFiles('');
    if (linkedSheetId) {
      loadOAuthMetadata(linkedSheetId);
    }
  }, [
    isOpen,
    connectionMethod,
    editingDirectLink,
    hasSavedDirectLink,
    needsAuth,
    linkedSheetId,
    loadDirectMetadata,
    loadFiles,
    loadOAuthMetadata,
  ]);

  const applyDetectedColumns = (rows: string[][]) => {
    if (rows.length === 0) return;
    const header = rows[0].map((c) => c.toLowerCase().trim());
    const foundName = header.findIndex(
      (h) => h.includes('name') || h.includes('rider') || h.includes('member')
    );
    const foundRole = header.findIndex(
      (h) => h.includes('role') || h.includes('group') || h.includes('team')
    );
    setNameCol(foundName >= 0 ? foundName : 0);
    setRoleCol(foundRole);
  };

  const fetchDirectImportPreview = useCallback(async () => {
    const cleanScript = appsScriptUrl?.trim() || '';
    const targetId = metadata?.spreadsheetId || linkedSheetId || '';
    if (!cleanScript && !targetId) return;

    setLoadingPreview(true);
    setErrorMsg('');
    try {
      const rows = cleanScript
        ? await readSheetViaAppsScript(
            cleanScript,
            importTabTitle.trim(),
            targetId || undefined
          )
        : await readPublicSheetCsv(targetId, importTabTitle.trim() || undefined);
      setPreviewRows(rows);
      applyDetectedColumns(rows);
    } catch (err) {
      handleApiError(err);
    } finally {
      setLoadingPreview(false);
    }
  }, [appsScriptUrl, importTabTitle, linkedSheetId, metadata?.spreadsheetId, handleApiError]);

  useEffect(() => {
    if (!isOpen || mode !== 'import-roster' || !metadata) return;

    if (connectionMethod === 'direct') {
      if (editingDirectLink) return;
      fetchDirectImportPreview();
      return;
    }

    if (needsAuth || !importTabTitle) return;

    let active = true;
    const fetchOAuthPreview = async () => {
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
        applyDetectedColumns(rows);
      } catch (err) {
        if (active) handleApiError(err);
      } finally {
        if (active) setLoadingPreview(false);
      }
    };
    fetchOAuthPreview();
    return () => {
      active = false;
    };
  }, [
    isOpen,
    mode,
    metadata,
    connectionMethod,
    editingDirectLink,
    needsAuth,
    importTabTitle,
    fetchDirectImportPreview,
    handleApiError,
  ]);

  if (!isOpen) return null;

  const handleCopyScript = async () => {
    try {
      await navigator.clipboard.writeText(APPS_SCRIPT_TEMPLATE);
      setCopiedScript(true);
      setTimeout(() => setCopiedScript(false), 2500);
    } catch {
      setErrorMsg('Copy failed — please select and copy the script manually.');
    }
  };

  const handleSaveDirectSheetLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const rawSheet = sheetUrlInput.trim();
    const rawScript = scriptUrlInput.trim();
    const parsedId = rawSheet ? extractGoogleSheetId(rawSheet) : null;

    if (rawSheet && !parsedId) {
      setErrorMsg(
        'Invalid Google Sheet link. Paste the full URL from your browser (e.g. https://docs.google.com/spreadsheets/d/.../edit).'
      );
      return;
    }

    if (rawScript && !isValidAppsScriptUrl(rawScript)) {
      setErrorMsg(
        'Invalid Apps Script URL. It should start with https://script.google.com/macros/s/... and end with /exec.'
      );
      return;
    }

    if (!parsedId && !rawScript) {
      setErrorMsg(
        'Paste your Google Sheet link, your Apps Script Web App URL, or both.'
      );
      return;
    }

    setConnectingDirect(true);
    try {
      if (rawScript) {
        const meta = await fetchAppsScriptInfo(rawScript, parsedId || undefined);
        const normalizedUrl =
          rawSheet ||
          meta.spreadsheetUrl ||
          `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`;
        setMetadata(meta);
        if (meta.sheets.length > 0) {
          setImportTabTitle(meta.sheets[0].title);
        }
        onSaveDirectLink({
          linkedSheetId: meta.spreadsheetId,
          linkedSheetTitle: meta.title,
          linkedSheetUrl: normalizedUrl,
          appsScriptUrl: rawScript,
        });
        setEditingDirectLink(false);
        setSuccessMsg(
          `Linked "${meta.title}" directly. All admins can now sync attendance without Google Sign-In.`
        );
      } else if (parsedId) {
        const normalizedUrl = rawSheet.startsWith('http')
          ? rawSheet
          : `https://docs.google.com/spreadsheets/d/${parsedId}/edit`;
        const meta: SpreadsheetMetadata = {
          spreadsheetId: parsedId,
          title: linkedSheetTitle || 'Linked Google Sheet',
          spreadsheetUrl: normalizedUrl,
          sheets: [],
        };
        setMetadata(meta);
        onSaveDirectLink({
          linkedSheetId: parsedId,
          linkedSheetTitle: meta.title,
          linkedSheetUrl: normalizedUrl,
          appsScriptUrl: '',
        });
        setEditingDirectLink(false);
        setSuccessMsg(
          mode === 'import-roster'
            ? 'Google Sheet link saved. Loading member rows...'
            : 'Google Sheet link saved for importing. Add an Apps Script Web App URL to enable syncing attendance.'
        );
      }
    } catch (err) {
      handleApiError(err);
    } finally {
      setConnectingDirect(false);
    }
  };

  const handleUnlinkDirect = () => {
    setMetadata(null);
    setPreviewRows([]);
    setSheetUrlInput('');
    setScriptUrlInput('');
    setEditingDirectLink(true);
    setConfirmingSync(false);
    setSuccessMsg('');
    onSaveDirectLink({
      linkedSheetId: '',
      linkedSheetTitle: '',
      linkedSheetUrl: '',
      appsScriptUrl: '',
    });
  };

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
    if (!targetTabTitle.trim()) return;

    const rows =
      mode === 'sync-roster'
        ? buildRosterSheetRows(members, groupName)
        : mode === 'sync-tambike-monthly'
          ? buildMonthlyTambikeSheetRows(
              tambikeSummaries,
              tambikeMonthLabel || 'Monthly'
            )
          : buildSessionSheetRows(members, activeSession, records);

    if (connectionMethod === 'direct') {
      const cleanScript = appsScriptUrl?.trim() || '';
      if (!cleanScript) {
        setErrorMsg(
          'Add your Apps Script Web App URL first to sync attendance directly to this Google Sheet.'
        );
        return;
      }

      setIsSyncing(true);
      setErrorMsg('');
      setSuccessMsg('');
      try {
        const updatedMeta = await writeRowsViaAppsScript(
          cleanScript,
          targetTabTitle.trim(),
          rows,
          metadata?.spreadsheetId || linkedSheetId || undefined
        );
        setMetadata(updatedMeta);
        onSaveDirectLink({
          linkedSheetId: updatedMeta.spreadsheetId,
          linkedSheetTitle: updatedMeta.title,
          linkedSheetUrl: linkedSheetUrl || updatedMeta.spreadsheetUrl,
          appsScriptUrl: cleanScript,
        });
        setConfirmingSync(false);
        setSuccessMsg(
          `Synced ${rows.length - 1} member row(s) to "${targetTabTitle.trim()}" in "${updatedMeta.title}".`
        );
      } catch (err) {
        handleApiError(err);
      } finally {
        setIsSyncing(false);
      }
      return;
    }

    if (!metadata) return;
    const token = await getAccessToken();
    if (!token) {
      setErrorMsg('Please sign in with Google again before syncing.');
      return;
    }

    setIsSyncing(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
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
        return role ? `${name}, ${role}` : name;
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

  const { presentCount, absentCount, exemptCount } =
    computeSessionAttendanceSummary(members, activeSession, records);
  const tambikeFlaggedCount = tambikeSummaries.filter((s) => s.isFlagged).length;
  const tambikeExemptCount = tambikeSummaries.filter((s) => s.isExempt).length;
  const targetRowCount =
    mode === 'sync-tambike-monthly' ? tambikeSummaries.length : members.length;
  const existingTabMatch = metadata?.sheets.some(
    (s) => s.title.toLowerCase() === targetTabTitle.trim().toLowerCase()
  );

  const canSyncDirect = Boolean(appsScriptUrl?.trim());
  const parsedPreviewId = extractGoogleSheetId(sheetUrlInput);

  const renderWorkspace = () => {
    if (!metadata) return null;

    return (
      <div className="space-y-4">
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {connectionMethod === 'direct'
                ? 'Directly Linked Google Sheet'
                : 'Selected Google Sheet'}
            </p>
            <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {loadingMeta ? 'Loading spreadsheet...' : metadata.title}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                setConfirmingSync(false);
                if (connectionMethod === 'direct') {
                  setEditingDirectLink(true);
                } else {
                  setMetadata(null);
                }
              }}
              className="min-h-[36px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Change</span>
            </button>
            {connectionMethod === 'direct' && (
              <button
                type="button"
                onClick={handleUnlinkDirect}
                className="min-h-[36px] px-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-xs font-semibold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>Unlink</span>
              </button>
            )}
          </div>
        </div>

        {(mode === 'sync-session' ||
          mode === 'sync-roster' ||
          mode === 'sync-tambike-monthly') && (
          <div className="space-y-4">
            {connectionMethod === 'direct' && !canSyncDirect ? (
              <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3">
                <p className="text-xs font-semibold text-amber-900 dark:text-amber-100">
                  Apps Script Web App URL needed for syncing
                </p>
                <p className="text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                  You linked this sheet URL for reading/importing, but writing attendance to Google Sheets without Google Sign-In requires pasting the sheet&apos;s Apps Script Web App URL.
                </p>
                <button
                  type="button"
                  onClick={() => setEditingDirectLink(true)}
                  className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Link2 className="w-4 h-4" />
                  <span>Add Apps Script Web App URL</span>
                </button>
              </div>
            ) : !confirmingSync ? (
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
                        {exemptCount > 0 ? ` · ${exemptCount} Exempt` : ''}
                      </p>
                    </>
                  ) : mode === 'sync-tambike-monthly' ? (
                    <>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        Monthly Tambike Summary: {tambikeMonthLabel || 'Current Month'}
                      </p>
                      <p className="font-mono tabular-nums">
                        {tambikeSummaries.length} members · {tambikeFlaggedCount} missed 2+ · {tambikeExemptCount} bypassed
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-semibold text-slate-900 dark:text-white">
                        Group Roster to Sync: {groupName}
                      </p>
                      <p className="font-mono tabular-nums">
                        {members.length} group members
                      </p>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  disabled={targetRowCount === 0 || !targetTabTitle.trim()}
                  onClick={() => setConfirmingSync(true)}
                  className="w-full min-h-[48px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>Review &amp; Sync to Google Sheets</span>
                </button>
              </>
            ) : (
              <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Confirm Google Sheets Update
                </h3>
                <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {existingTabMatch
                    ? `This will clear columns A:Z and overwrite tab "${targetTabTitle.trim()}" in "${metadata.title}" with ${targetRowCount} row(s).`
                    : `This will create or update tab "${targetTabTitle.trim()}" in "${metadata.title}" and write ${targetRowCount} row(s).`}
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

        {mode === 'import-roster' && (
          <div className="space-y-4">
            {metadata.sheets.length > 0 ? (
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
            ) : (
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={importTabTitle}
                  onChange={(e) => setImportTabTitle(e.target.value)}
                  placeholder="Tab name (leave blank for first tab)"
                  className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <button
                  type="button"
                  onClick={fetchDirectImportPreview}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  Load Tab
                </button>
              </div>
            )}

            {loadingPreview ? (
              <p className="text-xs text-slate-500">Reading sheet rows...</p>
            ) : previewRows.length === 0 ? (
              <p className="text-xs text-slate-500">
                No rows loaded yet. Check that the tab has data (and is shared as &quot;Anyone with the link can view&quot; if not using Apps Script).
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2.5">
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
                      <option value={-1}>None (Official Member)</option>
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
    );
  };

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
                Google Sheets Sync
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {connectionMethod === 'direct'
                  ? hasSavedDirectLink
                    ? `Direct link active${linkedSheetTitle ? ` · ${linkedSheetTitle}` : ''}`
                    : 'Link any Google Sheet directly without Google Sign-In'
                  : googleUser?.email && !needsAuth
                    ? `Google Sign-In: ${googleUser.email}`
                    : 'Optional: sign in with Google to browse Drive'}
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
          {/* Connection Method Switcher */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl self-start">
              <button
                type="button"
                onClick={() => {
                  setConnectionMethod('direct');
                  setErrorMsg('');
                  setSuccessMsg('');
                  setConfirmingSync(false);
                }}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                  connectionMethod === 'direct'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Direct Sheet Link</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setConnectionMethod('oauth');
                  setErrorMsg('');
                  setSuccessMsg('');
                  setConfirmingSync(false);
                }}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  connectionMethod === 'oauth'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Google Sign-In
              </button>
            </div>

            {connectionMethod === 'oauth' && !needsAuth && (
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Disconnect Google</span>
              </button>
            )}
          </div>

          {/* Action Mode Tabs */}
          {(connectionMethod === 'direct' || !needsAuth) && (
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl self-start w-fit max-w-full">
              {(
                [
                  { id: 'sync-session', label: 'Sync Attendance' },
                  { id: 'sync-tambike-monthly', label: 'Tambike Summary' },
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
          )}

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

          {connectionMethod === 'direct' ? (
            editingDirectLink || !metadata ? (
              <form onSubmit={handleSaveDirectSheetLink} className="space-y-4">
                <div className="rounded-xl p-3.5 bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 text-xs text-teal-950 dark:text-teal-100 leading-relaxed">
                  Works with <strong>any email address</strong> and inside the Android app—no Google Sign-In pop-ups required. Once saved, the linked sheet is shared across all logged-in admins.
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Google Sheet URL {scriptUrlInput.trim() ? '(optional)' : ''}
                  </label>
                  <input
                    type="url"
                    value={sheetUrlInput}
                    onChange={(e) => setSheetUrlInput(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  {parsedPreviewId && (
                    <p className="mt-1 text-[11px] font-mono text-emerald-700 dark:text-emerald-400">
                      Detected Sheet ID: {parsedPreviewId}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Apps Script Web App URL{' '}
                    <span className="font-normal text-slate-500">
                      (required for syncing attendance/roster)
                    </span>
                  </label>
                  <input
                    type="url"
                    value={scriptUrlInput}
                    onChange={(e) => setScriptUrlInput(e.target.value)}
                    placeholder="https://script.google.com/macros/s/.../exec"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                {/* 1-Minute Setup Guide */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowScriptGuide((v) => !v)}
                    className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-950 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    <span>How to get the Apps Script Web App URL (1-minute setup)</span>
                    {showScriptGuide ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>

                  {showScriptGuide && (
                    <div className="p-4 space-y-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                      <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                        <li>
                          Open your Google Sheet and click{' '}
                          <strong className="text-slate-900 dark:text-white">
                            Extensions → Apps Script
                          </strong>
                          .
                        </li>
                        <li>
                          Replace any starter code with the script below and save.
                        </li>
                        <li>
                          Click{' '}
                          <strong className="text-slate-900 dark:text-white">
                            Deploy → New deployment → Web app
                          </strong>
                          , set <strong className="text-slate-900 dark:text-white">Execute as: Me</strong> and{' '}
                          <strong className="text-slate-900 dark:text-white">
                            Who has access: Anyone
                          </strong>
                          , then copy the <code className="font-mono">/exec</code> URL and paste it above.
                        </li>
                      </ol>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] font-semibold text-slate-500">
                          Google Apps Script Code
                        </span>
                        <button
                          type="button"
                          onClick={handleCopyScript}
                          className="min-h-[34px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedScript ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Copied Script</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy Script</span>
                            </>
                          )}
                        </button>
                      </div>

                      <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-44 leading-relaxed">
                        {APPS_SCRIPT_TEMPLATE}
                      </pre>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2.5">
                  {metadata && (
                    <button
                      type="button"
                      onClick={() => setEditingDirectLink(false)}
                      className="min-h-[46px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={connectingDirect}
                    className="flex-1 min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {connectingDirect ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Link2 className="w-4 h-4" />
                    )}
                    <span>
                      {connectingDirect ? 'Connecting...' : 'Save & Link Google Sheet'}
                    </span>
                  </button>
                </div>
              </form>
            ) : (
              renderWorkspace()
            )
          ) : needsAuth ? (
            <div className="py-6 text-center space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto leading-relaxed">
                {googleUser
                  ? 'Sign in with Google to browse your Google Drive spreadsheets, or switch to "Direct Sheet Link" above to link a sheet without signing in.'
                  : 'Sign in with Google to browse your spreadsheets.'}
              </p>
              <div className="flex justify-center">
                <GoogleSignInButton
                  onClick={handleLogin}
                  disabled={isSigningIn}
                  label={isSigningIn ? 'Signing in...' : 'Sign in with Google'}
                />
              </div>
            </div>
          ) : !metadata ? (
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
                          onClick={() => loadOAuthMetadata(f.id)}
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
            renderWorkspace()
          )}
        </div>
      </div>
    </div>
  );
};
