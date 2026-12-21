export interface CsvParseResult {
  headers: string[];
  rows: string[][];
}

export function parseCsvText(csvText: string): CsvParseResult {
  const rows = parseCsvRows(csvText);

  if (rows.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = rows[0];
  return { headers, rows: rows.slice(1) };
}

/**
 * Parse CSV text into rows, correctly handling quoted fields that contain
 * newlines, commas, and escaped quotes.
 */
function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let current = "";
  let inQuotes = false;
  let row: string[] = [];

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          // Escaped quote
          current += '"';
          i++;
        } else {
          // End of quoted field
          inQuotes = false;
        }
      } else {
        current += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === ",") {
        row.push(current.trim());
        current = "";
      } else if (char === "\r" || char === "\n") {
        // Skip \n after \r
        if (char === "\r" && text[i + 1] === "\n") {
          i++;
        }
        row.push(current.trim());
        current = "";
        if (row.some((cell) => cell.length > 0)) {
          rows.push(row);
        }
        row = [];
      } else {
        current += char;
      }
    }
  }

  // Handle last field/row
  row.push(current.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }

  return rows;
}

/**
 * Split a comma-separated cell value into an array of trimmed, non-empty strings.
 */
export function splitCsvList(value?: string): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Trigger a browser download of a string as a CSV file.
 */
export function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/csv" });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.URL.revokeObjectURL(url);
}
