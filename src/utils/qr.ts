import JSZip from 'jszip';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import type { Member } from '../types/attendance';

interface PassCheckQrPayload {
  app: 'passcheck';
  id: string;
  code: string;
}

export function encodeMemberQrPayload(member: Member): string {
  const payload: PassCheckQrPayload = {
    app: 'passcheck',
    id: member.id,
    code: member.code,
  };
  return JSON.stringify(payload);
}

export function parseQrPayload(raw: string, members: Member[]): Member | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const parsed = JSON.parse(trimmed) as Partial<PassCheckQrPayload>;
    if (parsed && parsed.app === 'passcheck') {
      const byId = parsed.id ? members.find((m) => m.id === parsed.id) : undefined;
      if (byId) return byId;
      const byCode = parsed.code
        ? members.find((m) => m.code.toLowerCase() === String(parsed.code).toLowerCase())
        : undefined;
      if (byCode) return byCode;
    }
  } catch {
    // Fallback to plain code/ID matching below
  }

  const normalized = trimmed.toLowerCase();
  return (
    members.find(
      (m) => m.id.toLowerCase() === normalized || m.code.toLowerCase() === normalized
    ) ?? null
  );
}

export async function renderQrDataUrl(payload: string, size = 400): Promise<string> {
  return QRCode.toDataURL(payload, {
    width: size,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const test = `${current} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines.slice(0, 2);
}

export async function renderPassCardPngDataUrl(
  member: Member,
  groupName: string
): Promise<string> {
  const width = 900;
  const height = 1140;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to create canvas context');

  // Outer crisp background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  // Top deep teal header banner
  ctx.fillStyle = '#0F766E';
  ctx.fillRect(0, 0, width, 164);

  // Group name & pass label
  ctx.fillStyle = '#99F6E4';
  ctx.font = '600 24px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ATTENDANCE PASS', width / 2, 62);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 40px "Plus Jakarta Sans", system-ui, sans-serif';
  const safeGroup = (groupName.trim() || 'Group Roster').slice(0, 34);
  ctx.fillText(safeGroup, width / 2, 118);

  // Subtle card border
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, width - 4, height - 4);

  // QR Code canvas
  const qrSize = 560;
  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, encodeMemberQrPayload(member), {
    width: qrSize,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });

  const qrX = (width - qrSize) / 2;
  const qrY = 216;

  // Crisp QR frame
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(qrX - 18, qrY - 18, qrSize + 36, qrSize + 36);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.strokeRect(qrX - 18, qrY - 18, qrSize + 36, qrSize + 36);
  ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

  // Member name
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 48px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  const nameLines = wrapLines(ctx, member.name, width - 120);
  const nameStartY = 865;
  nameLines.forEach((line, idx) => {
    ctx.fillText(line, width / 2, nameStartY + idx * 54);
  });

  // Member role metadata
  const metaY = nameStartY + nameLines.length * 54 + 14;
  ctx.fillStyle = '#475569';
  ctx.font = '500 30px "DM Sans", system-ui, sans-serif';
  const roleLabel = member.role.trim() || 'Member';
  ctx.fillText(roleLabel, width / 2, metaY);

  // Footer divider + instruction
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(80, 1044);
  ctx.lineTo(width - 80, 1044);
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = '500 24px "DM Sans", system-ui, sans-serif';
  ctx.fillText('Present this QR code to the scanner for check-in', width / 2, 1094);

  return canvas.toDataURL('image/png');
}

export function sanitizeFilename(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'pass';
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function dataUrlToFile(dataUrl: string, filename: string): Promise<File> {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return new File([blob], filename, { type: 'image/png' });
}

export async function downloadAllPassesZip(
  members: Member[],
  groupName: string
): Promise<void> {
  const zip = new JSZip();
  const folder = zip.folder(`${sanitizeFilename(groupName)}-qr-passes`) ?? zip;

  const usedNames = new Map<string, number>();

  for (const member of members) {
    const dataUrl = await renderPassCardPngDataUrl(member, groupName);
    const base64 = dataUrl.split(',')[1];
    const baseSlug = sanitizeFilename(member.name);
    const count = (usedNames.get(baseSlug) ?? 0) + 1;
    usedNames.set(baseSlug, count);
    const fileName = count === 1 ? `${baseSlug}.png` : `${baseSlug}-${count}.png`;
    folder.file(fileName, base64, { base64: true });
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${sanitizeFilename(groupName || 'group')}-qr-passes.zip`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

export async function decodeQrFromImageFile(file: File): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  try {
    // Try native BarcodeDetector first if available on Android Chrome
    if (typeof window !== 'undefined' && window.BarcodeDetector) {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const results = await detector.detect(bitmap);
        if (results.length > 0 && results[0].rawValue) {
          return results[0].rawValue;
        }
      } catch {
        // Fallback to jsQR
      }
    }

    const maxDim = 1200;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(bitmap, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    const decoded = jsQR(imageData.data, width, height, {
      inversionAttempts: 'attemptBoth',
    });
    return decoded?.data ?? null;
  } finally {
    bitmap.close();
  }
}
