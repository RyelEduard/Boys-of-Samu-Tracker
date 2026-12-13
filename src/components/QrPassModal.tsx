import React, { useEffect, useState } from 'react';
import { Download, History, Pencil, QrCode, Share2, Trash2, X } from 'lucide-react';
import type { Member } from '../types/attendance';
import {
  dataUrlToFile,
  downloadDataUrl,
  encodeMemberQrPayload,
  renderPassCardPngDataUrl,
  renderQrDataUrl,
  sanitizeFilename,
} from '../utils/qr';

import {
  ASPIRANT_TARGET_TAMBIKES,
  DEFAULT_MEMBER_ROLE,
  MEMBER_ROLE_OPTIONS,
  normalizeMemberRole,
} from '../utils/roles';

interface QrPassModalProps {
  member: Member | null;
  aspirantTambikes?: number;
  groupName: string;
  onClose: () => void;
  onOpenHistory?: (member: Member) => void;
  onUpdate: (
    id: string,
    patch: {
      name: string;
      role: string;
      tambikeExempt?: boolean;
      tambikeExemptReason?: string;
    }
  ) => void;
  onDelete: (id: string) => void;
  onSetTambikeExempt?: (
    memberId: string,
    exempt: boolean,
    reason?: string
  ) => Promise<void> | void;
}

export const QrPassModal: React.FC<QrPassModalProps> = ({
  member,
  aspirantTambikes,
  groupName,
  onClose,
  onOpenHistory,
  onUpdate,
  onDelete,
  onSetTambikeExempt,
}) => {
  const [passCardUrl, setPassCardUrl] = useState<string>('');
  const [qrOnlyUrl, setQrOnlyUrl] = useState<string>('');
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [roleInput, setRoleInput] = useState<string>(DEFAULT_MEMBER_ROLE);
  const [exemptInput, setExemptInput] = useState(false);
  const [exemptReasonInput, setExemptReasonInput] = useState('');
  const [togglingExempt, setTogglingExempt] = useState(false);
  const [shareFeedback, setShareFeedback] = useState('');

  useEffect(() => {
    if (!member) return;
    setNameInput(member.name);
    setRoleInput(normalizeMemberRole(member.role));
    setExemptInput(Boolean(member.tambikeExempt));
    setExemptReasonInput(member.tambikeExemptReason ?? '');
    setIsEditing(false);
    setConfirmDelete(false);
    setShareFeedback('');

    let active = true;
    Promise.all([
      renderPassCardPngDataUrl(member, groupName),
      renderQrDataUrl(encodeMemberQrPayload(member), 600),
    ]).then(([cardUrl, qrUrl]) => {
      if (active) {
        setPassCardUrl(cardUrl);
        setQrOnlyUrl(qrUrl);
      }
    });

    return () => {
      active = false;
    };
  }, [member, groupName]);

  if (!member) return null;

  const baseName = sanitizeFilename(member.name);

  const handleDownloadPass = () => {
    if (!passCardUrl) return;
    downloadDataUrl(passCardUrl, `${baseName}-pass.png`);
  };

  const handleDownloadQrOnly = () => {
    if (!qrOnlyUrl) return;
    downloadDataUrl(qrOnlyUrl, `${baseName}-qr.png`);
  };

  const handleSharePass = async () => {
    if (!passCardUrl) return;
    try {
      const file = await dataUrlToFile(passCardUrl, `${baseName}-pass.png`);
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `${member.name} — Attendance Pass`,
          text: `QR Attendance Pass for ${member.name}`,
          files: [file],
        });
        return;
      }
      if (navigator.share) {
        await navigator.share({
          title: `${member.name} — Attendance Pass`,
          text: `${member.name} (${member.role})`,
        });
        return;
      }
      handleDownloadPass();
      setShareFeedback('Pass downloaded to device.');
    } catch {
      // User cancelled share sheet
    }
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) return;
    onUpdate(member.id, {
      name: nameInput,
      role: roleInput || DEFAULT_MEMBER_ROLE,
      tambikeExempt: exemptInput,
      tambikeExemptReason: exemptInput ? exemptReasonInput : '',
    });
    setIsEditing(false);
  };

  const handleQuickToggleExempt = async (checked: boolean) => {
    if (!onSetTambikeExempt) return;
    setTogglingExempt(true);
    try {
      await onSetTambikeExempt(
        member.id,
        checked,
        checked ? member.tambikeExemptReason || 'Excused' : undefined
      );
    } finally {
      setTogglingExempt(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="qr-pass-modal-title"
        className="w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 sm:hidden" />

        <div className="flex items-center justify-between gap-4 px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2
              id="qr-pass-modal-title"
              className="text-lg font-bold text-slate-900 dark:text-white truncate"
            >
              {member.name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {member.role}
              {aspirantTambikes !== undefined && (
                <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  {' '}
                  · {Math.min(aspirantTambikes, ASPIRANT_TARGET_TAMBIKES)}/
                  {ASPIRANT_TARGET_TAMBIKES} Tambikes
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pass dialog"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {isEditing ? (
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-member-role-select"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Role / Subgroup
                </label>
                <select
                  id="edit-member-role-select"
                  value={roleInput}
                  onChange={(e) => setRoleInput(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {MEMBER_ROLE_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                  {!MEMBER_ROLE_OPTIONS.includes(
                    roleInput as (typeof MEMBER_ROLE_OPTIONS)[number]
                  ) &&
                    roleInput && <option value={roleInput}>{roleInput}</option>}
                </select>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={exemptInput}
                    onChange={(e) => setExemptInput(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-teal-700 cursor-pointer shrink-0"
                  />
                  <div>
                    <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                      Tambike Exempt
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Exclude from 2-missed Tambikes streak alerts.
                    </span>
                  </div>
                </label>
                {exemptInput && (
                  <input
                    type="text"
                    value={exemptReasonInput}
                    onChange={(e) => setExemptReasonInput(e.target.value)}
                    placeholder="Optional reason (e.g. Work schedule, Out of town)"
                    maxLength={160}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                )}
              </div>
              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="flex flex-col items-center">
                {passCardUrl ? (
                  <img
                    src={passCardUrl}
                    alt={`Attendance QR Pass for ${member.name}`}
                    className="w-64 sm:w-72 h-auto rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm bg-white"
                  />
                ) : (
                  <div className="w-64 h-80 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-sm text-slate-500">
                    Rendering pass...
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleDownloadPass}
                  disabled={!passCardUrl}
                  className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 active:scale-[0.99] disabled:opacity-50 text-white text-sm font-semibold transition-all cursor-pointer"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Download Attendance Pass (PNG)</span>
                </button>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleDownloadQrOnly}
                    disabled={!qrOnlyUrl}
                    className="min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                  >
                    <QrCode className="w-4 h-4 shrink-0" />
                    <span>QR Image Only</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSharePass}
                    disabled={!passCardUrl}
                    className="min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                  >
                    <Share2 className="w-4 h-4 shrink-0" />
                    <span>Share Pass</span>
                  </button>
                </div>

                {shareFeedback && (
                  <p className="text-center text-xs text-teal-700 dark:text-teal-400 font-medium">
                    {shareFeedback}
                  </p>
                )}

                {onSetTambikeExempt && (
                  <label className="mt-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer select-none">
                    <div className="min-w-0">
                      <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                        Tambike Exempt
                      </span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {member.tambikeExempt
                          ? member.tambikeExemptReason || 'Exempt from missed-Tambike alerts'
                          : 'Include in missed-Tambike streak alerts'}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(member.tambikeExempt)}
                      disabled={togglingExempt}
                      onChange={(e) => void handleQuickToggleExempt(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 accent-teal-700 cursor-pointer shrink-0 disabled:opacity-50"
                    />
                  </label>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    className="min-h-[44px] inline-flex items-center gap-2 px-3 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                    <span>Edit</span>
                  </button>
                  {onOpenHistory && (
                    <button
                      type="button"
                      onClick={() => onOpenHistory(member)}
                      className="min-h-[44px] inline-flex items-center gap-2 px-3 rounded-xl text-sm font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/40 cursor-pointer"
                    >
                      <History className="w-4 h-4" />
                      <span>History</span>
                    </button>
                  )}
                </div>

                {confirmDelete ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDelete(member.id);
                        onClose();
                      }}
                      className="min-h-[44px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Confirm Remove
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="min-h-[44px] inline-flex items-center gap-2 px-3 rounded-xl text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
