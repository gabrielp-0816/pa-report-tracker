const fs = require('fs');
const { createClient } = require('@supabase/supabase-js');

const url = 'https://jonlqjonxlbgtihuxcle.supabase.co';
const key = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impvbmxxam9ueGxiZ3RpaHV4Y2xlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ2MDMzMDksImV4cCI6MjEwMDE3OTMwOX0.hjLyw9tVhpUbVshXeDxzyIXGJkhRSfFdtE89FWRL93A';
const supabase = createClient(url, key);

function parseCSV(text) {
  const lines = [];
  let cur = "";
  let inQuotes = false;
  let row = [];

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
    } else if (char === ',' && !inQuotes) {
      row.push(cur.trim());
      cur = "";
    } else if ((char === '\r' || char === '\n') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++;
      }
      row.push(cur.trim());
      if (row.some(cell => cell.length > 0)) {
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
    if (row.some(cell => cell.length > 0)) {
      lines.push(row);
    }
  }
  return lines;
}

async function inspect() {
  const csvPath = "Report of TAAS 2025 with Summary copy.xlsx - 1st to 4th Quarter.csv";
  const fileContent = fs.readFileSync(csvPath, "utf-8");
  const rows = parseCSV(fileContent);
  const dataRows = rows.slice(1);

  console.log("=== CSV File Analysis ===");
  console.log("Total parsed rows in CSV:", dataRows.length);
  
  const validEntryRows = [];
  const invalidEntryRows = [];

  dataRows.forEach((r, idx) => {
    const entryNo = r[0] ? parseInt(r[0], 10) : null;
    if (!isNaN(entryNo) && entryNo > 0) {
      validEntryRows.push({ idx: idx + 2, entryNo, name: r[6], task: r[9] });
    } else {
      invalidEntryRows.push({ idx: idx + 2, row: r });
    }
  });

  console.log("Rows with valid positive integer entry_no:", validEntryRows.length);
  console.log("Min entry_no in CSV:", Math.min(...validEntryRows.map(r => r.entryNo)));
  console.log("Max entry_no in CSV:", Math.max(...validEntryRows.map(r => r.entryNo)));
  console.log("Invalid/extra rows count in CSV:", invalidEntryRows.length);
  if (invalidEntryRows.length > 0) {
    console.log("Sample invalid/extra rows in CSV:", invalidEntryRows.slice(0, 10));
  }

  console.log("\n=== Supabase Database Analysis ===");
  let allDbRows = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase.from('activities').select('id, entry_no, faculty_name, created_at').range(from, from + 999);
    if (error) break;
    allDbRows = allDbRows.concat(data);
    if (data.length < 1000) break;
    from += 1000;
  }
  console.log("Total rows in DB:", allDbRows.length);
  
  const dbNullEntry = allDbRows.filter(r => r.entry_no === null || r.entry_no === undefined);
  const dbOver796 = allDbRows.filter(r => r.entry_no > 796);
  const dbDupEntry = [];
  const entryCountMap = new Map();
  allDbRows.forEach(r => {
    if (r.entry_no) {
      entryCountMap.set(r.entry_no, (entryCountMap.get(r.entry_no) || 0) + 1);
    }
  });
  entryCountMap.forEach((count, entryNo) => {
    if (count > 1) dbDupEntry.push({ entryNo, count });
  });

  console.log("DB rows with null entry_no:", dbNullEntry.length);
  console.log("DB rows with entry_no > 796:", dbOver796.length, dbOver796.map(r => r.entry_no));
  console.log("DB duplicated entry_no entries:", dbDupEntry.length, dbDupEntry);
}

inspect();
