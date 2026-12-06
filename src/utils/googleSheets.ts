import { formatEventLabel } from '../store/useAttendanceStore';
import type { AttendanceRecord, Member, Session } from '../types/attendance';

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

  return [
    [
      'Member ID',
      'Name',
      'Role',
      'Status',
      'Check-In Time',
      'Method',
      'Event Type',
      'Date',
      'Session',
    ],
    ...members.map((m) => {
      const rec = recordByMember.get(m.id);
      return [
        m.code,
        m.name,
        m.role,
        rec ? 'Present' : 'Absent',
        rec ? new Date(rec.checkedInAt).toLocaleString() : 'Not scanned',
        rec ? rec.method : '',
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
    ['Pass ID', 'Name', 'Role', 'Group', 'Created At'],
    ...members.map((m) => [
      m.code,
      m.name,
      m.role,
      groupName,
      new Date(m.createdAt).toLocaleDateString(),
    ]),
  ];
}
