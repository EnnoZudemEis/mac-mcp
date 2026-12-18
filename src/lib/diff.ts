/**
 * Zeilen-Diff für den Bestätigungsdialog („was ändert sich?“). Bewusst klein: LCS über höchstens
 * MAX_LINES Zeilen je Seite, unveränderte Abschnitte werden bis auf etwas Kontext zusammengefasst.
 */

export type DiffOp = " " | "-" | "+" | "…";
export interface DiffLine {
  op: DiffOp;
  text: string;
}

const MAX_LINES = 600;
const MAX_LINE_CHARS = 300;
const CONTEXT = 2;

const clip = (s: string) => (s.length > MAX_LINE_CHARS ? `${s.slice(0, MAX_LINE_CHARS)} …` : s);

function lcsDiff(a: string[], b: string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  // dp[i][j] = Länge der LCS von a[i..] und b[j..]
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: " ", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ op: "-", text: a[i++] });
    } else {
      out.push({ op: "+", text: b[j++] });
    }
  }
  while (i < n) out.push({ op: "-", text: a[i++] });
  while (j < m) out.push({ op: "+", text: b[j++] });
  return out;
}

/** Fasst lange unveränderte Strecken zusammen („… 12 unveränderte Zeilen“). */
function collapse(lines: DiffLine[]): DiffLine[] {
  const keep = lines.map((l) => l.op !== " ");
  const near = lines.map((_, idx) => {
    for (let k = Math.max(0, idx - CONTEXT); k <= Math.min(lines.length - 1, idx + CONTEXT); k++) if (keep[k]) return true;
    return false;
  });
  const out: DiffLine[] = [];
  let skipped = 0;
  for (let idx = 0; idx < lines.length; idx++) {
    if (near[idx]) {
      if (skipped) out.push({ op: "…", text: `${skipped} unveränderte ${skipped === 1 ? "Zeile" : "Zeilen"}` });
      skipped = 0;
      out.push({ ...lines[idx], text: clip(lines[idx].text) });
    } else {
      skipped++;
    }
  }
  if (skipped) out.push({ op: "…", text: `${skipped} unveränderte ${skipped === 1 ? "Zeile" : "Zeilen"}` });
  return out;
}

/**
 * Diff zweier Texte, höchstens maxOut Zeilen. Bei sehr langen Texten wird nur der Anfang verglichen
 * und das am Ende vermerkt.
 */
export function lineDiff(oldText: string, newText: string, maxOut = 200): DiffLine[] {
  const a = oldText.replace(/\r\n/g, "\n").split("\n");
  const b = newText.replace(/\r\n/g, "\n").split("\n");
  const cut = a.length > MAX_LINES || b.length > MAX_LINES;
  let out = collapse(lcsDiff(a.slice(0, MAX_LINES), b.slice(0, MAX_LINES)));
  if (out.length > maxOut) {
    const rest = out.length - maxOut;
    out = [...out.slice(0, maxOut), { op: "…", text: `… ${rest} weitere Diff-Zeilen` }];
  }
  if (cut) out.push({ op: "…", text: `Nur die ersten ${MAX_LINES} Zeilen verglichen` });
  return out;
}

/** Anzahl entfernter und hinzugefügter Zeilen (für die Zusammenfassung im Dialog). */
export function diffStats(lines: DiffLine[]): { removed: number; added: number } {
  return {
    removed: lines.filter((l) => l.op === "-").length,
    added: lines.filter((l) => l.op === "+").length,
  };
}
