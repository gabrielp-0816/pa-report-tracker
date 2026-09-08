import { supabase } from "@/integrations/supabase/client";

export const DEFAULT_SHEET_CSV_URL =
  import.meta.env.VITE_GOOGLE_SHEETS_CSV_URL ||
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vR7xemGReyJqXzQ4hhpo9fzkeK_ej-p72JLvAUojyHsxhQH5zRudS-YOCYqpXacmw/pub?gid=522010044&single=true&output=csv";

function parseCSV(text: string): string[][] {
  const lines: string[][] = [];
  let cur = "";
  let inQuotes = false;
  let row: string[] = [];

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      row.push(cur.trim());
      cur = "";
    } else if ((char === "\r" || char === "\n") && !inQuotes) {
      if (char === "\r" && nextChar === "\n") {
        i++;
      }
      row.push(cur.trim());
      if (row.some((cell) => cell.length > 0)) {
        lines.push(row);
      }
      row = [];
      cur = "";
    } else {
      cur += char;
    }
  }
  if (cur || row.length > 0) {
    row.push(cur.trim());
    if (row.some((cell) => cell.length > 0)) {
      lines.push(row);
    }
  }
  return lines;
}

function parseDateStr(str: string | null | undefined): string | null {
  if (!str || str === "---" || str === "-") return null;
  const cleaned = str.trim();
  const m1 = cleaned.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m1) {
    let [, p1, p2, year] = m1;
    let month: number, day: number;
    let n1 = parseInt(p1, 10);
    let n2 = parseInt(p2, 10);
    if (n1 > 12) {
      day = n1;
      month = n2;
    } else if (n2 > 12) {
      month = n1;
      day = n2;
    } else {
      month = n1;
      day = n2;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    if (year.length === 2) year = "20" + year;
    const mStr = String(month).padStart(2, "0");
    const dStr = String(day).padStart(2, "0");
    return `${year}-${mStr}-${dStr}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;
  return null;
}

function parseDateTimeStr(str: string | null | undefined): string | null {
  if (!str || str === "---" || str === "-" || str === "----") return null;
  const cleaned = str.trim();
  if (!cleaned || cleaned === "---" || cleaned === "-" || cleaned === "----") return null;

  // 1. Match full date & time with optional AM/PM
  const m = cleaned.match(
    /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i
  );
  if (m) {
    let [, p1, p2, year, hoursStr, minutesStr, secondsStr, ampm] = m;
    let month: number, day: number;
    let n1 = parseInt(p1, 10);
    let n2 = parseInt(p2, 10);
    if (n1 > 12) {
      day = n1;
      month = n2;
    } else if (n2 > 12) {
      month = n1;
      day = n2;
    } else {
      month = n1;
      day = n2;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      if (year.length === 2) year = "20" + year;
      const mStr = String(month).padStart(2, "0");
      const dStr = String(day).padStart(2, "0");
      let hours = parseInt(hoursStr, 10);
      const minutes = minutesStr.padStart(2, "0");
      const seconds = (secondsStr || "00").padStart(2, "0");
      if (ampm) {
        ampm = ampm.toUpperCase();
        if (ampm === "PM" && hours < 12) hours += 12;
        if (ampm === "AM" && hours === 12) hours = 0;
      }
      const hoursFormatted = String(hours).padStart(2, "0");
      return `${year}-${mStr}-${dStr}T${hoursFormatted}:${minutes}:${seconds}+08:00`;
    }
  }

  // 2. Match date-only string e.g. "8/15/2025" or "08-15-25"
  const mDate = cleaned.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (mDate) {
    let [, p1, p2, year] = mDate;
    let month: number, day: number;
    let n1 = parseInt(p1, 10);
    let n2 = parseInt(p2, 10);
    if (n1 > 12) {
      day = n1;
      month = n2;
    } else if (n2 > 12) {
      month = n1;
      day = n2;
    } else {
      month = n1;
      day = n2;
    }
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      if (year.length === 2) year = "20" + year;
      const mStr = String(month).padStart(2, "0");
      const dStr = String(day).padStart(2, "0");
      return `${year}-${mStr}-${dStr}T12:00:00+08:00`;
    }
  }

  // 3. Try standard Date parsing
  const d = new Date(cleaned);
  if (!isNaN(d.getTime())) {
    return d.toISOString();
  }

  // 4. Guarantee non-null timestamp for any non-empty input
  return new Date().toISOString();
}

export async function syncGoogleSheetsToSupabase(csvUrl: string = DEFAULT_SHEET_CSV_URL) {
  const res = await fetch(csvUrl, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Failed to fetch Google Sheets CSV: ${res.statusText}`);
  }
  const fileContent = await res.text();
  const rows = parseCSV(fileContent);
  const dataRows = rows.slice(1);

  // Fetch existing DB rows to preserve attachments
  let existingDbRows: any[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from("activities")
      .select("*")
      .not("entry_no", "is", null)
      .range(from, from + 999);
    if (error) throw error;
    existingDbRows = existingDbRows.concat(data);
    if (data.length < 1000) break;
    from += 1000;
  }

  const existingMap = new Map<number, any>();
  existingDbRows.forEach((r) => existingMap.set(r.entry_no, r));

  const recordsToInsert: any[] = [];
  const recordsToUpdate: any[] = [];
  const facultyNamesSet = new Set<string>();

  for (const r of dataRows) {
    const entryNo = r[0] ? parseInt(r[0], 10) : null;
    if (isNaN(entryNo!) || entryNo === null || entryNo < 1 || entryNo > 796) continue;

    const dateReceived = parseDateStr(r[1]);
    const timeReceived = r[2] && r[2] !== "---" ? r[2] : null;
    const dateReleaseSo = parseDateStr(r[3]);
    const timeReleaseSo = r[4] && r[4] !== "---" ? r[4] : null;
    const dtsRef = r[5] && r[5] !== "---" ? r[5] : null;
    const facultyName = r[6] || "Unknown";
    if (facultyName && facultyName !== "Unknown") facultyNamesSet.add(facultyName);

    const position = r[7] && r[7] !== "---" ? r[7] : null;
    const contribution = r[8] && r[8] !== "---" ? r[8] : null;
    const taskRendered = r[9] && r[9] !== "---" ? r[9] : null;
    const dateActivity = r[10] && r[10] !== "---" ? r[10] : null;
    const institution = r[11] && r[11] !== "---" ? r[11] : null;
    const withCoc = r[12] && r[12] !== "---" ? r[12] : null;
    const parReceivedAt = parseDateTimeStr(r[13]);

    let beneficiaries: string | null = null;
    const numBen = r[14] && r[14] !== "---" ? r[14] : "";
    const specBen = r[15] && r[15] !== "---" ? r[15] : "";
    if (specBen) {
      beneficiaries = specBen;
    } else if (numBen) {
      beneficiaries = `${numBen} beneficiaries`;
    }

    const cocIssuedAt = parseDateTimeStr(r[16]);

    const activityObj = {
      entry_no: entryNo,
      date_received: dateReceived,
      time_received: timeReceived,
      date_release_so: dateReleaseSo,
      time_release_so: timeReleaseSo,
      dts_ref: dtsRef,
      faculty_name: facultyName,
      position: position,
      contribution: contribution,
      task_rendered: taskRendered,
      date_activity: dateActivity,
      institution: institution,
      with_coc: withCoc,
      par_received_at: parReceivedAt,
      beneficiaries: beneficiaries,
      coc_issued_at: cocIssuedAt,
    };

    if (existingMap.has(entryNo)) {
      const existing = existingMap.get(entryNo);
      let finalParReceivedAt = parReceivedAt;
      if (
        !finalParReceivedAt &&
        (existing.scanned_report_url || (existing.par_urls && existing.par_urls.length > 0))
      ) {
        finalParReceivedAt = existing.par_received_at;
      }
      recordsToUpdate.push({
        id: existing.id,
        ...activityObj,
        par_received_at: finalParReceivedAt,
        scanned_report_url: existing.scanned_report_url || null,
        par_urls: existing.par_urls || [],
        coc_urls: existing.coc_urls || [],
        notes: existing.notes || null,
      });
    } else {
      recordsToInsert.push(activityObj);
    }
  }

  const chunkSize = 100;
  for (let i = 0; i < recordsToInsert.length; i += chunkSize) {
    const { error } = await supabase
      .from("activities")
      .insert(recordsToInsert.slice(i, i + chunkSize));
    if (error) throw error;
  }
  for (let i = 0; i < recordsToUpdate.length; i += chunkSize) {
    const { error } = await supabase
      .from("activities")
      .upsert(recordsToUpdate.slice(i, i + chunkSize));
    if (error) throw error;
  }

  // Update faculty contacts
  const contactRows = Array.from(facultyNamesSet).map((name) => ({ faculty_name: name }));
  for (let i = 0; i < contactRows.length; i += chunkSize) {
    await supabase
      .from("faculty_contacts")
      .upsert(contactRows.slice(i, i + chunkSize), {
        onConflict: "faculty_name",
        ignoreDuplicates: true,
      });
  }

  const totalSynced = recordsToInsert.length + recordsToUpdate.length;
  return { success: true, count: totalSynced };
}
