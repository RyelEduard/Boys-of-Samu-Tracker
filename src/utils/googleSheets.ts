import type { MemberTambikeSummary } from '../components/TambikeTrackerView';
import { formatEventLabel } from '../store/useAttendanceStore';
import type { AttendanceRecord, Member, Session } from '../types/attendance';
import { formatLocationLabel } from './location';
import { getMemberSessionStatus } from './sessionStats';

export class GoogleTokenExpiredError extends Error {
  constructor(message = 'Your Google session expired. Please sign in again.') {
    super(message);
    this.name = 'GoogleTokenExpiredError';
  }
}

export interface DriveSpreadsheetItem {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface SheetTabInfo {
  sheetId: number;
  title: string;
  index: number;
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheets: SheetTabInfo[];
}

function quoteSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

async function googleFetch<T>(
  url: string,
  accessToken: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  if (res.status === 401) {
    throw new GoogleTokenExpiredError();
  }

  if (!res.ok) {
    let errMsg = `Google API error (${res.status})`;
    try {
      const errJson = (await res.json()) as {
        error?: { message?: string };
      };
      if (errJson?.error?.message) {
        errMsg = errJson.error.message;
      }
    } catch {
      // Ignore parse error
    }
    throw new Error(errMsg);
  }

  return (await res.json()) as T;
}

export async function listUserSpreadsheets(
  accessToken: string,
  searchQuery = ''
): Promise<DriveSpreadsheetItem[]> {
  const escaped = searchQuery.trim().replace(/'/g, "\\'");
  const baseFilter =
    "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false";
  const q = escaped ? `${baseFilter} and name contains '${escaped}'` : baseFilter;

  const params = new URLSearchParams({
    q,
    orderBy: 'modifiedTime desc',
    pageSize: '25',
    fields: 'files(id,name,modifiedTime,webViewLink)',
  });

  const data = await googleFetch<{ files?: DriveSpreadsheetItem[] }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken
  );

  return data.files ?? [];
}

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetMetadata> {
  const params = new URLSearchParams({
    fields:
      'spreadsheetId,properties.title,spreadsheetUrl,sheets.properties(sheetId,title,index)',
  });

  const data = await googleFetch<{
    spreadsheetId: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{
      properties?: { sheetId?: number; title?: string; index?: number };
    }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?${params.toString()}`,
    accessToken
  );

  const sheets: SheetTabInfo[] = (data.sheets ?? []).map((s, idx) => ({
    sheetId: s.properties?.sheetId ?? idx,
    title: s.properties?.title ?? `Tab ${idx + 1}`,
    index: s.properties?.index ?? idx,
  }));

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title ?? 'Untitled Spreadsheet',
    spreadsheetUrl:
      data.spreadsheetUrl ??
      `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}`,
    sheets,
  };
}

export async function readSheetValues(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  cellRange = 'A1:Z500'
): Promise<string[][]> {
  const range = encodeURIComponent(`${quoteSheetTitle(sheetTitle)}!${cellRange}`);
  const data = await googleFetch<{ values?: string[][] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${range}`,
    accessToken
  );
  return data.values ?? [];
}

export async function createAttendanceSpreadsheet(
  accessToken: string,
  title: string,
  initialTabTitle = 'Attendance'
): Promise<SpreadsheetMetadata> {
  const data = await googleFetch<{
    spreadsheetId: string;
    properties?: { title?: string };
    spreadsheetUrl?: string;
    sheets?: Array<{
      properties?: { sheetId?: number; title?: string; index?: number };
    }>;
  }>('https://sheets.googleapis.com/v4/spreadsheets', accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title: title.trim() || 'PassCheck Attendance' },
      sheets: [{ properties: { title: initialTabTitle } }],
    }),
  });

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title ?? title,
    spreadsheetUrl:
      data.spreadsheetUrl ??
      `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}`,
    sheets: (data.sheets ?? []).map((s, idx) => ({
      sheetId: s.properties?.sheetId ?? idx,
      title: s.properties?.title ?? initialTabTitle,
      index: s.properties?.index ?? idx,
    })),
  };
}

export async function ensureSheetTabExists(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string
): Promise<{ created: boolean; metadata: SpreadsheetMetadata }> {
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const exists = meta.sheets.some(
    (s) => s.title.toLowerCase() === tabTitle.trim().toLowerCase()
  );

  if (exists) {
    return { created: false, metadata: meta };
  }

  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: tabTitle.trim().slice(0, 90),
              },
            },
          },
        ],
      }),
    }
  );

  const updated = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  return { created: true, metadata: updated };
}

export async function writeRowsToSheetTab(
  accessToken: string,
  spreadsheetId: string,
  tabTitle: string,
  rows: string[][]
): Promise<SpreadsheetMetadata> {
  const { metadata } = await ensureSheetTabExists(
    accessToken,
    spreadsheetId,
    tabTitle
  );
  const actualTab =
    metadata.sheets.find(
      (s) => s.title.toLowerCase() === tabTitle.trim().toLowerCase()
    )?.title ?? tabTitle;

  const clearRange = encodeURIComponent(`${quoteSheetTitle(actualTab)}!A:Z`);
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${clearRange}:clear`,
    accessToken,
    { method: 'POST', body: JSON.stringify({}) }
  );

  const writeRange = encodeURIComponent(`${quoteSheetTitle(actualTab)}!A1`);
  await googleFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${writeRange}?valueInputOption=USER_ENTERED`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        range: `${quoteSheetTitle(actualTab)}!A1`,
        majorDimension: 'ROWS',
        values: rows,
      }),
    }
  );

  return metadata;
}

export function buildSessionSheetRows(
  members: Member[],
  session: Session,
  records: AttendanceRecord[]
): string[][] {
  const sessionRecords = records.filter((r) => r.sessionId === session.id);
  const recordByMember = new Map(sessionRecords.map((r) => [r.memberId, r]));
  const sessionLocationFallback = formatLocationLabel(session);

  return [
    [
      'Name',
      'Role',
      'Status',
      'Check-In Time',
      'Method',
      'Location',
      'Event Type',
      'Date',
      'Session',
    ],
    ...members.map((m) => {
      const rec = recordByMember.get(m.id);
      const status = getMemberSessionStatus(
        m,
        Boolean(rec),
        session.eventType
      );
      const recLocation = rec
        ? formatLocationLabel(rec) || sessionLocationFallback
        : '';
      return [
        m.name,
        m.role,
        status === 'present'
          ? 'Present'
          : status === 'exempt'
            ? 'Exempt'
            : 'Absent',
        rec
          ? new Date(rec.checkedInAt).toLocaleString()
          : status === 'exempt'
            ? m.tambikeExemptReason || 'Exempt'
            : 'Not scanned',
        rec ? rec.method : '',
        recLocation,
        formatEventLabel(session.eventType),
        session.date,
        session.name,
      ];
    }),
  ];
}

export function buildRosterSheetRows(
  members: Member[],
  groupName: string
): string[][] {
  return [
    ['Name', 'Role', 'Group', 'Created At'],
    ...members.map((m) => [
      m.name,
      m.role,
      groupName,
      new Date(m.createdAt).toLocaleDateString(),
    ]),
  ];
}

export function buildMonthlyTambikeSheetRows(
  summaries: MemberTambikeSummary[],
  monthLabel: string
): string[][] {
  return [
    [
      'Name',
      'Role',
      'Attended',
      'Total Tambikes',
      'Missed Streak',
      'Status',
      'Bypass Reason',
      'Month',
    ],
    ...summaries.map((item) => {
      const status = item.isExempt
        ? 'Bypassed / Exempt'
        : item.currentMissedStreak >= 2
          ? 'Missed 2+ in a row'
          : 'Active';
      return [
        item.member.name,
        item.member.role,
        String(item.monthlyAttended),
        String(item.monthlyTotal),
        String(item.currentMissedStreak),
        status,
        item.isExempt ? item.member.tambikeExemptReason || 'Excused' : '',
        monthLabel,
      ];
    }),
  ];
}

export const APPS_SCRIPT_TEMPLATE = `function getTargetSpreadsheet(spreadsheetId) {
  if (spreadsheetId && String(spreadsheetId).trim()) {
    return SpreadsheetApp.openById(String(spreadsheetId).trim());
  }
  return SpreadsheetApp.getActiveSpreadsheet();
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function buildMetadata(ss) {
  var sheets = ss.getSheets().map(function(s, idx) {
    return { sheetId: s.getSheetId(), title: s.getName(), index: idx };
  });
  return {
    ok: true,
    spreadsheetId: ss.getId(),
    title: ss.getName(),
    spreadsheetUrl: ss.getUrl(),
    sheets: sheets
  };
}

function doGet(e) {
  try {
    var params = (e && e.parameter) || {};
    var ss = getTargetSpreadsheet(params.spreadsheetId);
    if (params.action === 'read') {
      var tab = params.tab ? ss.getSheetByName(params.tab) : ss.getSheets()[0];
      var rows = tab ? tab.getDataRange().getDisplayValues() : [];
      return jsonOut({ ok: true, tab: tab ? tab.getName() : '', rows: rows });
    }
    return jsonOut(buildMetadata(ss));
  } catch (err) {
    return jsonOut({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var ss = getTargetSpreadsheet(body.spreadsheetId);
    var tabTitle = String(body.tabTitle || 'Attendance').trim().slice(0, 90);
    var rows = Array.isArray(body.rows) ? body.rows : [];

    var sheet = ss.getSheetByName(tabTitle);
    if (!sheet) {
      sheet = ss.insertSheet(tabTitle);
    }

    var maxRows = Math.max(sheet.getLastRow(), 1);
    sheet.getRange(1, 1, maxRows, 26).clearContent();

    if (rows.length > 0 && rows[0].length > 0) {
      var cols = rows[0].length;
      sheet.getRange(1, 1, rows.length, cols).setValues(rows);
      sheet.getRange(1, 1, 1, cols).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }

    return jsonOut(buildMetadata(ss));
  } catch (err) {
    return jsonOut({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}`;

export function extractGoogleSheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/i.exec(trimmed);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

export function isValidAppsScriptUrl(url: string): boolean {
  const trimmed = url.trim();
  return /^https:\/\/script\.google\.com\/(?:a\/[^/]+\/)?macros\/s\/[a-zA-Z0-9_-]+\/exec(?:\?.*)?$/i.test(
    trimmed
  );
}

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell);
      currentCell = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

export async function readPublicSheetCsv(
  spreadsheetId: string,
  tabTitle?: string
): Promise<string[][]> {
  const params = new URLSearchParams({ tqx: 'out:csv' });
  if (tabTitle && tabTitle.trim()) {
    params.set('sheet', tabTitle.trim());
  }
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
    spreadsheetId
  )}/gviz/tq?${params.toString()}`;

  const res = await fetch(url);
  const text = await res.text();
  if (!res.ok || /^\s*<!doctype|^\s*<html/i.test(text)) {
    throw new Error(
      'Could not read this Google Sheet directly. Make sure its Share setting is "Anyone with the link can view", or connect an Apps Script Web App URL.'
    );
  }

  return parseCsvRows(text);
}

interface AppsScriptMetadataResponse {
  ok?: boolean;
  error?: string;
  spreadsheetId?: string;
  title?: string;
  spreadsheetUrl?: string;
  sheets?: SheetTabInfo[];
}

export async function fetchAppsScriptInfo(
  scriptUrl: string,
  spreadsheetId?: string
): Promise<SpreadsheetMetadata> {
  const url = new URL(scriptUrl.trim());
  url.searchParams.set('action', 'info');
  if (spreadsheetId) {
    url.searchParams.set('spreadsheetId', spreadsheetId);
  }

  const res = await fetch(url.toString(), { redirect: 'follow' });
  const text = await res.text();
  let data: AppsScriptMetadataResponse;
  try {
    data = JSON.parse(text) as AppsScriptMetadataResponse;
  } catch {
    throw new Error(
      'Apps Script did not return JSON. Make sure you deployed it as a Web App with "Who has access: Anyone" and copied the /exec URL.'
    );
  }

  if (!data.ok || !data.spreadsheetId) {
    throw new Error(data.error || 'Could not access the Google Sheet via Apps Script.');
  }

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.title || 'Linked Google Sheet',
    spreadsheetUrl:
      data.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}`,
    sheets: Array.isArray(data.sheets) ? data.sheets : [],
  };
}

export async function readSheetViaAppsScript(
  scriptUrl: string,
  tabTitle: string,
  spreadsheetId?: string
): Promise<string[][]> {
  const url = new URL(scriptUrl.trim());
  url.searchParams.set('action', 'read');
  if (tabTitle) url.searchParams.set('tab', tabTitle);
  if (spreadsheetId) url.searchParams.set('spreadsheetId', spreadsheetId);

  const res = await fetch(url.toString(), { redirect: 'follow' });
  const text = await res.text();
  let data: { ok?: boolean; error?: string; rows?: string[][] };
  try {
    data = JSON.parse(text) as { ok?: boolean; error?: string; rows?: string[][] };
  } catch {
    throw new Error(
      'Apps Script returned an invalid response. Check that Web App access is set to "Anyone".'
    );
  }

  if (!data.ok) {
    throw new Error(data.error || 'Failed to read rows from the linked Google Sheet.');
  }

  return Array.isArray(data.rows) ? data.rows : [];
}

export async function writeRowsViaAppsScript(
  scriptUrl: string,
  tabTitle: string,
  rows: string[][],
  spreadsheetId?: string
): Promise<SpreadsheetMetadata> {
  const res = await fetch(scriptUrl.trim(), {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'sync',
      spreadsheetId: spreadsheetId || undefined,
      tabTitle,
      rows,
    }),
  });

  const text = await res.text();
  let data: AppsScriptMetadataResponse;
  try {
    data = JSON.parse(text) as AppsScriptMetadataResponse;
  } catch {
    throw new Error(
      'Apps Script returned an unexpected response. Verify the Web App deployment has "Who has access: Anyone" and re-deploy a new version if you edited the script.'
    );
  }

  if (!data.ok || !data.spreadsheetId) {
    throw new Error(data.error || 'Failed to sync rows to the Google Sheet.');
  }

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.title || 'Linked Google Sheet',
    spreadsheetUrl:
      data.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}`,
    sheets: Array.isArray(data.sheets) ? data.sheets : [],
  };
}

