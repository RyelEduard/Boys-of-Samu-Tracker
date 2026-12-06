import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  Bike,
  Calendar,
  Camera,
  CameraOff,
  CheckCircle2,
  ClipboardList,
  Clock,
  Coffee,
  Flashlight,
  ImageUp,
  Plus,
  RefreshCw,
  Search,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  AttendanceRecord,
  CheckInMethod,
  DuplicateScanMode,
  Member,
  ScanFeedback,
  Session,
} from '../types/attendance';
import { triggerScanFeedback } from '../utils/feedback';
import { decodeQrFromImageFile, parseQrPayload } from '../utils/qr';

interface ScannerViewProps {
  members: Member[];
  sessions: Session[];
  activeSession: Session;
  records: AttendanceRecord[];
  settings: AppSettings;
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
  }>;
  onChangeDuplicateScanMode: (mode: DuplicateScanMode) => void;
  onRemoveRecord: (recordId: string) => void;
  onToggleSound: () => void;
  onGoToMembers: () => void;
  onGoToLogs: () => void;
}

export const ScannerView: React.FC<ScannerViewProps> = ({
  members,
  sessions,
  activeSession,
  records,
  settings,
  onSelectSession,
  onSelectEventSession,
  onCreateSession,
  onLogAttendance,
  onChangeDuplicateScanMode,
  onRemoveRecord,
  onToggleSound,
  onGoToMembers,
  onGoToLogs,
}) => {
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

  const [showNewSession, setShowNewSession] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');

  const [showManualSheet, setShowManualSheet] = useState(false);
  const [manualSearch, setManualSearch] = useState('');

  const sessionRecords = records.filter((r) => r.sessionId === activeSession.id);
  const presentMemberIds = new Set(sessionRecords.map((r) => r.memberId));
  const absentCount = Math.max(0, members.length - presentMemberIds.size);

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
        setFeedback({
          status: 'success',
          title: `${matched.name} checked in${countLabel}`,
          subtitle: matched.role,
          timestamp: timeLabel,
          member: matched,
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
    [activeSession.id, members, onLogAttendance, settings]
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
    <div className="space-y-5">
      {/* Event Type + Auto-Filled Date Selector */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2.5 flex-1">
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
          <div className="flex items-center justify-between lg:justify-end gap-5 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100 dark:border-slate-800">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Present</p>
              <p className="text-xl font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                {presentMemberIds.size}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Absent</p>
              <p className="text-xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
                {absentCount}
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToLogs}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ClipboardList className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <span>Attendance Log</span>
            </button>
          </div>
        </div>

        {/* Active Session & Same-Day Duplicate Scan Rule */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="shrink-0">Active session:</span>
            <select
              aria-label="Switch saved session"
              value={activeSession.id}
              onChange={(e) => onSelectSession(e.target.value)}
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-semibold truncate max-w-full sm:max-w-xs focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <span className="font-mono tabular-nums ml-1">
              {presentMemberIds.size} present · {absentCount} absent
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="shrink-0 font-medium text-slate-600 dark:text-slate-300">
              Same-day scan:
            </span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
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
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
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

      {members.length === 0 && (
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
                <div className="relative w-56 h-56 sm:w-64 sm:h-64">
                  <span className="absolute top-0 left-0 w-9 h-9 border-t-4 border-l-4 border-teal-400 rounded-tl-xl" />
                  <span className="absolute top-0 right-0 w-9 h-9 border-t-4 border-r-4 border-teal-400 rounded-tr-xl" />
                  <span className="absolute bottom-0 left-0 w-9 h-9 border-b-4 border-l-4 border-teal-400 rounded-bl-xl" />
                  <span className="absolute bottom-0 right-0 w-9 h-9 border-b-4 border-r-4 border-teal-400 rounded-br-xl" />
                  <div className="absolute inset-x-3 top-1/2 h-0.5 bg-teal-400/70" />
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
            <div className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setCameraActive((prev) => !prev)}
                className="min-h-[44px] px-4 rounded-xl bg-black/65 hover:bg-black/80 backdrop-blur-xs text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                {cameraActive ? (
                  <>
                    <CameraOff className="w-4 h-4" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Camera className="w-4 h-4" />
                    <span>Resume Camera</span>
                  </>
                )}
              </button>

              <div className="flex items-center gap-2">
                {torchSupported && cameraActive && (
                  <button
                    type="button"
                    onClick={handleToggleTorch}
                    aria-label={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
                    className={`min-h-[44px] min-w-[44px] px-3 rounded-xl backdrop-blur-xs text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      torchOn
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-black/65 hover:bg-black/80 text-white'
                    }`}
                  >
                    <Flashlight className="w-4 h-4" />
                    <span className="hidden sm:inline">Light</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                  }
                  aria-label="Switch front or rear camera"
                  className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-black/65 hover:bg-black/80 backdrop-blur-xs text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span className="hidden sm:inline">Flip</span>
                </button>

                <button
                  type="button"
                  onClick={onToggleSound}
                  aria-label={settings.soundEnabled ? 'Mute scan chime' : 'Enable scan chime'}
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-black/65 hover:bg-black/80 backdrop-blur-xs text-white inline-flex items-center justify-center cursor-pointer"
                >
                  {settings.soundEnabled ? (
                    <Volume2 className="w-4 h-4" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-slate-400" />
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
        </div>

        {/* Right: Latest Scan Result + Recent Activity */}
        <div className="lg:col-span-5 space-y-4">
          {feedback && (
            <div
              role="status"
              aria-live="polite"
              className={`rounded-2xl p-4 border flex items-start gap-3 ${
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
                {sessionRecords.slice(0, 20).map((rec) => (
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
                        {rec.loggedByEmail ? ` · ${rec.loggedByEmail}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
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
                ))}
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
                                  : `${member.name} checked in${countSuffix}`,
                              subtitle: member.role,
                              timestamp: new Date().toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              }),
                              member,
                            });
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
    </div>
  );
};
