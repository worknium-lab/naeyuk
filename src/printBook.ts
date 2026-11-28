// PDF(인쇄) — 엑셀로 내보내는 것과 같은 시트 목록(SheetSpec)을 표준 양식 인쇄용 HTML 로 만든다.
// 브라우저 인쇄 창에서 "PDF로 저장"을 고르면 PDF 가 된다. 시트마다 새 쪽, 머리글 줄은 쪽마다 반복.
import type { Cell, CellObj, SheetSpec } from './xlsx';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const isObj = (c: Cell): c is CellObj => typeof c === 'object' && c !== null;

/** 엑셀 표시형식과 같은 모양: 금액은 천 단위 쉼표 · 음수 △ · 0 은 빈칸, 수량은 소수 4자리까지, % 형식 */
function fmt(v: number, z?: string): string {
  if (z && z.includes('%')) return `${+(v * 100).toFixed(3)}%`;
  if (!v) return '';
  const s = Math.abs(v).toLocaleString('ko-KR', { maximumFractionDigits: 4 });
  return v < 0 ? `△${s}` : s;
}

function titled(sh: SheetSpec): boolean {
  return sh.rows.length > 0 && sh.rows[0].filter((c) => c !== '' && c != null).length === 1 && typeof sh.rows[0][0] === 'string';
}

function sheetHtml(sh: SheetSpec): string {
  const rows = sh.rows;
  const hasTitle = titled(sh);
  const head = new Set(sh.head ?? (hasTitle && rows[1] && rows[1].length === 0 ? [2] : []));
  const nCols = Math.max(1, ...rows.map((r) => r.length), sh.widths?.length ?? 0);
  const land = sh.landscape ?? nCols > 8;
  // 합친 칸
  const span = new Map<string, { rs: number; cs: number }>();
  const hidden = new Set<string>();
  for (const m of sh.merges ?? []) {
    span.set(`${m.s.r},${m.s.c}`, { rs: m.e.r - m.s.r + 1, cs: m.e.c - m.s.c + 1 });
    for (let r = m.s.r; r <= m.e.r; r++) for (let c = m.s.c; c <= m.e.c; c++) if (r !== m.s.r || c !== m.s.c) hidden.add(`${r},${c}`);
  }
  // 열 너비: 엑셀 너비를 바탕으로, 숫자 열은 가장 긴 숫자가 들어가게 넓힌다 (글 열은 넘치면 … 로)
  const numLen: number[] = Array(nCols).fill(0);
  rows.forEach((row, R) => {
    if (head.has(R) || (hasTitle && R === 0)) return;
    row.forEach((raw, C) => {
      const o: CellObj = isObj(raw) ? raw : { v: raw === null || raw === undefined ? '' : raw };
      if (typeof o.v === 'number' && !span.has(`${R},${C}`)) numLen[C] = Math.max(numLen[C], fmt(o.v, o.z ?? sh.colFmt?.[C]).length);
    });
  });
  const widths = Array.from({ length: nCols }, (_, c) => Math.max(sh.widths?.[c] ?? 10, numLen[c] ? numLen[c] * 1.05 + 1 : 0));
  const total = widths.reduce((a, b) => a + b, 0) || nCols * 10;
  const col = Array.from({ length: nCols }, (_, c) => `<col style="width:${((widths[c] / total) * 100).toFixed(2)}%">`).join('');
  const tr = (row: Cell[], R: number, th: boolean) => {
    const rs = sh.rowStyle?.[R];
    const cls = [th ? 'h' : '', rs ?? '', sh.bold?.includes(R) ? 'b' : ''].filter(Boolean).join(' ');
    let out = `<tr${cls ? ` class="${cls}"` : ''}>`;
    for (let C = 0; C < nCols; C++) {
      if (hidden.has(`${R},${C}`)) continue;
      const raw = row[C];
      const o: CellObj = isObj(raw) ? raw : { v: raw === null || raw === undefined ? '' : raw };
      const num = typeof o.v === 'number';
      const z = o.z ?? sh.colFmt?.[C];
      const text = num ? fmt(o.v as number, z) : esc(String(o.v ?? ''));
      const align = th ? 'center' : o.align ?? sh.colAlign?.[C] ?? (num ? 'right' : 'left');
      const sp = span.get(`${R},${C}`);
      const color = o.color ?? sh.rowColor?.[R];
      const st = [`text-align:${align}`, color ? `color:#${color}` : '', o.bold ? 'font-weight:700' : '', !th && typeof o.v === 'string' && /^\s+/.test(o.v) ? `padding-left:${(o.v.length - o.v.trimStart().length) * 3 + 3}px` : ''].filter(Boolean).join(';');
      const tag = th ? 'th' : 'td';
      out += `<${tag}${sp ? `${sp.rs > 1 ? ` rowspan="${sp.rs}"` : ''}${sp.cs > 1 ? ` colspan="${sp.cs}"` : ''}` : ''} style="${st}">${text}</${tag}>`;
    }
    return out + '</tr>';
  };
  const first = head.size ? Math.min(...head) : hasTitle ? 2 : 0;
  const pre = rows.slice(hasTitle ? 1 : 0, first).filter((r) => r.some((c) => c !== '' && c != null));
  const thead = [...head].sort((a, b) => a - b).map((R) => tr(rows[R], R, true)).join('');
  const body = rows.map((row, R) => (R < first || head.has(R) ? '' : row.every((c) => c === '' || c == null) ? '' : tr(row, R, false))).join('');
  const note = pre.map((r) => `<div class="note">${r.map((c) => (isObj(c) ? (typeof c.v === 'number' ? fmt(c.v, c.z) : esc(String(c.v ?? ''))) : typeof c === 'number' ? fmt(c) : esc(String(c ?? '')))).filter(Boolean).join(' ')}</div>`).join('');
  return `<section class="${land ? 'land' : 'port'}">${hasTitle ? `<h1>${esc(String(rows[0][0]))}</h1>` : ''}${note}<table><colgroup>${col}</colgroup><thead>${thead}</thead><tbody>${body}</tbody></table></section>`;
}

/** 인쇄용 HTML 한 장 — 시트마다 새 쪽, A4 (열이 많으면 가로) */
export function printHtml(title: string, sheets: SheetSpec[]): string {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page land { size: A4 landscape; margin: 12mm 10mm 14mm; }
@page port { size: A4 portrait; margin: 14mm 12mm 16mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: '맑은 고딕', 'Malgun Gothic', NanumGothic, 'Noto Sans CJK KR', sans-serif; font-size: 7.5pt; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
section { break-after: page; }
section:last-child { break-after: auto; }
section.land { page: land; }
section.port { page: port; font-size: 9.5pt; }
h1 { font-size: 15pt; text-align: center; letter-spacing: 6px; margin: 0 0 6px; text-decoration: underline; text-underline-offset: 4px; }
.note { text-align: right; margin: 0 0 4px; font-size: 8.5pt; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
th, td { border: 0.6pt solid #555; padding: 1.5px 2px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; line-height: 1.25; }
th { background: #e8edf3; font-weight: 700; white-space: normal; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
tr.group td { background: #eef2f7; font-weight: 700; }
tr.group2 td { background: #f7f9fb; }
tr.total td { background: #fff2cc; font-weight: 700; }
tr.sum td { background: #f2f2f2; font-weight: 700; }
tr.b td { font-weight: 700; }
</style></head><body>${sheets.map(sheetHtml).join('')}</body></html>`;
}

/** 인쇄 창 열기 (PDF로 저장) — 숨긴 iframe 에 인쇄용 문서를 넣고 인쇄한다 */
export function printBook(title: string, sheets: SheetSpec[]): boolean {
  try {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(f);
    const doc = f.contentDocument;
    if (!doc || !f.contentWindow) { f.remove(); return false; }
    doc.open(); doc.write(printHtml(title, sheets)); doc.close();
    const go = () => { try { f.contentWindow!.focus(); f.contentWindow!.print(); } finally { setTimeout(() => f.remove(), 60000); } };
    if (doc.readyState === 'complete') setTimeout(go, 50); else f.onload = go;
    return true;
  } catch {
    return false;
  }
}
