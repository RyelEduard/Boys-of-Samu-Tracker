import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bike,
  Calendar,
  CheckCircle2,
  Clock,
  Coffee,
  MapPin,
  QrCode,
  X,
} from 'lucide-react';
import { formatEventLabel } from '../store/useAttendanceStore';
import type { AttendanceRecord, Member, Session } from '../types/attendance';
import { formatLocationLabel } from '../utils/location';
import {
  ASPIRANT_TARGET_TAMBIKES,
  getAspirantTambikeCount,
  isAspirantRole,
} from '../utils/roles';
import { getCountedTambikeSessions } from './TambikeTrackerView';

interface MemberHistoryModalProps {
  member: Member | null;
  sessions: Session[];
  records: AttendanceRecord[];
  onClose: () => void;
  onOpenQrPass: (member: Member) => void;
  onOpenSessionMap: (session: Session, focusRecord?: AttendanceRecord) => void;
  onSetTambikeExempt?: (
    memberId: string,
    exempt: boolean,
    reason?: string
  ) => Promise<void> | void;
}

function formatDateReadable(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export const MemberHistoryModal: React.FC<MemberHistoryModalProps> = ({
  member,
  sessions,
  records,
  onClose,
  onOpenQrPass,
  onOpenSessionMap,
  onSetTambikeExempt,
}) => {
  const [reasonDraft, setReasonDraft] = useState('');
  const [savingExempt, setSavingExempt] = useState(false);

  useEffect(() => {
    setReasonDraft(member?.tambikeExemptReason ?? '');
  }, [member?.id, member?.tambikeExemptReason]);
  const historyData = useMemo(() => {
    if (!member) return null;

    const sessionById = new Map(sessions.map((s) => [s.id, s]));
    const memberRecords = records.filter((r) => r.memberId === member.id);

    const attendedSessionIds = new Set(memberRecords.map((r) => r.sessionId));
    const isTambikeExempt = Boolean(member.tambikeExempt);
    const exemptedTambikeCount = isTambikeExempt
      ? sessions.filter(
          (s) => s.eventType === 'tambike' && !attendedSessionIds.has(s.id)
        ).length
      : 0;
    const totalSessionsCount = Math.max(
      0,
      sessions.length - exemptedTambikeCount
    );
    const attendedSessionsCount = sessions.filter((s) =>
      attendedSessionIds.has(s.id)
    ).length;
    const attendanceRate =
      totalSessionsCount > 0
        ? Math.round((attendedSessionsCount / totalSessionsCount) * 100)
        : 0;

    let tambikeCount = 0;
    let longRideCount = 0;
    for (const s of sessions) {
      if (!attendedSessionIds.has(s.id)) continue;
      if (s.eventType === 'tambike') tambikeCount++;
      else if (s.eventType === 'long-ride') longRideCount++;
    }

    // Current consecutive Tambike miss streak
    const countedTambikes = getCountedTambikeSessions(sessions, records);
    let missedTambikeStreak = 0;
    for (let i = countedTambikes.length - 1; i >= 0; i--) {
      const sess = countedTambikes[i];
      const attended = records.some(
        (r) => r.sessionId === sess.id && r.memberId === member.id
      );
      if (attended) break;
      missedTambikeStreak++;
    }

    const timeline = [...memberRecords]
      .sort((a, b) => b.checkedInAt.localeCompare(a.checkedInAt))
      .map((rec) => ({
        record: rec,
        session: sessionById.get(rec.sessionId),
      }));

    const aspirantCount = isAspirantRole(member.role)
      ? getAspirantTambikeCount(member.id, sessions, records)
      : null;

    return {
      totalAttended: attendedSessionsCount,
      totalSessionsCount,
      exemptedTambikeCount,
      attendanceRate,
      tambikeCount,
      longRideCount,
      missedTambikeStreak,
      aspirantCount,
      timeline,
    };
  }, [member, records, sessions]);

  if (!member || !historyData) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="member-history-title"
        className="w-full sm:max-w-lg max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 sm:hidden" />

        <div className="px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="member-history-title"
              className="text-lg font-bold text-slate-900 dark:text-white truncate"
            >
              {member.name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {member.role} · Attendance History
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenQrPass(member);
              }}
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>QR Pass</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close member history"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Summary Stats */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Attendance Rate
              </p>
              <p className="mt-1 text-xl font-bold text-teal-700 dark:text-teal-400 font-mono tabular-nums">
                {historyData.attendanceRate}%
              </p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
                {historyData.totalAttended}/{historyData.totalSessionsCount} events
                {historyData.exemptedTambikeCount > 0
                  ? ` · ${historyData.exemptedTambikeCount} exempt`
                  : ''}
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Tambikes
              </p>
              <p className="mt-1 text-xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                {historyData.tambikeCount}
              </p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                spots joined
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Long Rides
              </p>
              <p className="mt-1 text-xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                {historyData.longRideCount}
              </p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                rides joined
              </p>
            </div>
          </div>

          {/* Aspirant Promotion Progress or Tambike Streak Notice */}
          {historyData.aspirantCount !== null && (
            <div className="rounded-xl p-3.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-amber-900 dark:text-amber-200">
                <span>Aspirant Promotion Progress</span>
                <span className="font-mono tabular-nums">
                  {Math.min(historyData.aspirantCount, ASPIRANT_TARGET_TAMBIKES)}/
                  {ASPIRANT_TARGET_TAMBIKES} Tambikes
                </span>
              </div>
              <div className="h-2 rounded-full bg-amber-200/70 dark:bg-amber-950 overflow-hidden">
                <div
                  className="h-full bg-amber-600 dark:bg-amber-400 rounded-full transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (historyData.aspirantCount / ASPIRANT_TARGET_TAMBIKES) * 100
                      )
                    )}%`,
                  }}
                />
              </div>
              <p className="text-[11px] text-amber-800 dark:text-amber-300">
                Automatically promotes to Official Member upon reaching 2 distinct Tambikes.
              </p>
            </div>
          )}

          {onSetTambikeExempt && (
            <div className="rounded-xl p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(member.tambikeExempt)}
                  disabled={savingExempt}
                  onChange={async (e) => {
                    const checked = e.target.checked;
                    setSavingExempt(true);
                    try {
                      await onSetTambikeExempt(
                        member.id,
                        checked,
                        checked ? reasonDraft || 'Excused' : undefined
                      );
                    } finally {
                      setSavingExempt(false);
                    }
                  }}
                  className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-teal-700 cursor-pointer shrink-0 disabled:opacity-50"
                />
                <div className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                    Tambike Exempt
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    {member.tambikeExempt
                      ? 'Exempted from 2-consecutive missed Tambikes alerts.'
                      : 'Check to exempt this member from missed-Tambike alerts.'}
                  </span>
                </div>
              </label>

              {member.tambikeExempt && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setSavingExempt(true);
                    try {
                      await onSetTambikeExempt(member.id, true, reasonDraft);
                    } finally {
                      setSavingExempt(false);
                    }
                  }}
                  className="flex items-center gap-2 pt-1"
                >
                  <input
                    type="text"
                    value={reasonDraft}
                    onChange={(e) => setReasonDraft(e.target.value)}
                    placeholder="Optional reason (e.g. Work schedule)"
                    maxLength={160}
                    className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <button
                    type="submit"
                    disabled={savingExempt}
                    className="min-h-[38px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer shrink-0"
                  >
                    {savingExempt ? 'Saving...' : 'Save'}
                  </button>
                </form>
              )}
            </div>
          )}

          {!member.tambikeExempt && historyData.missedTambikeStreak >= 2 && (
            <div className="rounded-xl p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Flagged: missed {historyData.missedTambikeStreak} consecutive Tambikes.
              </span>
            </div>
          )}

          {/* Chronological Check-In Timeline */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Check-In Timeline ({historyData.timeline.length})
            </h3>

            {historyData.timeline.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No check-ins recorded for {member.name} yet.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                {historyData.timeline.map(({ record, session }) => {
                  const locLabel =
                    formatLocationLabel(record) || formatLocationLabel(session);
                  const hasCoords =
                    (typeof record.latitude === 'number' &&
                      typeof record.longitude === 'number') ||
                    (session &&
                      typeof session.latitude === 'number' &&
                      typeof session.longitude === 'number');
                  const eventType = session?.eventType ?? 'custom';

                  return (
                    <li
                      key={record.id}
                      className="px-3.5 py-3 flex items-start justify-between gap-3 bg-white dark:bg-slate-900"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                          {eventType === 'long-ride' ? (
                            <Bike className="w-4 h-4" />
                          ) : eventType === 'tambike' ? (
                            <Coffee className="w-4 h-4" />
                          ) : (
                            <Calendar className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {session?.name ?? formatEventLabel(eventType)}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span>
                              {session ? formatDateReadable(session.date) : 'Session'}
                            </span>
                            <span>
                              ·{' '}
                              {new Date(record.checkedInAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                            <span>
                              ·{' '}
                              {record.method === 'qr-camera'
                                ? 'QR Scan'
                                : record.method === 'qr-image'
                                  ? 'QR Image'
                                  : 'Manual'}
                            </span>
                          </p>
                          {locLabel && (
                            hasCoords && session ? (
                              <button
                                type="button"
                                onClick={() => onOpenSessionMap(session, record)}
                                className="mt-1 text-[11px] text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 max-w-full cursor-pointer"
                              >
                                <MapPin className="w-3 h-3 shrink-0" />
                                <span className="truncate">{locLabel}</span>
                              </button>
                            ) : (
                              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 truncate max-w-full">
                                <MapPin className="w-3 h-3 shrink-0" />
                                <span className="truncate">{locLabel}</span>
                              </p>
                            )
                          )}
                        </div>
                      </div>

                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5">
                        {record.pendingOffline ? (
                          <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
