import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  ArrowLeftRight,
  Bike,
  Calendar,
  Camera,
  CameraOff,
  CheckCircle2,
  ClipboardList,
  Clock,
  CloudUpload,
  Coffee,
  Flashlight,
  ImageUp,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type {
  AppSettings,
  AttendanceRecord,
  CheckInMethod,
  DuplicateScanMode,
  LiveLocationState,
  LocationSnapshot,
  Member,
  ScanFeedback,
  Session,
} from '../types/attendance';
import {
  playSuccessPreviewChime,
  triggerScanFeedback,
} from '../utils/feedback';
import { formatAccuracyMeters, formatLocationLabel } from '../utils/location';
import { useBackButtonHandler } from '../utils/backNavigation';
import { decodeQrFromImageFile, parseQrPayload } from '../utils/qr';
import {
  ASPIRANT_TARGET_TAMBIKES,
  getAspirantTambikeCount,
  isAspirantRole,
} from '../utils/roles';
import { computeSessionAttendanceSummary } from '../utils/sessionStats';

interface ScannerViewProps {
  members: Member[];
  sessions: Session[];
  activeSession: Session;
  records: AttendanceRecord[];
  settings: AppSettings;
  liveLocation: LiveLocationState;
  pendingScansCount: number;
  isFlushingQueue: boolean;
  queueSyncError: string;
  onFlushPendingScans: () => Promise<number> | void;
  onSelectSession: (sessionId: string) => void;
  onSelectEventSession: (eventType: 'long-ride' | 'tambike', date: string) => void;
  onCreateSession: (name: string, date?: string) => void;
  onLogAttendance: (
    member: Member,
    sessionId: string,
    method: CheckInMethod
  ) => Promise<{
    status: 'success' | 'duplicate';
    record: AttendanceRecord;
    scanCount?: number;
    duplicateScope?: 'session' | 'day';
    duplicateSessionName?: string;
    queuedOffline?: boolean;
    promotedToOfficial?: boolean;
  }>;
  onSwitchAttendanceEvent: (input: {
    recordId: string;
    member: Member;
    toEventType: 'long-ride' | 'tambike';
    date: string;
    method: CheckInMethod;
  }) => Promise<{
    status: 'success' | 'duplicate';
    record: AttendanceRecord;
    scanCount?: number;
    queuedOffline?: boolean;
    promotedToOfficial?: boolean;
  } | null>;
  onChangeDuplicateScanMode: (mode: DuplicateScanMode) => void;
  onRemoveRecord: (recordId: string) => void;
  onToggleSound: () => void;
  onToggleLocation: () => void;
  onRefreshLocation: (force?: boolean) => Promise<LocationSnapshot | null>;
  onOpenLocationMap: (point: {
    id: string;
    title: string;
    subtitle?: string;
    latitude: number;
    longitude: number;
    accuracy?: number;
    locationName?: string;
  }) => void;
  isScanOnlyMode?: boolean;
  onToggleScanOnlyMode?: () => void;
  onGoToMembers: () => void;
  onGoToLogs: () => void;
}

export const ScannerView: React.FC<ScannerViewProps> = ({
  members,
  sessions,
  activeSession,
  records,
  settings,
  liveLocation,
  pendingScansCount,
  isFlushingQueue,
  queueSyncError,
  onFlushPendingScans,
  onSelectSession,
  onSelectEventSession,
  onCreateSession,
  onLogAttendance,
  onSwitchAttendanceEvent,
  onChangeDuplicateScanMode,
  onRemoveRecord,
  onToggleSound,
  onToggleLocation,
  onRefreshLocation,
  onOpenLocationMap,
  isScanOnlyMode = false,
  onToggleScanOnlyMode,
  onGoToMembers,
  onGoToLogs,
}) => {
  const isOnline = useOnlineStatus();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastDecodedRef = useRef<{ payload: string; at: number }>({
    payload: '',
    at: 0,
  });

  const [cameraActive, setCameraActive] = useState(true);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [cameraError, setCameraError] = useState<string>('');
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraRetryNonce, setCameraRetryNonce] = useState(0);
  const [feedback, setFeedback] = useState<ScanFeedback | null>(null);
  const [undoToast, setUndoToast] = useState<{
    key: number;
    recordId: string;
    member: Member;
    sessionId: string;
    sessionName: string;
    sessionDate: string;
    sessionEventType: Session['eventType'];
    method: CheckInMethod;
  } | null>(null);
  const [undoActionPending, setUndoActionPending] = useState(false);
  const [cameraBurst, setCameraBurst] = useState<{
    key: number;
    status: 'success' | 'duplicate' | 'unknown';
    title: string;
    subtitle: string;
  } | null>(null);
  const burstTimerRef = useRef<number | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  const [showNewSession, setShowNewSession] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');

  const [showManualSheet, setShowManualSheet] = useState(false);
  const [manualSearch, setManualSearch] = useState('');

  useBackButtonHandler(showManualSheet, () => setShowManualSheet(false));
  useBackButtonHandler(showNewSession, () => setShowNewSession(false));

  const showUndoToastForCheckIn = useCallback(
    (next: {
      recordId: string;
      member: Member;
      sessionId: string;
      sessionName: string;
      sessionDate: string;
      sessionEventType: Session['eventType'];
      method: CheckInMethod;
    }) => {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
      setUndoToast({ ...next, key: Date.now() });
      undoTimerRef.current = window.setTimeout(() => {
        setUndoToast(null);
        undoTimerRef.current = null;
      }, 5000);
    },
    []
  );

  const triggerCameraBurst = useCallback(
    (next: {
      status: 'success' | 'duplicate' | 'unknown';
      title: string;
      subtitle: string;
    }) => {
      if (burstTimerRef.current !== null) {
        window.clearTimeout(burstTimerRef.current);
      }
      setCameraBurst({ ...next, key: Date.now() });
      burstTimerRef.current = window.setTimeout(() => {
        setCameraBurst(null);
        burstTimerRef.current = null;
      }, 1450);
    },
    []
  );

  useEffect(() => {
    if (settings.locationEnabled && liveLocation.status === 'idle') {
      void onRefreshLocation(false);
    }
  }, [liveLocation.status, onRefreshLocation, settings.locationEnabled]);

  useEffect(() => {
    return () => {
      if (burstTimerRef.current !== null) {
        window.clearTimeout(burstTimerRef.current);
      }
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  const sessionRecords = records.filter((r) => r.sessionId === activeSession.id);
  const {
    presentMemberIds,
    presentCount,
    absentCount,
    exemptCount,
  } = computeSessionAttendanceSummary(members, activeSession, records);
  const currentLocationLabel = formatLocationLabel(liveLocation);
  const currentAccuracyLabel = formatAccuracyMeters(liveLocation.accuracy);

  const handleDecodedPayload = useCallback(
    async (rawPayload: string, method: CheckInMethod) => {
      const now = Date.now();
      // Prevent re-firing the exact same QR code while held in frame within 2.4 seconds
      if (
        method === 'qr-camera' &&
        lastDecodedRef.current.payload === rawPayload &&
        now - lastDecodedRef.current.at < 2400
      ) {
        return;
      }
      lastDecodedRef.current = { payload: rawPayload, at: now };

      const matched = parseQrPayload(rawPayload, members);
      const timeLabel = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });

      if (!matched) {
        triggerScanFeedback('unknown', settings);
        triggerCameraBurst({
          status: 'unknown',
          title: 'Unrecognized QR',
          subtitle: 'Not found in roster',
        });
        setFeedback({
          status: 'unknown',
          title: 'Unrecognized QR Code',
          subtitle:
            members.length === 0
              ? 'No members in your roster yet. Add members to generate valid passes.'
              : `No matching member found for this QR code.`,
          timestamp: timeLabel,
        });
        return;
      }

      const result = await onLogAttendance(matched, activeSession.id, method);
      triggerScanFeedback(result.status, settings);

      if (result.status === 'success') {
        const countLabel =
          result.scanCount && result.scanCount > 1
            ? ` (Scan #${result.scanCount})`
            : '';
        const burstSubtitle = result.promotedToOfficial
          ? `Promoted to Official Member!${result.queuedOffline ? ' · Queued Offline' : ''}`
          : result.queuedOffline
            ? `Queued Offline${countLabel} · ${matched.role}`
            : `Checked in${countLabel} · ${matched.role}`;
        const feedbackTitle = result.promotedToOfficial
          ? `${matched.name} promoted to Official Member!`
          : result.queuedOffline
            ? `${matched.name} queued offline${countLabel}`
            : `${matched.name} checked in${countLabel}`;
        const feedbackSubtitle = result.promotedToOfficial
          ? `Completed ${ASPIRANT_TARGET_TAMBIKES}/${ASPIRANT_TARGET_TAMBIKES} Tambikes${result.queuedOffline ? ' · Syncs when online' : ''}`
          : result.queuedOffline
            ? `${matched.role} · Will sync to cloud when connected`
            : matched.role;

        const locLabel = formatLocationLabel(result.record);
        triggerCameraBurst({
          status: 'success',
          title: matched.name,
          subtitle: burstSubtitle,
        });
        setFeedback({
          status: 'success',
          title: feedbackTitle,
          subtitle: feedbackSubtitle,
          timestamp: timeLabel,
          member: matched,
          recordId: result.record.id,
          sessionId: activeSession.id,
          sessionDate: activeSession.date,
          sessionEventType: activeSession.eventType,
          method,
          queuedOffline: result.queuedOffline,
          promotedToOfficial: result.promotedToOfficial,
          locationLabel: locLabel || undefined,
        });
        showUndoToastForCheckIn({
          recordId: result.record.id,
          member: matched,
          sessionId: activeSession.id,
          sessionName: activeSession.name,
          sessionDate: activeSession.date,
          sessionEventType: activeSession.eventType,
          method,
        });
      } else {
        const originalTime = new Date(result.record.checkedInAt).toLocaleTimeString(
          [],
          { hour: '2-digit', minute: '2-digit' }
        );
        const sameDayNote =
          result.duplicateScope === 'day' && result.duplicateSessionName
            ? ` in ${result.duplicateSessionName}`
            : '';
        triggerCameraBurst({
          status: 'duplicate',
          title: matched.name,
          subtitle:
            result.duplicateScope === 'day'
              ? `Already scanned today (${originalTime})`
              : `Already checked in (${originalTime})`,
        });
        setFeedback({
          status: 'duplicate',
          title:
            result.duplicateScope === 'day'
              ? `${matched.name} already scanned today`
              : `${matched.name} already checked in`,
          subtitle: `Logged at ${originalTime}${sameDayNote}`,
          timestamp: timeLabel,
          member: matched,
        });
      }
    },
    [
      activeSession.date,
      activeSession.eventType,
      activeSession.id,
      activeSession.name,
      members,
      onLogAttendance,
      settings,
      showUndoToastForCheckIn,
      triggerCameraBurst,
    ]
  );

  // Manage Android / browser camera stream lifecycle
  useEffect(() => {
    let cancelled = false;

    const stopStream = () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setCameraReady(false);
      setTorchSupported(false);
      setTorchOn(false);
    };

    if (!cameraActive) {
      stopStream();
      return;
    }

    const startCamera = async () => {
      setCameraError('');
      setPermissionDenied(false);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Camera access requires HTTPS or a supported Android device. You can still scan from an image file below.'
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
          setCameraReady(true);
        }

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          setTorchSupported(Boolean(caps.torch));
        }
      } catch (err) {
        if (cancelled) return;
        const errName = err instanceof Error ? err.name : '';
        const message = err instanceof Error ? err.message : '';
        const isDenied =
          errName === 'NotAllowedError' ||
          errName === 'PermissionDeniedError' ||
          message.toLowerCase().includes('permission') ||
          message.toLowerCase().includes('denied');
        if (isDenied) {
          setPermissionDenied(true);
          setCameraError(
            'Camera permission is required to scan QR codes. Tap "Allow Camera Access" below, or enable Camera in your Android App / Chrome permissions.'
          );
        } else {
          setCameraError(
            'Unable to open camera on this device. Ensure no other app is using the camera, or scan from a QR image.'
          );
        }
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [cameraActive, facingMode, cameraRetryNonce]);

  // Continuous QR frame scanning loop (BarcodeDetector on Android Chrome + jsQR fallback)
  useEffect(() => {
    if (!cameraActive || !cameraReady) return;

    let rafId = 0;
    let lastScanTime = 0;
    let isDetecting = false;
    const detector =
      typeof window !== 'undefined' && window.BarcodeDetector
        ? new window.BarcodeDetector({ formats: ['qr_code'] })
        : null;

    const tick = async (timestamp: number) => {
      rafId = requestAnimationFrame(tick);

      if (isDetecting || timestamp - lastScanTime < 120) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;

      lastScanTime = timestamp;
      isDetecting = true;

      try {
        if (detector) {
          const codes = await detector.detect(video);
          if (codes.length > 0 && codes[0].rawValue) {
            await handleDecodedPayload(codes[0].rawValue, 'qr-camera');
            return;
          }
        }

        const canvas = canvasRef.current;
        if (!canvas) return;
        const targetWidth = Math.min(720, video.videoWidth);
        const scale = targetWidth / video.videoWidth;
        const targetHeight = Math.round(video.videoHeight * scale);
        if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
          canvas.width = targetWidth;
          canvas.height = targetHeight;
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;

        ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
        const imgData = ctx.getImageData(0, 0, targetWidth, targetHeight);
        const result = jsQR(imgData.data, targetWidth, targetHeight, {
          inversionAttempts: 'dontInvert',
        });
        if (result?.data) {
          await handleDecodedPayload(result.data, 'qr-camera');
        }
      } catch {
        // Ignore single-frame decode errors
      } finally {
        isDetecting = false;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [cameraActive, cameraReady, handleDecodedPayload]);

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleUploadQrImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const decoded = await decodeQrFromImageFile(file);
    if (!decoded) {
      triggerScanFeedback('unknown', settings);
      setFeedback({
        status: 'unknown',
        title: 'No QR code detected in image',
        subtitle: 'Make sure the QR code is clear, uncropped, and well-lit.',
        timestamp: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
      });
      return;
    }

    await handleDecodedPayload(decoded, 'qr-image');
  };

  const handleCreateSessionSubmit = (e: React.FormEvent) => {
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

  const filteredManualMembers = members.filter((m) => {
    const q = manualSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      m.name.toLowerCase().includes(q) ||
      m.role.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      {/* Event Type + Auto-Filled Date Selector */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2.5 flex-1 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Select Event Type &amp; Date (Unscanned members auto-marked Absent)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* Long Ride Button */}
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

              {/* Tambike Button */}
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

              {/* Auto-filled Date Picker */}
              <div className="relative inline-flex items-center">
                <Calendar className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3 pointer-events-none" />
                <input
                  type="date"
                  aria-label="Session date"
                  value={activeSession.date}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className="min-h-[44px] pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono font-medium focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <button
                type="button"
                onClick={() => setShowNewSession((v) => !v)}
                aria-label="Create custom named session"
                className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Custom</span>
              </button>
            </div>
          </div>

          {/* Live Present / Absent + Jump to Attendance Log */}
          <div className="flex flex-wrap items-center justify-between lg:justify-end gap-x-4 gap-y-3 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-4">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Present</p>
                <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                  {presentCount}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">Absent</p>
                <p className="text-xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                  {absentCount}
                </p>
              </div>
              {exemptCount > 0 && (
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Exempt</p>
                  <p className="text-xl font-bold text-teal-700 dark:text-teal-400 font-mono tabular-nums">
                    {exemptCount}
                  </p>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!isScanOnlyMode && (
                <button
                  type="button"
                  onClick={onGoToLogs}
                  className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <ClipboardList className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
                  <span>Attendance Log</span>
                </button>
              )}
              {!isScanOnlyMode && onToggleScanOnlyMode && (
                <button
                  type="button"
                  onClick={onToggleScanOnlyMode}
                  className="min-h-[44px] px-3.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-teal-400 shrink-0" />
                  <span>Scan-Only</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Active Session & Same-Day Duplicate Scan Rule */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="shrink-0">Active session:</span>
            {(() => {
              const isSavedSession = sessions.some((s) => s.id === activeSession.id);
              const dropdownSessions = isSavedSession
                ? sessions
                : [activeSession, ...sessions];
              return (
                <select
                  aria-label="Switch saved session"
                  value={activeSession.id}
                  onChange={(e) => onSelectSession(e.target.value)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-semibold truncate w-full sm:w-auto min-w-0 max-w-full sm:max-w-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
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
            <span className="font-mono tabular-nums">
              {presentCount} present · {absentCount} absent
              {exemptCount > 0 ? ` · ${exemptCount} exempt` : ''}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="shrink-0 font-medium text-slate-600 dark:text-slate-300">
              Same-day scan:
            </span>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl max-w-full">
              {(
                [
                  { id: 'block-session', label: '1 / Session' },
                  { id: 'block-day', label: '1 / Day' },
                  { id: 'allow', label: 'Allow Duplicates' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeDuplicateScanMode(opt.id)}
                  className={`min-h-[30px] px-2 sm:px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                    settings.duplicateScanMode === opt.id
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Tambike GPS Location Strip */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            <MapPin
              className={`w-4 h-4 shrink-0 mt-0.5 sm:mt-0 ${
                !settings.locationEnabled
                  ? 'text-slate-400'
                  : liveLocation.status === 'ready'
                    ? 'text-teal-700 dark:text-teal-400'
                    : liveLocation.status === 'denied' ||
                        liveLocation.status === 'unavailable'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500'
              }`}
            />
            <div className="min-w-0 flex-1">
              {!settings.locationEnabled ? (
                <span className="text-slate-500 dark:text-slate-400">
                  Tambike GPS location logging is paused
                </span>
              ) : liveLocation.status === 'locating' ? (
                <span className="text-slate-600 dark:text-slate-300">
                  Detecting current Tambike spot via GPS...
                </span>
              ) : liveLocation.status === 'ready' ? (
                <span className="text-slate-700 dark:text-slate-200 font-medium truncate block">
                  Tambike spot: {currentLocationLabel}
                  {currentAccuracyLabel ? (
                    <span className="text-slate-400 dark:text-slate-500 font-mono tabular-nums ml-1.5">
                      {currentAccuracyLabel}
                    </span>
                  ) : null}
                </span>
              ) : liveLocation.status === 'denied' ||
                liveLocation.status === 'unavailable' ? (
                <span className="text-amber-800 dark:text-amber-300">
                  {liveLocation.errorMessage}
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">
                  Ready to capture GPS spot automatically on check-in
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {settings.locationEnabled && (
              <>
                {liveLocation.status === 'ready' &&
                  typeof liveLocation.latitude === 'number' &&
                  typeof liveLocation.longitude === 'number' && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenLocationMap({
                          id: 'live-spot',
                          title: activeSession.name,
                          subtitle: 'Current GPS check-in spot',
                          latitude: liveLocation.latitude!,
                          longitude: liveLocation.longitude!,
                          accuracy: liveLocation.accuracy,
                          locationName: liveLocation.locationName,
                        })
                      }
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      View Map
                    </button>
                  )}
                <button
                  type="button"
                  disabled={liveLocation.status === 'locating'}
                  onClick={() => void onRefreshLocation(true)}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-700 dark:text-slate-200 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      liveLocation.status === 'locating' ? 'animate-spin' : ''
                    }`}
                  />
                  <span>
                    {liveLocation.status === 'denied'
                      ? 'Allow GPS'
                      : 'Refresh GPS'}
                  </span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                const enabling = !settings.locationEnabled;
                onToggleLocation();
                if (enabling) {
                  void onRefreshLocation(true);
                }
              }}
              aria-pressed={settings.locationEnabled}
              className={`min-h-[36px] px-3 rounded-lg font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                settings.locationEnabled
                  ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {settings.locationEnabled ? 'GPS On' : 'GPS Off'}
            </button>
          </div>
        </div>
      </div>

      {showNewSession && (
        <form
          onSubmit={handleCreateSessionSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row gap-3"
        >
          <input
            type="text"
            value={newSessionName}
            onChange={(e) => setNewSessionName(e.target.value)}
            placeholder="Custom ride / session name (e.g. Tagaytay Loop)"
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
              className="min-h-[44px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold whitespace-nowrap cursor-pointer"
            >
              Create Session
            </button>
          </div>
        </form>
      )}

      {members.length === 0 && !isScanOnlyMode && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-sm text-slate-600 dark:text-slate-300">
            Your group roster is currently empty. Add members first so their QR passes can be recognized.
          </div>
          <button
            type="button"
            onClick={onGoToMembers}
            className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Add Group Members
          </button>
        </div>
      )}

      {/* Main 2-column Scanner + Live Feed Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Android Camera Scanner */}
        <div className="lg:col-span-7 space-y-4">
          <div className="relative overflow-hidden rounded-2xl bg-slate-950 border border-slate-800 aspect-[4/4] sm:aspect-[4/3] flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover ${
                facingMode === 'user' ? '-scale-x-100' : ''
              } ${cameraActive && !cameraError ? 'opacity-100' : 'opacity-0'}`}
            />
            <canvas ref={canvasRef} className="hidden" />

            {/* Scanner Reticle Overlay */}
            {cameraActive && !cameraError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8">
                <div
                  className={`relative w-56 h-56 sm:w-64 sm:h-64 transition-transform duration-200 ${
                    cameraBurst?.status === 'success' ? 'scale-[1.04]' : 'scale-100'
                  }`}
                >
                  {(() => {
                    const cornerColor =
                      cameraBurst?.status === 'success'
                        ? 'border-emerald-400'
                        : cameraBurst?.status === 'duplicate'
                          ? 'border-amber-400'
                          : cameraBurst?.status === 'unknown'
                            ? 'border-rose-400'
                            : 'border-teal-400';
                    return (
                      <>
                        <span
                          className={`absolute top-0 left-0 w-9 h-9 border-t-4 border-l-4 rounded-tl-xl transition-colors duration-150 ${cornerColor}`}
                        />
                        <span
                          className={`absolute top-0 right-0 w-9 h-9 border-t-4 border-r-4 rounded-tr-xl transition-colors duration-150 ${cornerColor}`}
                        />
                        <span
                          className={`absolute bottom-0 left-0 w-9 h-9 border-b-4 border-l-4 rounded-bl-xl transition-colors duration-150 ${cornerColor}`}
                        />
                        <span
                          className={`absolute bottom-0 right-0 w-9 h-9 border-b-4 border-r-4 rounded-br-xl transition-colors duration-150 ${cornerColor}`}
                        />
                      </>
                    );
                  })()}

                  {/* Active Laser Sweep Line */}
                  {cameraReady && cameraBurst?.status !== 'success' && (
                    <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 animate-scanner-sweep">
                      <div className="h-0.5 rounded-full bg-gradient-to-r from-transparent via-teal-300 to-transparent shadow-[0_0_12px_rgba(45,212,191,0.8)]" />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Live Scan Success / Feedback Burst Overlay */}
            {cameraBurst && (
              <div
                key={cameraBurst.key}
                className="pointer-events-none absolute inset-0 flex items-center justify-center p-6"
              >
                {cameraBurst.status === 'success' && (
                  <>
                    <div className="absolute inset-0 bg-emerald-500/30 animate-scan-flash" />
                    <div className="absolute w-36 h-36 rounded-full border-4 border-emerald-400 animate-scan-ring" />
                  </>
                )}
                <div
                  className={`relative z-10 max-w-xs w-full rounded-2xl px-4 py-3.5 bg-slate-950/90 backdrop-blur-sm border shadow-2xl flex items-center gap-3 animate-scan-pop ${
                    cameraBurst.status === 'success'
                      ? 'border-emerald-400/70'
                      : cameraBurst.status === 'duplicate'
                        ? 'border-amber-400/70'
                        : 'border-rose-400/70'
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      cameraBurst.status === 'success'
                        ? 'bg-emerald-500 text-slate-950'
                        : cameraBurst.status === 'duplicate'
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-rose-500 text-white'
                    }`}
                  >
                    {cameraBurst.status === 'success' ? (
                      <CheckCircle2 className="w-6 h-6" strokeWidth={2.5} />
                    ) : cameraBurst.status === 'duplicate' ? (
                      <Clock className="w-5 h-5" strokeWidth={2.5} />
                    ) : (
                      <AlertCircle className="w-5 h-5" strokeWidth={2.5} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 text-left">
                    <p className="text-sm font-bold text-white truncate">
                      {cameraBurst.title}
                    </p>
                    <p
                      className={`text-xs font-medium truncate ${
                        cameraBurst.status === 'success'
                          ? 'text-emerald-300'
                          : cameraBurst.status === 'duplicate'
                            ? 'text-amber-300'
                            : 'text-rose-300'
                      }`}
                    >
                      {cameraBurst.subtitle}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Paused or Error Overlay */}
            {(!cameraActive || cameraError) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-950/90">
                <div className="w-12 h-12 rounded-2xl bg-slate-800 flex items-center justify-center text-slate-300 mb-3">
                  <CameraOff className="w-6 h-6" />
                </div>
                <p className="text-sm font-semibold text-white">
                  {permissionDenied
                    ? 'Camera Permission Required'
                    : cameraError
                      ? 'Camera Unavailable'
                      : 'Scanner Paused'}
                </p>
                <p className="mt-1.5 text-xs text-slate-400 max-w-xs leading-relaxed">
                  {cameraError || 'Tap Resume Camera below to scan member QR passes.'}
                </p>
                {cameraError && (
                  <button
                    type="button"
                    onClick={() => {
                      setCameraActive(true);
                      setCameraRetryNonce((n) => n + 1);
                    }}
                    className="mt-4 min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>
                      {permissionDenied ? 'Allow Camera Access' : 'Retry Camera'}
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Top-left prompt inside viewfinder */}
            {cameraActive && cameraReady && !cameraError && (
              <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none">
                <span className="px-3 py-1.5 rounded-lg bg-black/55 backdrop-blur-xs text-white text-xs font-medium">
                  Align QR pass inside frame
                </span>
              </div>
            )}

            {/* Bottom Thumb Controls inside Viewfinder */}
            <div className="absolute bottom-3 inset-x-2.5 sm:inset-x-3 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setCameraActive((prev) => !prev)}
                className="min-h-[42px] sm:min-h-[44px] px-3 sm:px-4 rounded-xl bg-black/65 hover:bg-black/80 backdrop-blur-xs text-white text-xs font-semibold inline-flex items-center gap-1.5 sm:gap-2 cursor-pointer"
              >
                {cameraActive ? (
                  <>
                    <CameraOff className="w-4 h-4 shrink-0" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Camera className="w-4 h-4 shrink-0" />
                    <span>Resume Camera</span>
                  </>
                )}
              </button>

              <div className="flex items-center gap-1.5 sm:gap-2">
                {torchSupported && cameraActive && (
                  <button
                    type="button"
                    onClick={handleToggleTorch}
                    aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                    className={`min-h-[42px] min-w-[42px] sm:min-h-[44px] sm:min-w-[44px] px-2.5 sm:px-3 rounded-xl backdrop-blur-xs text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      torchOn
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-black/65 hover:bg-black/80 text-white'
                    }`}
                  >
                    <Flashlight className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">Light</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                  }
                  aria-label="Switch front or rear camera"
                  className="min-h-[42px] min-w-[42px] sm:min-h-[44px] sm:min-w-[44px] px-2.5 sm:px-3 rounded-xl bg-black/65 hover:bg-black/80 backdrop-blur-xs text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Flip</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const enabling = !settings.soundEnabled;
                    onToggleSound();
                    if (enabling) {
                      playSuccessPreviewChime();
                    }
                  }}
                  aria-pressed={settings.soundEnabled}
                  aria-label={settings.soundEnabled ? 'Mute scan sound feedback' : 'Enable scan sound feedback'}
                  className={`min-h-[42px] sm:min-h-[44px] px-2.5 sm:px-3 rounded-xl backdrop-blur-xs text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    settings.soundEnabled
                      ? 'bg-emerald-600/90 hover:bg-emerald-600 text-white'
                      : 'bg-black/65 hover:bg-black/80 text-slate-300'
                  }`}
                >
                  {settings.soundEnabled ? (
                    <>
                      <Volume2 className="w-4 h-4 shrink-0" />
                      <span>Sound On</span>
                    </>
                  ) : (
                    <>
                      <VolumeX className="w-4 h-4 shrink-0" />
                      <span>Muted</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Secondary Scan Actions (Image Upload & Manual Check-In) */}
          <div className="grid grid-cols-2 gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleUploadQrImage}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[48px] px-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <ImageUp className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <span className="truncate">Scan QR Image</span>
            </button>

            <button
              type="button"
              onClick={() => setShowManualSheet(true)}
              className="min-h-[48px] px-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <UserCheck className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <span className="truncate">Manual Check-In</span>
            </button>
          </div>

          {/* Offline Scan Queue Bar */}
          {pendingScansCount > 0 && (
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <CloudUpload className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-amber-950 dark:text-amber-100 font-mono tabular-nums">
                    {pendingScansCount} scan{pendingScansCount === 1 ? '' : 's'} queued offline
                  </p>
                  <p className="text-[11px] text-amber-800 dark:text-amber-200 leading-snug">
                    {queueSyncError
                      ? queueSyncError
                      : isOnline
                        ? 'Connection detected — tap Sync Now if auto-sync has not finished.'
                        : 'Saved safely on this device. Will sync automatically when signal returns.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={!isOnline || isFlushingQueue}
                onClick={() => onFlushPendingScans()}
                className="min-h-[40px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isFlushingQueue ? 'animate-spin' : ''}`} />
                <span>{isFlushingQueue ? 'Syncing...' : 'Sync Now'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Right: Latest Scan Result + Recent Activity */}
        <div className="lg:col-span-5 space-y-4">
          {feedback && (
            <div
              key={`${feedback.status}-${feedback.title}-${cameraBurst?.key ?? ''}`}
              role="status"
              aria-live="polite"
              className={`rounded-2xl p-4 border flex items-start gap-3 animate-scan-pop ${
                feedback.status === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100'
                  : feedback.status === 'duplicate'
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-950 dark:text-amber-100'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-950 dark:text-rose-100'
              }`}
            >
              <div className="mt-0.5 shrink-0">
                {feedback.status === 'success' && (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                )}
                {feedback.status === 'duplicate' && (
                  <Clock className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                )}
                {feedback.status === 'unknown' && (
                  <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-bold truncate">{feedback.title}</p>
                  <span className="text-xs font-mono tabular-nums opacity-75 shrink-0">
                    {feedback.timestamp}
                  </span>
                </div>
                <p className="text-xs mt-0.5 opacity-85">{feedback.subtitle}</p>
                {feedback.locationLabel && (
                  <p className="text-[11px] mt-1 opacity-80 inline-flex items-center gap-1 truncate max-w-full">
                    <MapPin className="w-3 h-3 shrink-0" />
                    <span className="truncate">{feedback.locationLabel}</span>
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Recent Check-Ins
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {sessionRecords.length} logged
              </span>
            </div>

            {sessionRecords.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                  No scans recorded for this session yet.
                </p>
                <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                  Point the camera at a member&apos;s QR pass to log attendance automatically.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
                {sessionRecords.slice(0, 20).map((rec) => {
                  const recLocLabel = formatLocationLabel(rec);
                  const hasRecCoords =
                    typeof rec.latitude === 'number' &&
                    typeof rec.longitude === 'number';
                  return (
                    <li
                      key={rec.id}
                      className="px-4 py-3 min-h-[56px] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {rec.memberName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                          {rec.method === 'qr-camera'
                            ? 'Camera QR'
                            : rec.method === 'qr-image'
                              ? 'Image QR'
                              : 'Manual'}
                          {rec.pendingOffline
                            ? ' · Queued offline'
                            : rec.loggedByEmail
                              ? ` · ${rec.loggedByEmail}`
                              : ''}
                        </p>
                        {recLocLabel && (
                          hasRecCoords ? (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenLocationMap({
                                  id: rec.id,
                                  title: rec.memberName,
                                  subtitle: `${activeSession.name} · Check-in spot`,
                                  latitude: rec.latitude!,
                                  longitude: rec.longitude!,
                                  accuracy: rec.locationAccuracy,
                                  locationName: rec.locationName,
                                })
                              }
                              className="mt-0.5 text-[11px] text-teal-700 dark:text-teal-400 hover:underline inline-flex items-center gap-1 max-w-full cursor-pointer"
                            >
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span className="truncate">{recLocLabel}</span>
                            </button>
                          ) : (
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1 truncate max-w-full">
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span className="truncate">{recLocLabel}</span>
                            </p>
                          )
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-xs font-mono tabular-nums font-medium ${
                            rec.pendingOffline
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {new Date(rec.checkedInAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        <button
                          type="button"
                          onClick={() => onRemoveRecord(rec.id)}
                          aria-label={`Remove check-in for ${rec.memberName}`}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Manual Check-In Bottom Sheet / Modal */}
      {showManualSheet && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setShowManualSheet(false)}
        >
          <div
            className="w-full sm:max-w-md max-h-[85vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 sm:hidden" />
            <div className="px-5 pt-4 pb-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Manual Check-In
              </h3>
              <button
                type="button"
                onClick={() => setShowManualSheet(false)}
                aria-label="Close manual check-in"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100 dark:border-slate-800">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={manualSearch}
                  onChange={(e) => setManualSearch(e.target.value)}
                  placeholder="Search member name or role..."
                  className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            </div>

            <div className="overflow-y-auto flex-1 divide-y divide-slate-100 dark:divide-slate-800">
              {filteredManualMembers.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No matching members found.
                </div>
              ) : (
                filteredManualMembers.map((member) => {
                  const isPresent = presentMemberIds.has(member.id);
                  return (
                    <div
                      key={member.id}
                      className="px-5 py-3 min-h-[60px] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {member.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {member.role}
                          {isAspirantRole(member.role) && (
                            <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
                              {' '}
                              ·{' '}
                              {Math.min(
                                getAspirantTambikeCount(
                                  member.id,
                                  [...sessions, activeSession],
                                  records
                                ),
                                ASPIRANT_TARGET_TAMBIKES
                              )}
                              /{ASPIRANT_TARGET_TAMBIKES} Tambikes
                            </span>
                          )}
                        </p>
                      </div>
                      {isPresent && settings.duplicateScanMode !== 'allow' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Present</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await onLogAttendance(
                              member,
                              activeSession.id,
                              'manual'
                            );
                            triggerScanFeedback(res.status, settings);
                            const countSuffix =
                              res.scanCount && res.scanCount > 1
                                ? ` (Scan #${res.scanCount})`
                                : '';
                            setFeedback({
                              status: res.status === 'duplicate' ? 'duplicate' : 'success',
                              title:
                                res.status === 'duplicate'
                                  ? res.duplicateScope === 'day'
                                    ? `${member.name} already scanned today`
                                    : `${member.name} already checked in`
                                  : res.promotedToOfficial
                                    ? `${member.name} promoted to Official Member!`
                                    : res.queuedOffline
                                      ? `${member.name} queued offline${countSuffix}`
                                      : `${member.name} checked in${countSuffix}`,
                              subtitle:
                                res.promotedToOfficial
                                  ? `Completed ${ASPIRANT_TARGET_TAMBIKES}/${ASPIRANT_TARGET_TAMBIKES} Tambikes`
                                  : res.queuedOffline
                                    ? `${member.role} · Will sync to cloud when connected`
                                    : member.role,
                              timestamp: new Date().toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              }),
                              member,
                              recordId: res.status === 'success' ? res.record.id : undefined,
                              sessionId: activeSession.id,
                              sessionDate: activeSession.date,
                              sessionEventType: activeSession.eventType,
                              method: 'manual',
                              queuedOffline: res.queuedOffline,
                              promotedToOfficial: res.promotedToOfficial,
                              locationLabel:
                                formatLocationLabel(res.record) || undefined,
                            });
                            if (res.status === 'success') {
                              showUndoToastForCheckIn({
                                recordId: res.record.id,
                                member,
                                sessionId: activeSession.id,
                                sessionName: activeSession.name,
                                sessionDate: activeSession.date,
                                sessionEventType: activeSession.eventType,
                                method: 'manual',
                              });
                            }
                          }}
                          className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {isPresent ? 'Log Again' : 'Check In'}
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5-Second Scan Undo Toast & Quick Event Switch */}
      {undoToast && (
        <div
          key={undoToast.key}
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 inset-x-3 sm:left-auto sm:right-6 sm:w-[440px] z-50 rounded-2xl bg-slate-950 text-white border border-slate-800 shadow-2xl p-3.5 space-y-2.5 animate-scan-pop"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-emerald-400 truncate">
                Checked in {undoToast.member.name}
              </p>
              <p className="text-[11px] text-slate-300 truncate">
                {undoToast.sessionName}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (undoTimerRef.current !== null) {
                  window.clearTimeout(undoTimerRef.current);
                  undoTimerRef.current = null;
                }
                setUndoToast(null);
              }}
              aria-label="Dismiss undo notice"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={undoActionPending}
              onClick={async () => {
                setUndoActionPending(true);
                try {
                  await onRemoveRecord(undoToast.recordId);
                  setFeedback({
                    status: 'duplicate',
                    title: `Check-in undone for ${undoToast.member.name}`,
                    subtitle: `Removed from ${undoToast.sessionName}`,
                    timestamp: new Date().toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    }),
                    member: undoToast.member,
                  });
                  setUndoToast(null);
                } finally {
                  setUndoActionPending(false);
                }
              }}
              className="min-h-[40px] px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Undo</span>
            </button>

            {(undoToast.sessionEventType === 'tambike' ||
              undoToast.sessionEventType === 'long-ride') && (
              <button
                type="button"
                disabled={undoActionPending}
                onClick={async () => {
                  const targetType =
                    undoToast.sessionEventType === 'tambike'
                      ? 'long-ride'
                      : 'tambike';
                  const targetLabel =
                    targetType === 'long-ride' ? 'Long Ride' : 'Tambike';
                  setUndoActionPending(true);
                  try {
                    const switched = await onSwitchAttendanceEvent({
                      recordId: undoToast.recordId,
                      member: undoToast.member,
                      toEventType: targetType,
                      date: undoToast.sessionDate,
                      method: undoToast.method,
                    });
                    if (switched) {
                      setFeedback({
                        status: switched.status === 'duplicate' ? 'duplicate' : 'success',
                        title: `Switched ${undoToast.member.name} to ${targetLabel}`,
                        subtitle: `${undoToast.member.role} · ${undoToast.sessionDate}`,
                        timestamp: new Date().toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        }),
                        member: undoToast.member,
                        recordId: switched.record.id,
                      });
                    }
                    setUndoToast(null);
                  } finally {
                    setUndoActionPending(false);
                  }
                }}
                className="flex-1 min-h-[40px] px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Switch to{' '}
                  {undoToast.sessionEventType === 'tambike'
                    ? 'Long Ride'
                    : 'Tambike'}
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
