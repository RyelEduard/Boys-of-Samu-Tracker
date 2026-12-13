import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coffee,
  FileSpreadsheet,
  Flame,
  MapPin,
  Medal,
  Search,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import { todayIsoDate } from '../store/useAttendanceStore';
import type { AttendanceRecord, Member, Session } from '../types/attendance';
import { formatLocationLabel } from '../utils/location';
import { useBackButtonHandler } from '../utils/backNavigation';
import {
  ASPIRANT_TARGET_TAMBIKES,
  getAspirantTambikeCount,
  getRoleRank,
  isAspirantRole,
} from '../utils/roles';

interface TambikeTrackerViewProps {
  members: Member[];
  sessions: Session[];
  records: AttendanceRecord[];
  onSetTambikeExempt: (
    memberId: string,
    exempt: boolean,
    reason?: string
  ) => Promise<void> | void;
  onSyncMonthlyToSheets: (
    monthLabel: string,
    summaries: MemberTambikeSummary[]
  ) => void;
  onOpenSessionMap: (session: Session) => void;
  onOpenAllSpotsMap: () => void;
}

export interface MemberTambikeSummary {
  member: Member;
  currentMissedStreak: number;
  missedStreakDates: string[];
  currentAttendedStreak: number;
  monthlyAttendedStreak: number;
  monthlyRatePct: number;
  monthlyAttended: number;
  monthlyTotal: number;
  totalAttendedAllTime: number;
  lastAttendedDate: string | null;
  isFlagged: boolean;
  isExempt: boolean;
}

export function formatMonthLabel(ym: string): string {
  if (ym === 'all') return 'All Months';
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
}

function formatShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function getCountedTambikeSessions(
  sessions: Session[],
  records: AttendanceRecord[]
): Session[] {
  const countBySession = new Map<string, number>();
  for (const r of records) {
    countBySession.set(r.sessionId, (countBySession.get(r.sessionId) ?? 0) + 1);
  }

  return sessions
    .filter(
      (s) => s.eventType === 'tambike' && (countBySession.get(s.id) ?? 0) > 0
    )
    .sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      return a.createdAt.localeCompare(b.createdAt);
    });
}

export function computeTambikeSummaries(
  members: Member[],
  countedTambikes: Session[],
  records: AttendanceRecord[],
  selectedMonth: string
): MemberTambikeSummary[] {
  const attendedBySession = new Map<string, Set<string>>();
  for (const r of records) {
    let set = attendedBySession.get(r.sessionId);
    if (!set) {
      set = new Set<string>();
      attendedBySession.set(r.sessionId, set);
    }
    set.add(r.memberId);
  }

  const monthSessions =
    selectedMonth === 'all'
      ? countedTambikes
      : countedTambikes.filter((s) => s.date.startsWith(selectedMonth));

  return members.map((member) => {
    let currentMissedStreak = 0;
    const missedStreakDates: string[] = [];

    for (let i = countedTambikes.length - 1; i >= 0; i--) {
      const sess = countedTambikes[i];
      const attended = attendedBySession.get(sess.id)?.has(member.id) ?? false;
      if (attended) {
        break;
      }
      currentMissedStreak++;
      missedStreakDates.unshift(sess.date);
    }

    let currentAttendedStreak = 0;
    for (let i = countedTambikes.length - 1; i >= 0; i--) {
      const sess = countedTambikes[i];
      const attended = attendedBySession.get(sess.id)?.has(member.id) ?? false;
      if (!attended) {
        break;
      }
      currentAttendedStreak++;
    }

    let lastAttendedDate: string | null = null;
    let totalAttendedAllTime = 0;
    for (const sess of countedTambikes) {
      if (attendedBySession.get(sess.id)?.has(member.id)) {
        totalAttendedAllTime++;
        lastAttendedDate = sess.date;
      }
    }

    let monthlyAttended = 0;
    let monthlyAttendedStreak = 0;
    let runningMonthlyStreak = 0;
    for (const sess of monthSessions) {
      if (attendedBySession.get(sess.id)?.has(member.id)) {
        monthlyAttended++;
        runningMonthlyStreak++;
        if (runningMonthlyStreak > monthlyAttendedStreak) {
          monthlyAttendedStreak = runningMonthlyStreak;
        }
      } else {
        runningMonthlyStreak = 0;
      }
    }

    const monthlyRatePct =
      monthSessions.length > 0
        ? Math.round((monthlyAttended / monthSessions.length) * 100)
        : 0;

    const isExempt = Boolean(member.tambikeExempt);
    const isFlagged = currentMissedStreak >= 2 && !isExempt;

    return {
      member,
      currentMissedStreak,
      missedStreakDates,
      currentAttendedStreak,
      monthlyAttendedStreak,
      monthlyRatePct,
      monthlyAttended,
      monthlyTotal: monthSessions.length,
      totalAttendedAllTime,
      lastAttendedDate,
      isFlagged,
      isExempt,
    };
  });
}

interface StreakBadgeMeta {
  label: string;
  tone: 'gold' | 'amber' | 'teal';
  kind: 'award' | 'flame';
}

function getStreakBadgeMeta(item: MemberTambikeSummary): StreakBadgeMeta | null {
  if (item.monthlyTotal >= 2 && item.monthlyAttended === item.monthlyTotal) {
    return {
      label: `Perfect ${item.monthlyAttended}/${item.monthlyTotal}`,
      tone: 'gold',
      kind: 'award',
    };
  }
  const bestStreak = Math.max(
    item.monthlyAttendedStreak,
    item.currentAttendedStreak
  );
  if (bestStreak >= 3) {
    return {
      label: `${bestStreak}x Streak`,
      tone: 'amber',
      kind: 'flame',
    };
  }
  if (bestStreak >= 2) {
    return {
      label: `${bestStreak}x Streak`,
      tone: 'teal',
      kind: 'flame',
    };
  }
  return null;
}

const StreakBadge: React.FC<{ item: MemberTambikeSummary }> = ({ item }) => {
  const badge = getStreakBadgeMeta(item);
  if (!badge) return null;

  const toneClasses =
    badge.tone === 'gold'
      ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
      : badge.tone === 'amber'
        ? 'bg-orange-50 dark:bg-orange-950/60 border-orange-200 dark:border-orange-800 text-orange-800 dark:text-orange-300'
        : 'bg-teal-50 dark:bg-teal-950/60 border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300';

  return (
    <span
      className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap ${toneClasses}`}
    >
      {badge.kind === 'award' ? (
        <Award className="w-3 h-3 shrink-0" />
      ) : (
        <Flame className="w-3 h-3 shrink-0" />
      )}
      <span>{badge.label}</span>
    </span>
  );
};

export const TambikeTrackerView: React.FC<TambikeTrackerViewProps> = ({
  members,
  sessions,
  records,
  onSetTambikeExempt,
  onSyncMonthlyToSheets,
  onOpenSessionMap,
  onOpenAllSpotsMap,
}) => {
  const currentMonth = todayIsoDate().slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonth);
  const [viewFilter, setViewFilter] = useState<'flagged' | 'top' | 'exempt' | 'all'>(
    'flagged'
  );
  const [showAllLeaderboard, setShowAllLeaderboard] = useState(false);
  const [search, setSearch] = useState('');
  const [editingExemptId, setEditingExemptId] = useState<string | null>(null);
  const [exemptReasonInput, setExemptReasonInput] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  useBackButtonHandler(Boolean(editingExemptId), () => setEditingExemptId(null));

  const countedTambikes = useMemo(
    () => getCountedTambikeSessions(sessions, records),
    [sessions, records]
  );

  const availableMonths = useMemo(() => {
    const set = new Set<string>([currentMonth]);
    for (const s of countedTambikes) {
      if (s.date.length >= 7) {
        set.add(s.date.slice(0, 7));
      }
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [countedTambikes, currentMonth]);

  const summaries = useMemo(
    () =>
      computeTambikeSummaries(
        members,
        countedTambikes,
        records,
        selectedMonth
      ),
    [members, countedTambikes, records, selectedMonth]
  );

  const flaggedList = useMemo(
    () => summaries.filter((s) => s.isFlagged),
    [summaries]
  );
  const exemptList = useMemo(
    () => summaries.filter((s) => s.isExempt),
    [summaries]
  );

  const monthSessions = useMemo(
    () =>
      selectedMonth === 'all'
        ? countedTambikes
        : countedTambikes.filter((s) => s.date.startsWith(selectedMonth)),
    [countedTambikes, selectedMonth]
  );

  const hasAnyTambikeGps = useMemo(() => {
    return countedTambikes.some(
      (s) =>
        (typeof s.latitude === 'number' && typeof s.longitude === 'number') ||
        records.some(
          (r) =>
            r.sessionId === s.id &&
            typeof r.latitude === 'number' &&
            typeof r.longitude === 'number'
        )
    );
  }, [countedTambikes, records]);

  const leaderboard = useMemo(() => {
    return summaries
      .filter((s) => s.monthlyAttended > 0)
      .sort((a, b) => {
        if (b.monthlyAttended !== a.monthlyAttended) {
          return b.monthlyAttended - a.monthlyAttended;
        }
        if (b.monthlyAttendedStreak !== a.monthlyAttendedStreak) {
          return b.monthlyAttendedStreak - a.monthlyAttendedStreak;
        }
        if (b.currentAttendedStreak !== a.currentAttendedStreak) {
          return b.currentAttendedStreak - a.currentAttendedStreak;
        }
        if (b.totalAttendedAllTime !== a.totalAttendedAllTime) {
          return b.totalAttendedAllTime - a.totalAttendedAllTime;
        }
        const rankDiff = getRoleRank(a.member.role) - getRoleRank(b.member.role);
        if (rankDiff !== 0) return rankDiff;
        return a.member.name.localeCompare(b.member.name, undefined, {
          sensitivity: 'base',
        });
      });
  }, [summaries]);

  const filteredSummaries = useMemo(() => {
    const base =
      viewFilter === 'flagged'
        ? flaggedList
        : viewFilter === 'top'
          ? leaderboard
          : viewFilter === 'exempt'
            ? exemptList
            : summaries;

    const q = search.trim().toLowerCase();
    const searched = q
      ? base.filter(
          (item) =>
            item.member.name.toLowerCase().includes(q) ||
            item.member.role.toLowerCase().includes(q)
        )
      : base;

    if (viewFilter === 'top') {
      return searched;
    }

    return [...searched].sort((a, b) => {
      if (b.currentMissedStreak !== a.currentMissedStreak) {
        return b.currentMissedStreak - a.currentMissedStreak;
      }
      if (b.monthlyAttended !== a.monthlyAttended) {
        return b.monthlyAttended - a.monthlyAttended;
      }
      const rankDiff = getRoleRank(a.member.role) - getRoleRank(b.member.role);
      if (rankDiff !== 0) return rankDiff;
      return a.member.name.localeCompare(b.member.name, undefined, {
        sensitivity: 'base',
      });
    });
  }, [exemptList, flaggedList, leaderboard, search, summaries, viewFilter]);

  const handleToggleExemptCheckbox = async (
    member: Member,
    checked: boolean
  ) => {
    setSavingId(member.id);
    try {
      await onSetTambikeExempt(
        member.id,
        checked,
        checked ? member.tambikeExemptReason || 'Excused' : undefined
      );
      if (!checked && editingExemptId === member.id) {
        setEditingExemptId(null);
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleConfirmExempt = async (memberId: string) => {
    setSavingId(memberId);
    try {
      await onSetTambikeExempt(memberId, true, exemptReasonInput);
      setEditingExemptId(null);
      setExemptReasonInput('');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Missed 2+ Tambikes
            </p>
            <p className="mt-1 text-2xl font-bold text-rose-700 dark:text-rose-400 font-mono tabular-nums">
              {flaggedList.length}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Bypassed / Exempt
            </p>
            <p className="mt-1 text-2xl font-bold text-teal-700 dark:text-teal-400 font-mono tabular-nums">
              {exemptList.length}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {selectedMonth === 'all'
                ? 'Total Tambikes'
                : `Tambikes (${formatMonthLabel(selectedMonth)})`}
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
              {monthSessions.length}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
            <Coffee className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Monthly Filter & Counted Sessions Info */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Monthly Tambike Attendance &amp; 2-Miss Streak Monitor
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Tracks consecutive missed Tambikes across the roster and how many Tambikes each member attended in the selected month.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              <select
                aria-label="Filter Tambike attendance by month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="all">All Months</option>
                {availableMonths.map((ym) => (
                  <option key={ym} value={ym}>
                    {formatMonthLabel(ym)}
                  </option>
                ))}
              </select>
            </div>

            {hasAnyTambikeGps && (
              <button
                type="button"
                onClick={onOpenAllSpotsMap}
                className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <MapPin className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                <span>All Spots Map</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onSyncMonthlyToSheets(
                  formatMonthLabel(selectedMonth),
                  summaries
                )
              }
              disabled={members.length === 0}
              className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>Sync to Sheets</span>
            </button>
          </div>
        </div>

        {countedTambikes.length > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Recent Tambikes counted:
            </span>
            {countedTambikes.slice(-6).map((s) => {
              const locLabel = formatLocationLabel(s);
              const hasCoords =
                typeof s.latitude === 'number' && typeof s.longitude === 'number';
              if (hasCoords) {
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onOpenSessionMap(s)}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/60 text-slate-700 dark:text-slate-200 hover:text-teal-800 dark:hover:text-teal-300 font-mono text-[11px] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <MapPin className="w-3 h-3 text-teal-700 dark:text-teal-400 shrink-0" />
                    <span>{formatShortDate(s.date)}</span>
                    {locLabel && (
                      <span className="font-sans truncate max-w-[140px]">
                        · {locLabel}
                      </span>
                    )}
                  </button>
                );
              }
              return (
                <span
                  key={s.id}
                  className="text-slate-600 dark:text-slate-300 font-mono text-[11px]"
                >
                  {formatShortDate(s.date)}
                  {locLabel ? ` (${locLabel})` : ''}
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* Monthly Tambike Leaderboard & Streak Highlights */}
      {monthSessions.length > 0 && leaderboard.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Trophy className="w-4.5 h-4.5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Top Participating Riders · {formatMonthLabel(selectedMonth)}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ranked by Tambikes attended and consecutive streak ({leaderboard.length} active rider
                  {leaderboard.length === 1 ? '' : 's'})
                </p>
              </div>
            </div>

            {leaderboard.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllLeaderboard((v) => !v)}
                className="min-h-[36px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
              >
                {showAllLeaderboard ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" />
                    <span>Show Top 5</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" />
                    <span>View All ({leaderboard.length})</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Top 3 Podium Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {leaderboard.slice(0, 3).map((item, idx) => {
              const rank = idx + 1;
              const podiumStyle =
                rank === 1
                  ? 'border-amber-300 dark:border-amber-700/80 bg-amber-50/50 dark:bg-amber-950/20'
                  : rank === 2
                    ? 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60'
                    : 'border-orange-200 dark:border-orange-900/70 bg-orange-50/40 dark:bg-orange-950/20';
              const rankBadgeStyle =
                rank === 1
                  ? 'bg-amber-500 text-white'
                  : rank === 2
                    ? 'bg-slate-600 text-white'
                    : 'bg-orange-600 text-white';

              return (
                <div
                  key={item.member.id}
                  className={`rounded-xl border p-3.5 space-y-2.5 ${podiumStyle}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-lg text-xs font-bold font-mono inline-flex items-center justify-center shrink-0 ${rankBadgeStyle}`}
                      >
                        {rank}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {item.member.name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {item.member.role}
                        </p>
                      </div>
                    </div>
                    <Medal
                      className={`w-4 h-4 shrink-0 ${
                        rank === 1
                          ? 'text-amber-500'
                          : rank === 2
                            ? 'text-slate-400'
                            : 'text-orange-500'
                      }`}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <StreakBadge item={item} />
                    <span className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white ml-auto">
                      {item.monthlyAttended}/{item.monthlyTotal} ({item.monthlyRatePct}%)
                    </span>
                  </div>

                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-teal-600 dark:bg-teal-400 transition-all"
                      style={{ width: `${Math.min(100, item.monthlyRatePct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Remaining Ranked Riders (#4+) */}
          {leaderboard.length > 3 && (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-xl overflow-hidden">
              {(showAllLeaderboard ? leaderboard.slice(3) : leaderboard.slice(3, 5)).map(
                (item, offset) => {
                  const rank = offset + 4;
                  return (
                    <li
                      key={item.member.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-slate-50/40 dark:bg-slate-950/30"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-6 text-xs font-mono font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          #{rank}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {item.member.name}
                            </p>
                            <StreakBadge item={item} />
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.member.role}
                            {item.currentAttendedStreak > 0
                              ? ` · Current streak: ${item.currentAttendedStreak}`
                              : ''}
                          </p>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                          {item.monthlyAttended}/{item.monthlyTotal}
                        </p>
                        <p className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {item.monthlyRatePct}%
                        </p>
                      </div>
                    </li>
                  );
                }
              )}
            </ul>
          )}
        </section>
      )}

      {/* Filter Tabs & Member List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl self-start">
            {(
              [
                { id: 'flagged', label: `Missed 2+ (${flaggedList.length})` },
                { id: 'top', label: `Top Riders (${leaderboard.length})` },
                { id: 'exempt', label: `Bypassed (${exemptList.length})` },
                { id: 'all', label: `All Members (${summaries.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewFilter(tab.id)}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewFilter === tab.id
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative lg:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search member..."
              className="w-full min-h-[42px] pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
        </div>

        {members.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Add members to your roster to track Tambike attendance and consecutive misses.
          </div>
        ) : countedTambikes.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              No completed Tambike sessions recorded yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Once you select Tambike on the Scanner and record check-ins across sessions, members who miss 2 Tambikes in a row will appear here automatically.
            </p>
          </div>
        ) : filteredSummaries.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              {viewFilter === 'flagged'
                ? 'No members have missed 2 consecutive Tambikes in a row.'
                : viewFilter === 'top'
                  ? 'No riders have attended a Tambike in this period yet.'
                  : viewFilter === 'exempt'
                    ? 'No members are currently bypassed or exempted.'
                    : 'No members match your search.'}
            </p>
            {viewFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setViewFilter('all')}
                className="min-h-[40px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                View All Members ({summaries.length})
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredSummaries.map((item) => {
              const { member } = item;
              const isEditing = editingExemptId === member.id;
              const isSaving = savingId === member.id;

              return (
                <li key={member.id} className="p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {member.name}
                        </p>
                        {item.isExempt ? (
                          <span className="px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 text-[11px] font-semibold inline-flex items-center gap-1">
                            <ShieldCheck className="w-3 h-3" />
                            <span>
                              Bypassed
                              {member.tambikeExemptReason
                                ? `: ${member.tambikeExemptReason}`
                                : ''}
                            </span>
                          </span>
                        ) : item.currentMissedStreak >= 2 ? (
                          <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" />
                            <span>
                              Missed {item.currentMissedStreak} in a row
                            </span>
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 text-[11px] font-semibold inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Active</span>
                          </span>
                        )}
                        <StreakBadge item={item} />
                      </div>

                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                        {member.role}
                        {isAspirantRole(member.role) &&
                          ` (${Math.min(
                            getAspirantTambikeCount(member.id, sessions, records),
                            ASPIRANT_TARGET_TAMBIKES
                          )}/${ASPIRANT_TARGET_TAMBIKES} Tambikes)`}
                        {item.lastAttendedDate
                          ? ` · Last attended ${formatShortDate(item.lastAttendedDate)}`
                          : ' · No Tambike attended yet'}
                      </p>

                      {item.missedStreakDates.length >= 2 && (
                        <p className="text-xs text-rose-700 dark:text-rose-400">
                          Consecutive misses:{' '}
                          <span className="font-mono">
                            {item.missedStreakDates
                              .slice(-4)
                              .map(formatShortDate)
                              .join(', ')}
                            {item.missedStreakDates.length > 4
                              ? ` (+${item.missedStreakDates.length - 4} more)`
                              : ''}
                          </span>
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      <div className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-right">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {selectedMonth === 'all'
                            ? 'Tambikes Attended'
                            : formatMonthLabel(selectedMonth)}
                        </p>
                        <p className="text-sm font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                          {item.monthlyAttended} / {item.monthlyTotal}
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        <label className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={item.isExempt}
                            disabled={isSaving}
                            onChange={(e) =>
                              void handleToggleExemptCheckbox(
                                member,
                                e.target.checked
                              )
                            }
                            className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-teal-700 cursor-pointer disabled:opacity-50"
                          />
                          <span>{isSaving ? 'Saving...' : 'Exempt'}</span>
                        </label>
                        {item.isExempt && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingExemptId(isEditing ? null : member.id);
                              setExemptReasonInput(
                                member.tambikeExemptReason || ''
                              );
                            }}
                            className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                          >
                            {isEditing ? 'Close' : 'Reason'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {isEditing && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={exemptReasonInput}
                        onChange={(e) => setExemptReasonInput(e.target.value)}
                        placeholder="Optional reason (e.g. Work schedule, Out of town, Bike repair)"
                        maxLength={160}
                        className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingExemptId(null)}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => handleConfirmExempt(member.id)}
                          className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                        >
                          {isSaving ? 'Saving...' : 'Save Reason'}
                        </button>
                      </div>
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
