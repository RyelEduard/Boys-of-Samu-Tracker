import React, { useState } from 'react';
import {
  Bike,
  Calendar,
  CheckCircle2,
  Coffee,
  Download,
  FileSpreadsheet,
  MapPin,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserX,
} from 'lucide-react';
import { formatEventLabel } from '../store/useAttendanceStore';
import type { AttendanceRecord, Member, Session } from '../types/attendance';
import { formatLocationLabel } from '../utils/location';
import { useBackButtonHandler } from '../utils/backNavigation';
import {
  ASPIRANT_TARGET_TAMBIKES,
  getAspirantTambikeCount,
  isAspirantRole,
} from '../utils/roles';
import {
  computeSessionAttendanceSummary,
  getMemberSessionStatus,
} from '../utils/sessionStats';
import type { SheetsModalMode } from './GoogleSheetsModal';

interface LogsViewProps {
  members: Member[];
  sessions: Session[];
  activeSession: Session;
  records: AttendanceRecord[];
  onSelectSession: (sessionId: string) => void;
  onSelectEventSession: (eventType: 'long-ride' | 'tambike', date: string) => void;
  onCreateSession: (name: string, date?: string) => void;
  onExportCsv: (sessionId: string) => void;
  onMarkManualPresent: (member: Member, sessionId: string) => Promise<unknown> | void;
  onRemoveRecord: (recordId: string) => void;
  onOpenGoogleSheets: (mode: SheetsModalMode) => void;
  onOpenSessionMap: (session: Session, focusRecord?: AttendanceRecord) => void;
}

export const LogsView: React.FC<LogsViewProps> = ({
  members,
  sessions,
  activeSession,
  records,
  onSelectSession,
  onSelectEventSession,
  onCreateSession,
  onExportCsv,
  onMarkManualPresent,
  onRemoveRecord,
  onOpenGoogleSheets,
  onOpenSessionMap,
}) => {
  const [filter, setFilter] = useState<'all' | 'present' | 'absent' | 'exempt'>(
    'all'
  );
  const [search, setSearch] = useState('');
  const [showNewSession, setShowNewSession] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');

  useBackButtonHandler(showNewSession, () => setShowNewSession(false));

  const sessionRecords = records.filter((r) => r.sessionId === activeSession.id);
  const recordByMemberId = new Map<string, AttendanceRecord>();
  const scanCountByMemberId = new Map<string, number>();
  for (const r of sessionRecords) {
    if (!recordByMemberId.has(r.memberId)) {
      recordByMemberId.set(r.memberId, r);
    }
    scanCountByMemberId.set(
      r.memberId,
      (scanCountByMemberId.get(r.memberId) ?? 0) + 1
    );
  }

  const {
    presentCount,
    presentExemptCount,
    absentCount,
    exemptCount,
    countedPoolSize,
    ratePct,
  } = computeSessionAttendanceSummary(members, activeSession, records);

  const firstLocatedRecord = sessionRecords.find(
    (r) => typeof r.latitude === 'number' && typeof r.longitude === 'number'
  );
  const sessionLocationLabel =
    formatLocationLabel(activeSession) || formatLocationLabel(firstLocatedRecord);
  const hasSessionMapCoords =
    (typeof activeSession.latitude === 'number' &&
      typeof activeSession.longitude === 'number') ||
    Boolean(firstLocatedRecord);

  const circumference = 2 * Math.PI * 22;
  const dashOffset = circumference - (ratePct / 100) * circumference;

  const effectiveFilter =
    filter === 'exempt' && exemptCount === 0 ? 'all' : filter;

  const filteredMembers = members.filter((m) => {
    const status = getMemberSessionStatus(
      m,
      recordByMemberId.has(m.id),
      activeSession.eventType
    );
    if (effectiveFilter !== 'all' && status !== effectiveFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      m.name.toLowerCase().includes(q) ||
      m.role.toLowerCase().includes(q)
    );
  });

  const handleCreateSession = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSessionName.trim()) return;
    onCreateSession(newSessionName, activeSession.date);
    setNewSessionName('');
    setShowNewSession(false);
  };

  const handleDateChange = (nextDate: string) => {
    if (!nextDate) return;
    const targetType =
      activeSession.eventType === 'long-ride' ? 'long-ride' : 'tambike';
    onSelectEventSession(targetType, nextDate);
  };

  return (
    <div className="space-y-5">
      {/* Event Type, Date & Export Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2 flex-1 min-w-0">
            <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">
              Event Type &amp; Date
            </span>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onSelectEventSession('long-ride', activeSession.date)}
                className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeSession.eventType === 'long-ride'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Bike className="w-4 h-4 shrink-0" />
                <span>Long Ride</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectEventSession('tambike', activeSession.date)}
                className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeSession.eventType === 'tambike'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Coffee className="w-4 h-4 shrink-0" />
                <span>Tambike</span>
              </button>

              <div className="relative inline-flex items-center">
                <Calendar className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3 pointer-events-none" />
                <input
                  type="date"
                  aria-label="Attendance log date"
                  value={activeSession.date}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className="min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono font-medium focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {(() => {
              const isSavedSession = sessions.some((s) => s.id === activeSession.id);
              const dropdownSessions = isSavedSession
                ? sessions
                : [activeSession, ...sessions];
              return (
                <select
                  aria-label="Select saved attendance session"
                  value={activeSession.id}
                  onChange={(e) => onSelectSession(e.target.value)}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-semibold max-w-[240px] focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {dropdownSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {!isSavedSession && s.id === activeSession.id
                        ? ' (Not saved yet)'
                        : ''}
                    </option>
                  ))}
                </select>
              );
            })()}

            <button
              type="button"
              onClick={() => setShowNewSession((v) => !v)}
              aria-label="Create custom session"
              className="min-h-[44px] min-w-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold inline-flex items-center justify-center cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => onOpenGoogleSheets('sync-session')}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>Sync to Sheets</span>
            </button>

            <button
              type="button"
              onClick={() => onExportCsv(activeSession.id)}
              disabled={members.length === 0}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <p>
            Showing <span className="font-semibold text-slate-700 dark:text-slate-200">{activeSession.name}</span> · {formatEventLabel(activeSession.eventType)} ·{' '}
            {activeSession.eventType === 'tambike' && exemptCount > 0
              ? 'Unscanned exempt members are marked Exempt and excluded from Show Rate % unless checked in.'
              : 'Every roster member not scanned is automatically marked Absent below.'}
          </p>
          {sessionLocationLabel && (
            hasSessionMapCoords ? (
              <button
                type="button"
                onClick={() => onOpenSessionMap(activeSession)}
                className="min-h-[36px] px-3 rounded-lg bg-teal-50 dark:bg-teal-950/50 hover:bg-teal-100 dark:hover:bg-teal-950 text-teal-800 dark:text-teal-300 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-[220px]">{sessionLocationLabel}</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 shrink-0">
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span>{sessionLocationLabel}</span>
              </span>
            )
          )}
        </div>
      </div>

      {showNewSession && (
        <form
          onSubmit={handleCreateSession}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row gap-3"
        >
          <input
            type="text"
            value={newSessionName}
            onChange={(e) => setNewSessionName(e.target.value)}
            placeholder="Custom ride / session name (e.g. Marilaque Breakfast Ride)"
            autoFocus
            className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowNewSession(false)}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold cursor-pointer"
            >
              Create
            </button>
          </div>
        </form>
      )}

      {/* Summary Metrics */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Present</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
            {presentCount}
          </p>
          {presentExemptCount > 0 && (
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              incl. {presentExemptCount} exempt
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Absent</p>
          <p className="mt-1 text-2xl font-bold text-rose-700 dark:text-rose-400 font-mono tabular-nums">
            {absentCount}
          </p>
          {exemptCount > 0 && (
            <p className="mt-0.5 text-[11px] text-teal-700 dark:text-teal-400 font-mono tabular-nums">
              {exemptCount} exempt
            </p>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Rate</p>
            <p className="mt-1 text-2xl font-bold text-teal-700 dark:text-teal-400 font-mono tabular-nums">
              {ratePct}%
            </p>
            {exemptCount > 0 && (
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {presentCount}/{countedPoolSize} expected
              </p>
            )}
          </div>
          <svg className="w-12 h-12 -rotate-90 hidden sm:block shrink-0" viewBox="0 0 56 56">
            <circle
              cx="28"
              cy="28"
              r="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="5"
              className="text-slate-100 dark:text-slate-800"
            />
            <circle
              cx="28"
              cy="28"
              r="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="5"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              className="text-teal-600 dark:text-teal-400 transition-all duration-300"
            />
          </svg>
        </div>
      </div>

      {/* Filter & Attendance List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Interactive Segmented Filter */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl self-start">
            {(
              [
                { id: 'all', label: `All (${members.length})` },
                { id: 'present', label: `Present (${presentCount})` },
                { id: 'absent', label: `Absent (${absentCount})` },
                ...(exemptCount > 0
                  ? [{ id: 'exempt' as const, label: `Exempt (${exemptCount})` }]
                  : []),
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  effectiveFilter === tab.id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter roster..."
              className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        </div>

        {members.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Add members to your group roster to generate QR passes and track attendance logs.
          </div>
        ) : filteredMembers.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No members match the selected filter.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredMembers.map((member) => {
              const rec = recordByMemberId.get(member.id);
              const memberStatus = getMemberSessionStatus(
                member,
                Boolean(rec),
                activeSession.eventType
              );
              const recLocation = rec ? formatLocationLabel(rec) : '';
              const hasRecCoords = Boolean(
                rec &&
                  typeof rec.latitude === 'number' &&
                  typeof rec.longitude === 'number'
              );
              return (
                <li
                  key={member.id}
                  className="px-4 py-3 min-h-[64px] flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {member.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {member.role}
                      {activeSession.eventType === 'tambike' &&
                        member.tambikeExempt &&
                        rec && (
                          <span className="text-teal-700 dark:text-teal-400">
                            {' '}
                            · Exempt (counted)
                          </span>
                        )}
                      {isAspirantRole(member.role) && (
                        <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          {' '}
                          ·{' '}
                          {Math.min(
                            getAspirantTambikeCount(member.id, sessions, records),
                            ASPIRANT_TARGET_TAMBIKES
                          )}
                          /{ASPIRANT_TARGET_TAMBIKES} Tambikes
                        </span>
                      )}
                    </p>
                    {recLocation && (
                      hasRecCoords && rec ? (
                        <button
                          type="button"
                          onClick={() => onOpenSessionMap(activeSession, rec)}
                          className="mt-0.5 text-[11px] text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 max-w-full cursor-pointer"
                        >
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span className="truncate">{recLocation}</span>
                        </button>
                      ) : (
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 truncate max-w-full">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span className="truncate">{recLocation}</span>
                        </p>
                      )
                    )}
                  </div>

                  {rec ? (
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>
                            {rec.pendingOffline ? 'Queued Offline' : 'Present'}
                            {(scanCountByMemberId.get(member.id) ?? 1) > 1
                              ? ` (${scanCountByMemberId.get(member.id)} scans)`
                              : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {new Date(rec.checkedInAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          ·{' '}
                          {rec.method === 'qr-camera'
                            ? 'QR Scan'
                            : rec.method === 'qr-image'
                              ? 'QR Image'
                              : 'Manual'}
                          {rec.pendingOffline
                            ? ' · Pending sync'
                            : rec.loggedByEmail
                              ? ` · ${rec.loggedByEmail}`
                              : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveRecord(rec.id)}
                        aria-label={`Undo check-in for ${member.name}`}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ) : memberStatus === 'exempt' ? (
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right max-w-[140px] sm:max-w-[200px]">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-400">
                          <ShieldCheck className="w-4 h-4 shrink-0" />
                          <span>Exempt</span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {member.tambikeExemptReason || 'Excluded from rate'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onMarkManualPresent(member, activeSession.id)}
                        className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Mark Present
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right">
                        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-400">
                          <UserX className="w-4 h-4 shrink-0" />
                          <span>Absent</span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Not scanned
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onMarkManualPresent(member, activeSession.id)}
                        className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap cursor-pointer"
                      >
                        Mark Present
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};
