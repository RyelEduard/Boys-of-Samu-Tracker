import JSZip from 'jszip';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import type { Member } from '../types/attendance';

const BOS_LOGO_URL = '/assets/aistudio/received_2287619761786372_cf68ca57.jpeg';
let cachedLogoPromise: Promise<HTMLImageElement | null> | null = null;

function loadBosLogoImage(): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  if (cachedLogoPromise) return cachedLogoPromise;

  cachedLogoPromise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = BOS_LOGO_URL;
  });

  return cachedLogoPromise;
}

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

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function isInsideFinderEye(row: number, col: number, count: number): boolean {
  const topLeft = row < 7 && col < 7;
  const topRight = row < 7 && col >= count - 7;
  const bottomLeft = row >= count - 7 && col < 7;
  return topLeft || topRight || bottomLeft;
}

function drawFinderEye(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  cellSize: number
) {
  const eyeSize = cellSize * 7;
  const outerRadius = cellSize * 1.65;
  const innerGapInset = cellSize;
  const innerGapSize = cellSize * 5;
  const innerGapRadius = cellSize * 1.1;
  const coreInset = cellSize * 2;
  const coreSize = cellSize * 3;
  const coreRadius = cellSize * 0.75;

  // Outer obsidian frame
  ctx.fillStyle = '#0B0D10';
  drawRoundedRectPath(ctx, startX, startY, eyeSize, eyeSize, outerRadius);
  ctx.fill();

  // Crisp white separator ring
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRectPath(
    ctx,
    startX + innerGapInset,
    startY + innerGapInset,
    innerGapSize,
    innerGapSize,
    innerGapRadius
  );
  ctx.fill();

  // BOS Racing Red center eye
  ctx.fillStyle = '#C8102E';
  drawRoundedRectPath(
    ctx,
    startX + coreInset,
    startY + coreInset,
    coreSize,
    coreSize,
    coreRadius
  );
  ctx.fill();
}

async function drawStyledQrToCanvas(
  canvas: HTMLCanvasElement,
  payload: string,
  size: number,
  includeCenterBadge = true
): Promise<void> {
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const qr = QRCode.create(payload, { errorCorrectionLevel: 'H' });
  const moduleCount = qr.modules.size;
  const quietModules = 2.5;
  const totalModules = moduleCount + quietModules * 2;
  const cellSize = size / totalModules;
  const origin = quietModules * cellSize;

  // Pure white quiet zone & card base for fast outdoor camera detection
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);

  const logoImg = includeCenterBadge ? await loadBosLogoImage() : null;

  // Keep center emblem compact (~18% width) so error correction 'H' (30%) stays rock solid
  const badgeW = includeCenterBadge ? size * 0.21 : 0;
  const badgeH = includeCenterBadge ? size * 0.135 : 0;
  const badgeX = (size - badgeW) / 2;
  const badgeY = (size - badgeH) / 2;
  const cutoutPad = cellSize * 0.55;

  // Draw rounded data modules
  ctx.fillStyle = '#0F172A';
  const dotInset = cellSize * 0.08;
  const dotSize = cellSize - dotInset * 2;
  const dotRadius = dotSize * 0.34;

  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (isInsideFinderEye(row, col, moduleCount)) continue;
      if (!qr.modules.get(row, col)) continue;

      const x = origin + col * cellSize;
      const y = origin + row * cellSize;

      if (
        includeCenterBadge &&
        x + cellSize > badgeX - cutoutPad &&
        x < badgeX + badgeW + cutoutPad &&
        y + cellSize > badgeY - cutoutPad &&
        y < badgeY + badgeH + cutoutPad
      ) {
        continue;
      }

      drawRoundedRectPath(
        ctx,
        x + dotInset,
        y + dotInset,
        dotSize,
        dotSize,
        dotRadius
      );
      ctx.fill();
    }
  }

  // Draw the 3 custom BOS corner finder eyes
  drawFinderEye(ctx, origin, origin, cellSize);
  drawFinderEye(ctx, origin + (moduleCount - 7) * cellSize, origin, cellSize);
  drawFinderEye(ctx, origin, origin + (moduleCount - 7) * cellSize, cellSize);

  // Draw framed BOS emblem badge in the center
  if (includeCenterBadge) {
    const pad = Math.max(3, size * 0.012);
    ctx.fillStyle = '#FFFFFF';
    drawRoundedRectPath(
      ctx,
      badgeX - pad,
      badgeY - pad,
      badgeW + pad * 2,
      badgeH + pad * 2,
      Math.max(6, size * 0.025)
    );
    ctx.fill();

    ctx.fillStyle = '#000000';
    drawRoundedRectPath(
      ctx,
      badgeX,
      badgeY,
      badgeW,
      badgeH,
      Math.max(4, size * 0.018)
    );
    ctx.fill();

    ctx.strokeStyle = '#C8102E';
    ctx.lineWidth = Math.max(1.5, size * 0.005);
    drawRoundedRectPath(
      ctx,
      badgeX,
      badgeY,
      badgeW,
      badgeH,
      Math.max(4, size * 0.018)
    );
    ctx.stroke();

    if (logoImg) {
      ctx.save();
      drawRoundedRectPath(
        ctx,
        badgeX + 2,
        badgeY + 2,
        badgeW - 4,
        badgeH - 4,
        Math.max(3, size * 0.014)
      );
      ctx.clip();
      const innerPad = Math.max(2, size * 0.006);
      const targetW = badgeW - innerPad * 2;
      const targetH = badgeH - innerPad * 2;
      const imgAspect = logoImg.width / Math.max(1, logoImg.height);
      const boxAspect = targetW / Math.max(1, targetH);
      let drawW = targetW;
      let drawH = targetH;
      if (imgAspect > boxAspect) {
        drawH = targetW / imgAspect;
      } else {
        drawW = targetH * imgAspect;
      }
      ctx.drawImage(
        logoImg,
        badgeX + (badgeW - drawW) / 2,
        badgeY + (badgeH - drawH) / 2,
        drawW,
        drawH
      );
      ctx.restore();
    } else {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 ${Math.round(badgeH * 0.52)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('BOS', size / 2, size / 2);
      ctx.textBaseline = 'alphabetic';
    }
  }
}

export async function renderQrDataUrl(payload: string, size = 400): Promise<string> {
  const canvas = document.createElement('canvas');
  await drawStyledQrToCanvas(canvas, payload, size, size >= 160);
  return canvas.toDataURL('image/png');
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

function drawCheckeredStripe(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  squareSize: number
) {
  const cols = Math.ceil(width / squareSize);
  const rows = Math.ceil(height / squareSize);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#FFFFFF' : '#111827';
      ctx.fillRect(
        x + c * squareSize,
        y + r * squareSize,
        squareSize,
        squareSize
      );
    }
  }
  ctx.restore();
}

export async function renderPassCardPngDataUrl(
  member: Member,
  groupName: string
): Promise<string> {
  const width = 900;
  const height = 1180;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to create canvas context');

  const logoImg = await loadBosLogoImage();

  // Crisp light card body
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, width, height);

  // Obsidian BOS Header Banner
  const headerH = 228;
  ctx.fillStyle = '#0B0D10';
  ctx.fillRect(0, 0, width, headerH);

  // Subtle checkered racing flag side strips on header
  drawCheckeredStripe(ctx, 0, 0, 24, headerH, 12);
  drawCheckeredStripe(ctx, width - 24, 0, 24, headerH, 12);

  // Crimson racing stripe separating header from pass card
  ctx.fillStyle = '#C8102E';
  ctx.fillRect(0, headerH - 10, width, 10);

  if (logoImg) {
    const maxW = 248;
    const maxH = 128;
    const aspect = logoImg.width / Math.max(1, logoImg.height);
    let drawW = maxW;
    let drawH = maxW / aspect;
    if (drawH > maxH) {
      drawH = maxH;
      drawW = maxH * aspect;
    }
    ctx.drawImage(logoImg, (width - drawW) / 2, 18, drawW, drawH);
  } else {
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 54px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BOYS OF SAMU', width / 2, 108);
  }

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '700 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  const safeGroup = (groupName.trim() || 'Boys of Samu').toUpperCase().slice(0, 34);
  ctx.fillText(`${safeGroup} · RIDER PASS`, width / 2, 188);

  // Outer card border
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, width - 4, height - 4);

  // Custom styled QR canvas
  const qrSize = 550;
  const qrCanvas = document.createElement('canvas');
  await drawStyledQrToCanvas(
    qrCanvas,
    encodeMemberQrPayload(member),
    qrSize,
    true
  );

  const qrX = (width - qrSize) / 2;
  const qrY = 274;

  // White QR container with motorsport corner brackets
  const pad = 22;
  ctx.fillStyle = '#FFFFFF';
  drawRoundedRectPath(
    ctx,
    qrX - pad,
    qrY - pad,
    qrSize + pad * 2,
    qrSize + pad * 2,
    24
  );
  ctx.fill();

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  drawRoundedRectPath(
    ctx,
    qrX - pad,
    qrY - pad,
    qrSize + pad * 2,
    qrSize + pad * 2,
    24
  );
  ctx.stroke();

  // Crimson corner accents on QR container
  const bx1 = qrX - pad;
  const by1 = qrY - pad;
  const bx2 = qrX + qrSize + pad;
  const by2 = qrY + qrSize + pad;
  const bLen = 36;
  ctx.strokeStyle = '#C8102E';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  // Top-left
  ctx.moveTo(bx1, by1 + bLen);
  ctx.lineTo(bx1, by1 + 10);
  ctx.lineTo(bx1 + bLen, by1);
  // Top-right
  ctx.moveTo(bx2 - bLen, by1);
  ctx.lineTo(bx2 - 10, by1);
  ctx.lineTo(bx2, by1 + bLen);
  // Bottom-left
  ctx.moveTo(bx1, by2 - bLen);
  ctx.lineTo(bx1, by2 - 10);
  ctx.lineTo(bx1 + bLen, by2);
  // Bottom-right
  ctx.moveTo(bx2 - bLen, by2);
  ctx.lineTo(bx2 - 10, by2);
  ctx.lineTo(bx2, by2 - bLen);
  ctx.stroke();

  ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

  // Member name
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 46px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  const nameLines = wrapLines(ctx, member.name, width - 120);
  const nameStartY = 910;
  nameLines.forEach((line, idx) => {
    ctx.fillText(line, width / 2, nameStartY + idx * 52);
  });

  // Member role & short pass code
  const metaY = nameStartY + nameLines.length * 52 + 16;
  ctx.fillStyle = '#C8102E';
  ctx.font = '700 28px "DM Sans", system-ui, sans-serif';
  const roleLabel = (member.role.trim() || 'Official Member').toUpperCase();
  ctx.fillText(roleLabel, width / 2, metaY);

  // Footer rule & slogan
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(80, 1094);
  ctx.lineTo(width - 80, 1094);
  ctx.stroke();

  ctx.fillStyle = '#475569';
  ctx.font = '600 21px "DM Sans", system-ui, sans-serif';
  ctx.fillText(
    'MY MOTORCYCLE, MY RULES. · PRESENT QR CODE TO SCANNER',
    width / 2,
    1140
  );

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
  link.download = `${sanitizeFilename(groupName || 'boys-of-samu')}-qr-passes.zip`;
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
