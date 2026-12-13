import React, { useEffect, useState } from 'react';
import {
  Archive,
  Download,
  FileSpreadsheet,
  History,
  QrCode,
  Search,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { AttendanceRecord, Member, Session } from '../types/attendance';
import {
  downloadAllPassesZip,
  downloadDataUrl,
  encodeMemberQrPayload,
  renderPassCardPngDataUrl,
  renderQrDataUrl,
  sanitizeFilename,
} from '../utils/qr';
import { useBackButtonHandler } from '../utils/backNavigation';
import {
  ASPIRANT_TARGET_TAMBIKES,
  DEFAULT_MEMBER_ROLE,
  getAspirantTambikeCount,
  isAspirantRole,
  MEMBER_ROLE_OPTIONS,
} from '../utils/roles';
import type { SheetsModalMode } from './GoogleSheetsModal';
import { MemberHistoryModal } from './MemberHistoryModal';
import { QrPassModal } from './QrPassModal';

interface MembersViewProps {
  members: Member[];
  sessions: Session[];
  records: AttendanceRecord[];
  groupName: string;
  onAddMember: (input: {
    name: string;
    role?: string;
    tambikeExempt?: boolean;
    tambikeExemptReason?: string;
  }) => void;
  onBulkAddMembers: (rawText: string) => Promise<number> | number;
  onUpdateMember: (
    id: string,
    patch: {
      name: string;
      role: string;
      tambikeExempt?: boolean;
      tambikeExemptReason?: string;
    }
  ) => void;
  onDeleteMember: (id: string) => void;
  onUpdateGroupName: (name: string) => void;
  onLoadSampleGroup: () => void;
  onOpenGoogleSheets: (mode: SheetsModalMode) => void;
  onOpenSessionMap: (session: Session, focusRecord?: AttendanceRecord) => void;
  onSetTambikeExempt: (
    memberId: string,
    exempt: boolean,
    reason?: string
  ) => Promise<void> | void;
}

const MemberQrThumb: React.FC<{ member: Member }> = ({ member }) => {
  const [src, setSrc] = useState<string>('');

  useEffect(() => {
    let active = true;
    renderQrDataUrl(encodeMemberQrPayload(member), 220).then((url) => {
      if (active) setSrc(url);
    });
    return () => {
      active = false;
    };
  }, [member]);

  if (!src) {
    return (
      <div className="w-20 h-20 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
        <QrCode className="w-6 h-6 text-slate-400" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`QR code for ${member.name}`}
      className="w-20 h-20 rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-0.5 shrink-0"
    />
  );
};

export const MembersView: React.FC<MembersViewProps> = ({
  members,
  sessions,
  records,
  groupName,
  onAddMember,
  onBulkAddMembers,
  onUpdateMember,
  onDeleteMember,
  onUpdateGroupName,
  onLoadSampleGroup,
  onOpenGoogleSheets,
  onOpenSessionMap,
  onSetTambikeExempt,
}) => {
  const [search, setSearch] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [historyMemberId, setHistoryMemberId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);

  const [name, setName] = useState('');
  const [role, setRole] = useState<string>(DEFAULT_MEMBER_ROLE);
  const [addExempt, setAddExempt] = useState(false);
  const [addExemptReason, setAddExemptReason] = useState('');
  const [bulkText, setBulkText] = useState('');

  const [isZipping, setIsZipping] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [togglingExemptId, setTogglingExemptId] = useState<string | null>(null);

  const selectedMember = members.find((m) => m.id === selectedMemberId) ?? null;
  const historyMember = members.find((m) => m.id === historyMemberId) ?? null;

  useBackButtonHandler(showAddModal, () => setShowAddModal(false));
  useBackButtonHandler(showBulkModal, () => setShowBulkModal(false));
  useBackButtonHandler(Boolean(selectedMember), () => setSelectedMemberId(null));
  useBackButtonHandler(Boolean(historyMember), () => setHistoryMemberId(null));

  const filteredMembers = members.filter((m) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      m.name.toLowerCase().includes(q) ||
      m.role.toLowerCase().includes(q)
    );
  });

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onAddMember({
      name,
      role: role || DEFAULT_MEMBER_ROLE,
      tambikeExempt: addExempt,
      tambikeExemptReason: addExempt ? addExemptReason : undefined,
    });
    setName('');
    setRole(DEFAULT_MEMBER_ROLE);
    setAddExempt(false);
    setAddExemptReason('');
    setShowAddModal(false);
  };

  const handleToggleExemptCheckbox = async (
    member: Member,
    checked: boolean
  ) => {
    setTogglingExemptId(member.id);
    try {
      await onSetTambikeExempt(
        member.id,
        checked,
        checked ? member.tambikeExemptReason || 'Excused' : undefined
      );
    } finally {
      setTogglingExemptId(null);
    }
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const count = await onBulkAddMembers(bulkText);
    if (count > 0) {
      setBulkText('');
      setShowBulkModal(false);
    }
  };

  const handleQuickDownloadPass = async (member: Member) => {
    setDownloadingId(member.id);
    try {
      const url = await renderPassCardPngDataUrl(member, groupName);
      const file = `${sanitizeFilename(member.name)}-pass.png`;
      downloadDataUrl(url, file);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadAllZip = async () => {
    if (members.length === 0 || isZipping) return;
    setIsZipping(true);
    try {
      await downloadAllPassesZip(members, groupName);
    } finally {
      setIsZipping(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex-1 min-w-0">
            <label
              htmlFor="group-name-input"
              className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1"
            >
              Group Name (Printed on Downloaded QR Passes)
            </label>
            <input
              id="group-name-input"
              type="text"
              value={groupName}
              onChange={(e) => onUpdateGroupName(e.target.value)}
              placeholder="e.g. Community Robotics Team"
              className="w-full md:max-w-sm min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserPlus className="w-4 h-4 shrink-0" />
              <span>Add Member</span>
            </button>

            <button
              type="button"
              onClick={() => setShowBulkModal(true)}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Users className="w-4 h-4 shrink-0" />
              <span>Bulk Import</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenGoogleSheets('import-roster')}
              className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Google Sheets</span>
            </button>

            {members.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadAllZip}
                disabled={isZipping}
                className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Archive className="w-4 h-4 shrink-0" />
                <span>{isZipping ? 'Packaging...' : 'Download All (.zip)'}</span>
              </button>
            )}
          </div>
        </div>

        {members.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search members..."
                className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {filteredMembers.length} of {members.length} members
            </p>
          </div>
        )}
      </div>

      {/* Empty State */}
      {members.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 sm:p-12 text-center max-w-xl mx-auto">
          <div className="w-14 h-14 rounded-2xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400 flex items-center justify-center mx-auto mb-4">
            <QrCode className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            Create QR Passes for Your Group
          </h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Add each member to generate a personalized, downloadable QR attendance pass you can send to their phone or print.
          </p>
          <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="w-full sm:w-auto min-h-[48px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add First Member</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenGoogleSheets('import-roster')}
              className="w-full sm:w-auto min-h-[48px] px-5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Import from Google Sheets</span>
            </button>
            <button
              type="button"
              onClick={onLoadSampleGroup}
              className="w-full sm:w-auto min-h-[48px] px-5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>Load 5 Sample Members</span>
            </button>
          </div>
        </div>
      ) : filteredMembers.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center">
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            No members match &ldquo;{search}&rdquo;
          </p>
          <button
            type="button"
            onClick={() => setSearch('')}
            className="mt-3 min-h-[44px] px-4 rounded-xl text-sm font-semibold text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 cursor-pointer"
          >
            Clear Search
          </button>
        </div>
      ) : (
        /* Members Grid */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredMembers.map((member) => (
            <div
              key={member.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-4"
            >
              <div className="flex items-start gap-3.5">
                <button
                  type="button"
                  onClick={() => setSelectedMemberId(member.id)}
                  aria-label={`Open full QR pass for ${member.name}`}
                  className="shrink-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 cursor-pointer"
                >
                  <MemberQrThumb member={member} />
                </button>
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                        {member.name}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">
                        {member.role}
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
                    </div>
                    <button
                      type="button"
                      onClick={() => setHistoryMemberId(member.id)}
                      aria-label={`View attendance history for ${member.name}`}
                      title="Attendance History"
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                    >
                      <History className="w-4 h-4" />
                    </button>
                  </div>

                  <label className="mt-2.5 inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(member.tambikeExempt)}
                      disabled={togglingExemptId === member.id}
                      onChange={(e) =>
                        void handleToggleExemptCheckbox(member, e.target.checked)
                      }
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-teal-700 cursor-pointer disabled:opacity-50"
                    />
                    <span
                      className={
                        member.tambikeExempt
                          ? 'text-teal-700 dark:text-teal-400 font-semibold'
                          : ''
                      }
                    >
                      Tambike Exempt
                    </span>
                    {member.tambikeExempt && member.tambikeExemptReason && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[140px]">
                        ({member.tambikeExemptReason})
                      </span>
                    )}
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => handleQuickDownloadPass(member)}
                  disabled={downloadingId === member.id}
                  className="min-h-[44px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{downloadingId === member.id ? 'Saving...' : 'Download PNG'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedMemberId(member.id)}
                  className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <QrCode className="w-4 h-4 shrink-0" />
                  <span>Open & Share</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Single Add Member Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setShowAddModal(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-3 sm:hidden" />
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Add Group Member
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close add member dialog"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Member Full Name *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Jordan Rivera"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <div>
                <label
                  htmlFor="add-member-role-select"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Role / Subgroup
                </label>
                <select
                  id="add-member-role-select"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {MEMBER_ROLE_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Defaults to Official Member. Aspirants auto-promote after 2 Tambikes.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={addExempt}
                    onChange={(e) => setAddExempt(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-teal-700 cursor-pointer shrink-0"
                  />
                  <div>
                    <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                      Tambike Exempt
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Exclude this member from 2-missed Tambikes streak alerts.
                    </span>
                  </div>
                </label>

                {addExempt && (
                  <input
                    type="text"
                    value={addExemptReason}
                    onChange={(e) => setAddExemptReason(e.target.value)}
                    placeholder="Optional reason (e.g. Work schedule, Out of town)"
                    maxLength={160}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                )}
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold cursor-pointer"
                >
                  Generate QR Pass
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Import Modal */}
      {showBulkModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setShowBulkModal(false)}
        >
          <div
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mb-3 sm:hidden" />
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                Bulk Import Members
              </h3>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                aria-label="Close bulk import dialog"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3 leading-relaxed">
              Enter one member per line. Optionally separate role with a comma (e.g.{' '}
              <span className="font-mono">Alex Chen, Aspirant</span>). Leave role blank for Official Member.
            </p>
            <form onSubmit={handleBulkSubmit} className="space-y-4">
              <textarea
                rows={6}
                required
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={'Alex Chen, Chairman / BOD\nMaya Patel, Official Member\nSamir Haddad, Aspirant'}
                className="w-full p-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowBulkModal(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold cursor-pointer"
                >
                  Import & Generate Passes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full QR Pass Modal */}
      <QrPassModal
        member={selectedMember}
        aspirantTambikes={
          selectedMember && isAspirantRole(selectedMember.role)
            ? getAspirantTambikeCount(selectedMember.id, sessions, records)
            : undefined
        }
        groupName={groupName}
        onClose={() => setSelectedMemberId(null)}
        onOpenHistory={(m) => {
          setSelectedMemberId(null);
          setHistoryMemberId(m.id);
        }}
        onUpdate={onUpdateMember}
        onDelete={onDeleteMember}
        onSetTambikeExempt={onSetTambikeExempt}
      />

      {/* Member Attendance History Modal */}
      <MemberHistoryModal
        member={historyMember}
        sessions={sessions}
        records={records}
        onClose={() => setHistoryMemberId(null)}
        onOpenQrPass={(m) => setSelectedMemberId(m.id)}
        onOpenSessionMap={onOpenSessionMap}
        onSetTambikeExempt={onSetTambikeExempt}
      />
    </div>
  );
};
