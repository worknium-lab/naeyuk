import {
  flatten, lineAmount, unitTotal, sectionAmount, normName, calcPrice, wageOf, MAT_REF,
  type CostResult, type Line, type Sheet, type RoundMode, type SubcontractResult, type Basis, type UnitCalc, type FlatRow,
} from './engine';
import { FMT_QTY, type Cell, type SheetSpec } from './xlsx';
import { baseDocs } from './projectDocs';
import type { State } from './store';

const W = [4, 5, 40, 24, 10, 6, 12, 15, 12, 15, 12, 15, 12, 15, 12];
export const qs = (name: string) => `'${name.slice(0, 31).replace(/'/g, "''")}'`;
/** 원 미만 버림 — 엑셀 TRUNC(값,0) (음수도 0 쪽으로, 엔진과 같다) */
export const fl = (expr: string) => `TRUNC(${expr},0)`;

/** 표준 내역서 양식 머리글 (2줄) */
function naeHead(rows: Cell[][]) {
  const r0 = rows.length;
  rows.push(['L', '공종', '품    명', '규    격', '수 량', '단위', '합    계', '', '노 무 비', '', '재 료 비', '', '경    비', '', '비 고']);
  rows.push(['', '', '', '', '', '', '단 가', '금 액', '단 가', '금 액', '단 가', '금 액', '단 가', '금 액', '']);
  const merges = [0, 1, 2, 3, 4, 5, 14].map((c) => ({ s: { r: r0, c }, e: { r: r0 + 1, c } }));
  for (const c of [6, 8, 10, 12]) merges.push({ s: { r: r0, c }, e: { r: r0, c: c + 1 } });
  return { head: [r0, r0 + 1], merges };
}

/** 내역서에서 원가계산서가 끌어 쓸 칸 (수식 문자열) */
export interface SheetLink {
  l: string; m: string; e: string; supplied?: string; waste?: string;
  /** 관급자재대의 재료비 (산업안전보건관리비 대상액에 넣을 때) */
  suppliedM?: string;
  /** cost 구역 맨 위 공종 id → 금액 칸 */
  items: Record<string, string>;
}
export interface SheetOpts {
  /** 단가 칸 수식: 엑셀 줄 번호·열 글자(I/K/M)·그 줄 → 수식 (undefined 면 값 그대로) */
  price?: (R: number, col: 'I' | 'K' | 'M', line: Line) => string | undefined;
  /** 제목 아래 줄 (예: 하도급율 칸) */
  note?: Cell[];
  /** 비고 칸 (없으면 근거) */
  remark?: (line: Line) => string;
}

/** 비고의 근거 표시 — 자재단가 연결은 "자재단가" */
const refText = (ref?: string) => (!ref ? '' : ref.startsWith(MAT_REF) ? '자재단가' : ref);

/** 줄 번호 목록 → "H5:H9,H11" (붙은 줄은 범위로) */
function ranges(col: string, rows: number[], q = ''): string {
  const out: string[] = [];
  let i = 0;
  while (i < rows.length) {
    let j = i;
    while (j + 1 < rows.length && rows[j + 1] === rows[j] + 1) j++;
    out.push(`${q}${col}${rows[i]}:${col}${rows[j]}`);
    i = j + 1;
  }
  return out.join(',');
}

/** 표준 내역서 양식 (순공사비 · 관급자재대 · 폐기물처리비 · 경비 묶음) — 금액은 수식 */
export function sheetRows(title: string, sheet: Sheet, sheetName = '내역서', opts: SheetOpts = {}): SheetSpec & { link: SheetLink; rowOf: Record<string, number> } {
  const rows: Cell[][] = [[title], opts.note ?? []];
  const rowOf: Record<string, number> = {};
  const { head, merges } = naeHead(rows);
  const rowStyle: Record<number, 'group' | 'group2' | 'total'> = {};
  const q = `'${sheetName.replace(/'/g, "''")}'`;
  const link: SheetLink = { l: '0', m: '0', e: '0', items: {} };
  const pctFix: { R: number; r: FlatRow; flat: FlatRow[] }[] = [];
  for (const sec of sheet.sections) {
    const flat = flatten(sec.lines);
    // 참고 줄(합계에서 뺌)과 그 아래 줄
    const memoUnder = new Set<string>();
    flat.forEach((r) => { if (r.line.memo || r.ancestors.some((a) => memoUnder.has(a))) memoUnder.add(r.line.id); });
    const base = rows.length + 1;
    const rowNo = (k: number) => base + k;
    flat.forEach((r, k) => {
      const l = r.line, a = lineAmount(l), R = rowNo(k); // 엑셀 줄 번호
      const pad = '  '.repeat(r.depth);
      rowOf[l.id] = R;
      const remark = opts.remark ? opts.remark(l) : [refText(l.ref), l.memo ? '참고 (합계 제외)' : ''].filter(Boolean).join(' · ');
      if (l.children) {
        let end = k;
        while (end + 1 < flat.length && flat[end + 1].depth > r.depth) end++;
        const inner: number[] = [];
        for (let x = k + 1; x <= end; x++) if (!memoUnder.has(flat[x].line.id)) inner.push(rowNo(x));
        const sub = (c: string, v: number) => (inner.length ? { f: `SUBTOTAL(9,${ranges(c, inner)})`, v } : v);
        rows.push([l.level || '', l.mark, pad + l.name, l.spec, '', l.unit, '', sub('H', a.t), '', sub('J', a.l), '', sub('L', a.m), '', sub('N', a.e), remark]);
        rowStyle[rows.length - 1] = r.depth === 0 ? 'group' : 'group2';
        if (sec.section === 'cost' && r.depth === 0) link.items[l.id] = `${q}!H${R}`;
      } else {
        const pf = (c: 'I' | 'K' | 'M', v: number): Cell => { const f = opts.price?.(R, c, l); return f ? { f, v } : v; };
        rows.push([l.level || '', l.mark, pad + l.name, l.spec, l.qty, l.unit,
          { f: `I${R}+K${R}+M${R}`, v: unitTotal(l) }, { f: `J${R}+L${R}+N${R}`, v: a.t },
          pf('I', l.lu), { f: fl(`E${R}*I${R}`), v: a.l },
          pf('K', l.mu), { f: fl(`E${R}*K${R}`), v: a.m },
          pf('M', l.eu), { f: fl(`E${R}*M${R}`), v: a.e }, remark]);
        if (l.pct) pctFix.push({ R, r, flat });
      }
    });
    const all = flat.map((_, k) => rowNo(k)).filter((_, k) => !memoUnder.has(flat[k].line.id));
    const tot = (c: string) => (all.length ? `SUBTOTAL(9,${ranges(c, all)})` : '0');
    const totQ = (c: string) => (all.length ? `SUBTOTAL(9,${ranges(c, all, q + '!')})` : '0');
    if (sec.section === 'main') {
      const m = sectionAmount(sheet, 'main');
      rows.push([]);
      const R = rows.length + 1;
      rows.push(['', '', '순   공   사   비', '', '', '', '', { f: tot('H'), v: m.t }, '', { f: tot('J'), v: m.l }, '', { f: tot('L'), v: m.m }, '', { f: tot('N'), v: m.e }, '']);
      rowStyle[rows.length - 1] = 'total';
      Object.assign(link, { l: `${q}!J${R}`, m: `${q}!L${R}`, e: `${q}!N${R}` });
      rows.push([]);
    } else {
      if (sec.section === 'supplied') { link.supplied = totQ('H'); link.suppliedM = totQ('L'); }
      if (sec.section === 'waste') link.waste = totQ('H');
      rows.push([]);
    }
  }
  // 잡비 줄 (같은 공종 다른 항목 금액 × %) — 단가 칸을 수식으로
  for (const { R, r, flat } of pctFix) {
    const l = r.line, p = l.pct!;
    const parent = r.ancestors[r.ancestors.length - 1];
    const sib = flat.filter((x) => x.ancestors[x.ancestors.length - 1] === parent && !x.line.children && !x.line.pct && !x.line.memo).map((x) => rowOf[x.line.id]);
    const col = { l: 'J', m: 'L', e: 'N', t: 'H' }[p.of];
    const to = { l: 8, m: 10, e: 12 }[p.to];
    const row = rows[R - 1];
    const v = row[to];
    if (sib.length && typeof v !== 'object') row[to] = { f: fl(`SUM(${ranges(col, sib)})*${p.pct}/100`), v: typeof v === 'number' ? v : 0 };
  }
  return { name: sheetName, rows, widths: W, head, merges, rowStyle, colFmt: { 4: FMT_QTY }, colAlign: { 0: 'center', 1: 'center', 5: 'center' }, link, rowOf };
}

/** "(A + 4 + 6) × 0.009" 같은 산출근거를 엑셀 수식으로 */
export function basisFormula(basis: string, ref: (no: string) => string | undefined): string | null {
  if (/[가-힣]/.test(basis)) return null;
  let ok = true;
  let f = basis.replace(/(\d+\.\d+)|(\d{1,3}(?:,\d{3})+)|\b([A-L])\b|\b(\d{1,2})\b/g, (m, dec, comma, letter, int) => {
    if (dec) return dec;
    if (comma) return comma.replace(/,/g, '');
    const r = ref(letter ?? int);
    if (!r) { ok = false; return m; }
    return r;
  });
  f = f.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/\s+/g, '');
  f = f.replace(/\(([A-Z]+\d+)~([A-Z]+\d+)\)/g, 'SUM($1:$2)');
  return ok ? f : null;
}

/** 원가계산서 (1~18, A~L) — 비목은 수식, link 가 있으면 내역서 순공사비를 끌어온다 */
export interface CostOpts {
  /** 공급가액(H) 맞춤 — 자기 시트의 D·E·G 와 계산 이윤으로 만든 목표 공급가액 수식. "{P}" 자리에 끝수 정리 전 공급가액이 들어간다 */
  target?: string;
  /** 제목 아래 줄 */
  note?: Cell[];
  /** 설계가 고정 비목이 끌어 올 설계 원가계산서 (시트 이름 · 비목 → 줄) */
  fixedRef?: { name: string; keyRow: Record<string, number> };
  /** 시트 이름 (기본 '원가계산서') */
  name?: string;
}
export function costRows(title: string, c: CostResult, compare?: { label: string; cost: CostResult; ref?: { name: string; keyRow: Record<string, number> } }[], link?: SheetLink, opts: CostOpts = {}): SheetSpec & { at: Map<string, string>; keyRow: Record<string, number> } {
  const rows: Cell[][] = [[title], opts.note ?? []];
  const keyRow: Record<string, number> = {};
  const rowStyle: Record<number, 'sum' | 'total'> = {};
  const sheetName = opts.name ?? '원가계산서';
  if (compare) {
    rows.push(['구분', '비목', ...compare.map((x) => x.label), '요율', '산출근거']);
    for (const r of c.rows) {
      if (['mat', 'scrap', 'perfGuar'].includes(r.key)) continue;
      rows.push([r.no, r.label, ...compare.map((x): Cell => {
        const v = x.cost.rows.find((y) => y.key === r.key)?.amount;
        if (v === null || v === undefined) return '';
        const kr = x.ref?.keyRow[r.key];
        return x.ref && kr ? { f: `${qs(x.ref.name)}!C${kr}`, v } : v;
      }), r.rate ?? '', r.basis ?? '']);
      if (r.total) rowStyle[rows.length - 1] = 'sum';
    }
    return { name: sheetName, rows, widths: [6, 30, ...compare.map(() => 16), 10, 30], rowStyle, at: new Map(), keyRow, head: [2] };
  }
  rows.push(['구분', '비    목', '금    액', '요 율', '산 출 근 거']);
  const first = rows.length;
  const at = new Map(c.rows.map((r, i) => [r.no, `C${first + i + 1}`]));
  const LINKED: Record<string, 'l' | 'm' | 'e' | 'supplied' | 'waste'> = { indMat: 'm', dl: 'l', exp: 'e', supplied: 'supplied', waste: 'waste' };
  for (const r of c.rows) {
    let amt: Cell = r.amount ?? '';
    if (r.amount !== null) {
      const lk = link && LINKED[r.key] ? link[LINKED[r.key]] : undefined;
      const fr = r.fixed && opts.fixedRef?.keyRow[r.key];
      if (lk) amt = { f: lk, v: r.amount };
      else if (fr) amt = { f: `${qs(opts.fixedRef!.name)}!C${fr}`, v: r.amount };
      else if (r.sheet && link?.items[r.key.slice(2)]) amt = { f: link.items[r.key.slice(2)], v: r.amount };
      else if (r.key === 'safety' && r.safety) {
        // 산업안전보건관리비 = (A + 4) × 요율 + 기초액 — 관급자재 포함이면 (A + 4 + 관급재료비 ÷ 1.1), 관급 제외 금액의 1.2배 한도
        const A = at.get('A'), dl = at.get('4');
        const { rate, base, supplied } = r.safety;
        const plain = `(${A}+${dl})*${rate}${base ? `+${base}` : ''}`;
        amt = supplied && link?.suppliedM
          ? { f: `MIN(${fl(`(${A}+${dl}+${link.suppliedM}/1.1)*${rate}${base ? `+${base}` : ''}`)},${fl(`(${plain})*1.2`)})`, v: r.amount }
          : { f: fl(plain), v: r.amount };
      } else if (r.key === 'profit' && r.roundAdj !== undefined && !opts.target) {
        // 이윤 = 원래 이윤 수식 + TRUNC(단수정리값 / 1.1, 0)
        const auto = (r.basis ?? '').match(/×\s*[\d.]+\s*([+−-])\s*([\d,]+)\s*\+\s*TRUNC/);
        const base = basisFormula((r.basis ?? '').replace(/\s*\+\s*TRUNC.*$/, '').replace(/\s*[+−-]\s*[\d,]+$/, ''), (no) => at.get(no));
        if (base) amt = { f: `${fl(base)}${auto ? (auto[1] === '+' ? '+' : '-') + auto[2].replace(/,/g, '') : ''}+TRUNC(${r.roundAdj}/1.1,0)`, v: r.amount };
      } else if (r.key === 'profit' && opts.target) {
        // 이윤 = 목표 공급가액 − (D + E + G) : 끝수 정리 차이를 이윤에서 정산
        const base = basisFormula((r.basis ?? '').replace(/\s*[+−-]\s*[\d,]+$/, ''), (no) => at.get(no));
        const D = at.get('D'), E = at.get('E'), G = at.get('G');
        // 순공사원가 다음에 추가한 비목도 총원가에 들어간다
        const X = c.rows.filter((q) => q.extra && !q.group && q.amount !== null).map((q) => at.get(q.no)).filter(Boolean);
        if (base && D && E && G) {
          const xs = X.map((x) => `+${x}`).join('');
          const pre = `(${D}+${E}+${fl(base)}+${G}${xs})`;
          amt = { f: `${opts.target.replace(/\{P\}/g, pre)}-${D}-${E}-${G}${X.map((x) => `-${x}`).join('')}`, v: r.amount };
        }
      } else if (r.basis) {
        const f = basisFormula(r.basis, (no) => at.get(no));
        if (f) amt = { f: r.total ? f.replace(/^\((.*)\)$/, '$1') : fl(f), v: r.amount };
      }
    }
    keyRow[r.key] = rows.length + 1;
    rows.push([{ v: r.no, align: 'center' }, (r.group ? `${r.group} · ` : '') + r.label, amt, { v: r.rate ?? '', align: 'right' }, r.basis ?? '']);
    if (r.key === 'J' || r.key === 'L') rowStyle[rows.length - 1] = 'total';
    else if (r.total) rowStyle[rows.length - 1] = 'sum';
  }
  return { name: sheetName, rows, widths: [6, 38, 17, 10, 34], rowStyle, at, keyRow, head: [2] };
}

/** 내역서 + 원가계산서를 서로 수식으로 이어서 */
export function docBook(title: string, sheet: Sheet, cost: CostResult, names = { sheet: '내역서', cost: '원가계산서' }): SheetSpec[] {
  const n = sheetRows(title, sheet, names.sheet);
  return [{ ...costRows(`${title} 원가계산서`, cost, undefined, n.link), name: names.cost }, n];
}

/** 원·하도급 대비내역서 — refs 가 있으면 대상·하도급 칸은 각 내역서 시트를 끌어온다 */
export function compareRows(start: Line[], target: Line[], sub: Line[], refs?: { t: { name: string; rowOf: Record<string, number> }; s: { name: string; rowOf: Record<string, number> } }): SheetSpec {
  const tMap = new Map(flatten(target).map((x) => [x.line.id, x]));
  const sMap = new Map(flatten(sub).map((x) => [x.line.id, x]));
  const rows: Cell[][] = [['원·하도급 대비내역서'], [], ['공종명', '규격', '단위', '도급 수량', '도급 단가', '도급 금액', '대상 수량', '대상 금액', '하도급 단가', '하도급 금액', '비율']];
  const rowStyle: Record<number, 'group' | 'group2'> = {};
  for (const r of flatten(start)) {
    const l = r.line, g = !!l.children, t = tMap.get(l.id), s = sMap.get(l.id);
    const R = rows.length + 1;
    const tr = refs?.t.rowOf[l.id], sr = refs?.s.rowOf[l.id];
    const ref = (name: string | undefined, row: number | undefined, col: string, v: number): Cell => (name && row ? { f: `${qs(name)}!${col}${row}`, v } : v);
    rows.push(['  '.repeat(r.depth) + `${l.mark} ${l.name}`, l.spec, l.unit, g ? '' : l.qty, g ? '' : unitTotal(l), r.amount.t,
      t && !g ? ref(refs?.t.name, tr, 'E', l.qty) : '', t ? ref(refs?.t.name, tr, 'H', t.amount.t) : '',
      s && !g ? ref(refs?.s.name, sr, 'G', unitTotal(s.line)) : '', s ? ref(refs?.s.name, sr, 'H', s.amount.t) : '',
      s && t && t.amount.t ? { f: `IF(H${R}=0,"",J${R}/H${R})`, v: s.amount.t / t.amount.t } : '']);
    if (g) rowStyle[rows.length - 1] = r.depth === 0 ? 'group' : 'group2';
  }
  return { name: '대비내역서', rows, rowStyle, widths: [40, 22, 6, 10, 12, 14, 10, 14, 12, 14, 8], colFmt: { 3: FMT_QTY, 6: FMT_QTY, 10: '0.00%' }, colAlign: { 2: 'center' } };
}

const roundF = (x: string, mode: RoundMode) => (mode === 'floor1000' ? `ROUNDDOWN(${x},-3)` : mode === 'floor10000' ? `ROUNDDOWN(${x},-4)` : mode === 'ceil1000' ? `ROUNDUP(${x},-3)` : `INT(${x})`);
const mainOnly = (lines: Line[]): Sheet => ({ sections: [{ section: 'main', lines }] });

/**
 * 하도급 묶음 — 대상 내역서(착공 단가) → 하도급 내역서(단가 = 대상 단가 × 하도급율) →
 * 대상 원가계산서(공급가액 천원 미만 버림) → 하도급 원가계산서(공급가액 = 대상 공급가액 × 하도급율, 끝수는 이윤에서)
 */
export function subBook(o: { vendor: string; trade: string; rate: number; round: RoundMode; r: SubcontractResult; label?: string }) {
  const N = { t: '하도급대상', s: '하도급내역서', tc: '대상 원가계산서', sc: '하도급 원가계산서' };
  const t = sheetRows(`하도급대상 내역서 — ${o.vendor} · ${o.trade} (착공 단가)`, mainOnly(o.r.targetLines), N.t, { note: [''] });
  const sh = sheetRows(`하도급내역서 — ${o.vendor} · ${o.trade}${o.label ? ` (${o.label})` : ''}`, mainOnly(o.r.subLines), N.s, {
    note: ['', '', { v: '하도급율 (이 칸을 고치면 단가·금액·원가계산서가 다시 계산됩니다)', align: 'right', bold: true }, { v: o.rate, z: '0.000%', bold: true, color: '1F4E8C' }],
    price: (R, col) => fl(`${qs(N.t)}!${col}${R}*$D$2`),
  });
  const tc = costRows(`하도급대상 원가계산서 — ${o.vendor}`, o.r.target, undefined, t.link, { target: 'ROUNDDOWN({P},-3)' });
  const tH = tc.at.get('H')!;
  const sc = costRows(`하도급 원가계산서 — ${o.vendor}`, o.r.sub, undefined, sh.link, { target: roundF(`${qs(N.tc)}!${tH}*${qs(N.s)}!$D$2`, o.round) });
  return {
    sheets: [{ ...sh, name: N.s }, { ...sc, name: N.sc }, { ...t, name: N.t }, { ...tc, name: N.tc }] as SheetSpec[],
    refs: { t: { name: N.t, rowOf: t.rowOf }, s: { name: N.s, rowOf: sh.rowOf } },
    costRef: { tc: { name: N.tc, keyRow: tc.keyRow }, sc: { name: N.sc, keyRow: sc.keyRow } },
  };
}

/* ---------- 근거 시트 (일위대가 · 단가산출 · 자재 · 노임) 와 공사 전체 ---------- */

export const BASIS_SHEETS = { unitSum: '일위대가총괄표', unit: '일위대가', calcSum: '단가산출총괄표', mat: '자재단가', wage: '노임단가' } as const;
export interface BasisRef { unit: Record<string, number>; calc: Record<string, number>; mat: Record<string, number>; wage: Record<string, number> }

/** 일위대가총괄표 · 일위대가(호표) · 단가산출총괄표 · 자재단가 · 노임단가 — 호표 줄은 노임·자재·다른 호표·단산 칸을 수식으로 끌어 쓴다 */
export function basisBook(b: Basis, units: Map<string, UnitCalc>): { sheets: SheetSpec[]; ref: BasisRef } {
  const N = BASIS_SHEETS;
  const ref: BasisRef = { unit: {}, calc: {}, mat: {}, wage: {} };
  const ctr = { 0: 'center' as const, 3: 'center' as const };
  // 노임단가
  const wRows: Cell[][] = [['노임단가'], [], ['No', '직    종', '단위', '적용단가', '비    고']];
  Object.values(b.wages).forEach((w, i) => { ref.wage[normName(w.name)] = wRows.length + 1; wRows.push([i + 1, w.name, w.unit || '인', wageOf(w), w.code || '']); });
  // 자재단가
  const mRows: Cell[][] = [['자재단가'], [], ['No', '품    명', '규    격', '단위', '적용단가', '비    고']];
  Object.values(b.mats).forEach((m, i) => { ref.mat[m.key] = mRows.length + 1; mRows.push([i + 1, m.name, m.spec, m.unit, m.price, '']); });
  // 단가산출총괄표 (단산 · 기계경비 총괄 금액)
  const cRows: Cell[][] = [['단가산출총괄표'], [], ['No', '품    명', '규    격', '단위', '합    계', '노 무 비', '재 료 비', '경    비', '비    고']];
  b.calcs.forEach((c) => {
    const p = calcPrice(b, c), R = cRows.length + 1;
    ref.calc[c.no] = R;
    cRows.push([c.no, c.name, '', c.unit, { f: `F${R}+G${R}+H${R}`, v: p.l + p.m + p.e }, p.l, p.m, p.e, c.lines?.length ? '산출근거 있음' : '']);
  });
  // 일위대가총괄표 줄 번호를 먼저 정한다 (호표끼리 서로 끌어 쓰므로)
  b.units.forEach((u, i) => { ref.unit[u.no] = 4 + i; });
  const d = b.lineDigits ?? 1;
  const rd = (x: string) => `TRUNC(${x},${d})`;
  const uq = qs(N.unitSum), cq = qs(N.calcSum), mq = qs(N.mat), wq = qs(N.wage);
  const uRows: Cell[][] = [['일위대가'], [], ['호표', '품    명', '규    격', '수 량', '단위', '합    계', '', '노 무 비', '', '재 료 비', '', '경    비', '', '비    고'],
    ['', '', '', '', '', '단 가', '금 액', '단 가', '금 액', '단 가', '금 액', '단 가', '금 액', '']];
  const uHead: Record<string, number> = {};
  const uStyle: Record<number, 'group'> = {};
  for (const u of b.units) {
    const calc = units.get(u.no);
    const H = uRows.length + 1;
    uHead[u.no] = H;
    uRows.push([u.no, u.name, u.spec, '', u.unit, '', 0, '', 0, '', 0, '', 0, u.note ?? '']);
    uStyle[uRows.length - 1] = 'group';
    const first = H + 1;
    const keep: number[] = [];
    (calc?.lines ?? []).forEach((lc) => {
      const ln = lc.line, R = uRows.length + 1;
      const cell = (x: number) => x;
      let pI: Cell = '', pK: Cell = '', pM: Cell = '';
      let aI: Cell = { f: rd(`D${R}*H${R}`), v: lc.l }, aK: Cell = { f: rd(`D${R}*J${R}`), v: lc.m }, aM: Cell = { f: rd(`D${R}*L${R}`), v: lc.e };
      let note = ln.note ?? '';
      const p3 = (row: number | undefined, q: string, v: { l: number; m: number; e: number }) => {
        if (!row) { pI = v.l; pK = v.m; pM = v.e; return; }
        pI = { f: `${q}!F${row}`, v: v.l }; pK = { f: `${q}!G${row}`, v: v.m }; pM = { f: `${q}!H${row}`, v: v.e };
      };
      if (ln.kind === 'labor') { const r = ref.wage[normName(ln.ref ?? ln.name)]; pI = r ? { f: `${wq}!D${r}`, v: lc.price } : lc.price; pK = 0; pM = 0; }
      else if (ln.kind === 'mat') {
        const r = ref.mat[ln.ref ?? ''];
        const p: Cell = r ? { f: `${mq}!E${r}`, v: lc.price } : lc.price;
        pI = ln.col === 'l' ? p : 0; pK = !ln.col || ln.col === 'm' ? p : 0; pM = ln.col === 'e' ? p : 0;
      }
      else if (ln.kind === 'unit') { const t = units.get(ln.ref ?? '')?.total ?? { l: 0, m: 0, e: 0 }; p3(ref.unit[ln.ref ?? ''], uq, t); note = note || `${ln.ref} 참조`; }
      else if (ln.kind === 'calc') { const c = b.calcs.find((x) => x.no === ln.ref); const t = c ? calcPrice(b, c) : { l: 0, m: 0, e: 0 }; p3(ref.calc[ln.ref ?? ''], cq, t); note = note || `${ln.ref} 참조`; }
      else if (ln.kind === 'machine') {
        // 시간당 기계경비 (기계경비 화면의 계산값) — 단가는 값으로
        const per = (x: number) => cell(ln.qty ? Math.round((x / ln.qty) * 10) / 10 : 0);
        pI = per(lc.l); pK = per(lc.m); pM = per(lc.e); note = note || `${ln.ref} 기계경비`;
      }
      else if (ln.kind === 'pct') {
        // 앞 줄들의 노무비(재료비·경비·합계) 금액 합 × % — 기준 금액은 넣을 비목의 단가 칸에
        const bc = { l: 'I', m: 'K', e: 'M', t: 'G' }[ln.of ?? 'l'];
        const base: Cell = R > first ? { f: `SUM(${bc}${first}:${bc}${R - 1})`, v: lc.price } : 0;
        const tc = ln.col ?? 'e';
        const amt = (c: 'l' | 'm' | 'e', v: number): Cell => (c === tc ? { f: rd(`D${R}*${{ l: 'H', m: 'J', e: 'L' }[c]}${R}/100`), v } : 0);
        pI = tc === 'l' ? base : ''; pK = tc === 'm' ? base : ''; pM = tc === 'e' ? base : '';
        aI = amt('l', lc.l); aK = amt('m', lc.m); aM = amt('e', lc.e);
      } else {
        // 금액 직접 (fixed — 견적 금액 등 입력값): 수량 1 이면 단가 칸에 금액, 금액 = TRUNC(수량 × 단가)
        const one = ln.qty === 1;
        const c = ln.col ?? 'e';
        pI = one && c === 'l' ? lc.l : ''; pK = one && c === 'm' ? lc.m : ''; pM = one && c === 'e' ? lc.e : '';
        if (!one) { aI = lc.l || ''; aK = lc.m || ''; aM = lc.e || ''; }
        note = note || '금액 직접 (입력값)';
      }
      if (ln.memo) note = [note, '참고 (합계 제외)'].filter(Boolean).join(' · ');
      uRows.push(['', ln.name, ln.spec, ln.qty, ln.unit, ln.kind === 'pct' || ln.kind === 'fixed' ? '' : { f: `H${R}+J${R}+L${R}`, v: (Number(lc.price) || 0) }, { f: `I${R}+K${R}+M${R}`, v: lc.l + lc.m + lc.e }, pI, aI, pK, aK, pM, aM, note]);
      if (!ln.memo) keep.push(R);
    });
    const t = calc?.total ?? { l: 0, m: 0, e: 0 };
    const hr = uRows[H - 1];
    const sum = (c: string) => (keep.length ? `TRUNC(${keep.length === 1 ? `${c}${keep[0]}` : `SUM(${ranges(c, keep)})`},0)` : '0');
    hr[6] = { f: `I${H}+K${H}+M${H}`, v: t.l + t.m + t.e };
    hr[8] = { f: sum('I'), v: t.l }; hr[10] = { f: sum('K'), v: t.m }; hr[12] = { f: sum('M'), v: t.e };
    uRows.push([]);
  }
  const unitQ = qs(N.unit);
  const sRows: Cell[][] = [['일위대가총괄표'], [], ['호표', '품    명', '규    격', '단위', '합    계', '노 무 비', '재 료 비', '경    비', '비    고']];
  b.units.forEach((u) => {
    const R = sRows.length + 1, H = uHead[u.no], t = units.get(u.no)?.total ?? { l: 0, m: 0, e: 0 };
    sRows.push([u.no, u.name, u.spec, u.unit, { f: `F${R}+G${R}+H${R}`, v: t.l + t.m + t.e }, { f: `${unitQ}!I${H}`, v: t.l }, { f: `${unitQ}!K${H}`, v: t.m }, { f: `${unitQ}!M${H}`, v: t.e }, u.note ?? '']);
  });
  const W9 = [10, 30, 24, 6, 14, 14, 14, 14, 16];
  return {
    ref,
    sheets: [
      { name: N.unitSum, rows: sRows, widths: W9, head: [2], colAlign: ctr },
      { name: N.unit, rows: uRows, widths: [10, 30, 22, 9, 6, 11, 13, 11, 13, 11, 13, 11, 13, 16], head: [2, 3], rowStyle: uStyle, colFmt: { 3: FMT_QTY },
        merges: [0, 1, 2, 3, 4, 13].map((c) => ({ s: { r: 2, c }, e: { r: 3, c } })).concat([5, 7, 9, 11].map((c) => ({ s: { r: 2, c }, e: { r: 2, c: c + 1 } }))), colAlign: { 0: 'center', 4: 'center' } },
      { name: N.calcSum, rows: cRows, widths: W9, head: [2], colAlign: ctr },
      { name: N.mat, rows: mRows, widths: [6, 30, 26, 8, 14, 16], head: [2], colAlign: { 0: 'center', 3: 'center' } },
      { name: N.wage, rows: wRows, widths: [6, 24, 8, 14, 16], head: [2], colAlign: { 0: 'center', 2: 'center' } },
    ],
  };
}

/** 내역서 총괄표 — 공종(2단계까지)과 묶음별 금액은 내역서 칸을 끌어 온다 */
export function chongRows(title: string, sheet: Sheet, nae: { name: string; rowOf: Record<string, number>; link: SheetLink }, name: string): SheetSpec {
  const q = qs(nae.name);
  const rows: Cell[][] = [[title], [], ['공종', '품    명', '규    격', '단위', '합    계', '노 무 비', '재 료 비', '경    비', '비    고']];
  const rowStyle: Record<number, 'group' | 'group2' | 'total'> = {};
  for (const sec of sheet.sections) {
    for (const r of flatten(sec.lines)) {
      if (!r.line.children || r.depth > 2 || r.line.memo) continue;
      const R = nae.rowOf[r.line.id], a = r.amount;
      rows.push([r.line.mark, '  '.repeat(r.depth) + r.line.name, r.line.spec, r.line.unit, { f: `${q}!H${R}`, v: a.t }, { f: `${q}!J${R}`, v: a.l }, { f: `${q}!L${R}`, v: a.m }, { f: `${q}!N${R}`, v: a.e }, sec.section === 'cost' && r.depth === 0 ? '원가계산서 경비' : '']);
      if (r.depth === 0) rowStyle[rows.length - 1] = 'group';
    }
    if (sec.section === 'main') {
      const m = sectionAmount(sheet, 'main');
      const nsRow = Number(nae.link.l.replace(/^.*![A-Z]+/, ''));
      rows.push(['', '순   공   사   비', '', '', { f: `${q}!H${nsRow}`, v: m.t }, { f: nae.link.l, v: m.l }, { f: nae.link.m, v: m.m }, { f: nae.link.e, v: m.e }, '']);
      rowStyle[rows.length - 1] = 'total';
    }
  }
  return { name, rows, rowStyle, widths: [6, 34, 22, 6, 16, 16, 16, 16, 14], head: [2], colAlign: { 0: 'center', 3: 'center' } };
}

/**
 * 공사 전체 엑셀 — 설계(원가계산서 · 총괄표 · 내역서) → 착공(낙찰률) → 근거(일위대가 · 단가산출 · 자재 · 노임).
 * 설계 단가는 근거 시트 칸, 착공 단가는 TRUNC(설계 단가 × 낙찰률,0), 설계가 고정 비목은 설계 원가계산서 칸을 끌어 온다.
 */
export function projectBook(st: State): SheetSpec[] {
  const d = baseDocs(st);
  const bb = basisBook(st.basis, d.units);
  const N = { dn: '설계내역서', dc: '설계 원가계산서', dt: '설계 총괄표', sn: '착공내역서', sc: '착공 원가계산서', stt: '착공 총괄표' };
  const B = BASIS_SHEETS;
  const COL3 = { I: 'F', K: 'G', M: 'H' } as const;
  const priceD = (_R: number, col: 'I' | 'K' | 'M', l: Line): string | undefined => {
    if (!l.link || !l.ref) return undefined;
    if (l.ref.startsWith(MAT_REF)) { const r = bb.ref.mat[l.ref.slice(MAT_REF.length)]; return r && col === 'K' ? `${qs(B.mat)}!E${r}` : undefined; }
    const [q, r] = bb.ref.unit[l.ref] ? [qs(B.unitSum), bb.ref.unit[l.ref]] : bb.ref.calc[l.ref] ? [qs(B.calcSum), bb.ref.calc[l.ref]] : ['', 0];
    if (!r) return undefined;
    if (l.asExpense) return col === 'M' ? `${q}!F${r}+${q}!G${r}+${q}!H${r}` : undefined;
    return `${q}!${COL3[col]}${r}`;
  };
  const dn = sheetRows(`설계내역서 — ${st.info.name}`, d.design, N.dn, { price: priceD });
  const keepSec = new Set(d.design.sections.filter((s) => s.section === 'supplied' || s.section === 'waste').flatMap((s) => flatten(s.lines)).map((r) => r.line.id));
  const dq = qs(N.dn);
  // 착공 % 줄: 같은 공종 다른 줄(참고 줄 포함) 금액 칸 × % — 줄 번호는 설계내역서와 같다
  const startPctF = (l: Line) => {
    const fr = d.start.sections.flatMap((s) => flatten(s.lines));
    const me = fr.find((x) => x.line.id === l.id)!;
    const parent = me.ancestors[me.ancestors.length - 1];
    const sib = fr.filter((x) => x.ancestors[x.ancestors.length - 1] === parent && !x.line.children && !x.line.startPct).map((x) => dn.rowOf[x.line.id]);
    const c = { l: 'J', m: 'L', e: 'N', t: 'H' }[l.startPct!.of];
    return fl(`SUM(${ranges(c, sib)})*${l.startPct!.pct}/100`);
  };
  const sn = sheetRows(`착공내역서 — ${st.info.name}`, d.start, N.sn, {
    note: ['', '', { v: '낙찰률', align: 'right', bold: true }, { v: st.bidRate, z: '0.000%', bold: true, color: '1F4E8C' }],
    price: (R, col, l) => (l.startPct ? (col === { l: 'I', m: 'K', e: 'M' }[l.startPct.to] ? startPctF(l) : '0') : l.startUnit ? undefined : keepSec.has(l.id) || l.noRate ? `${dq}!${col}${R}` : `TRUNC(${dq}!${col}${R}*$D$2,0)`),
    remark: (l) => [refText(l.ref), l.startPct ? `착공 금액 × ${l.startPct.pct}%` : l.startUnit ? '착공 단가 고정' : l.noRate ? '낙찰률 미적용' : '', l.memo ? '참고 (합계 제외)' : ''].filter(Boolean).join(' · '),
  });
  const dc = costRows(`설계 원가계산서 — ${st.info.name}`, d.designCost, undefined, dn.link, { name: N.dc });
  const sc = costRows(`착공 원가계산서 — ${st.info.name} (낙찰률 ${+(st.bidRate * 100).toFixed(4)}%)`, d.startCost, undefined, sn.link, { name: N.sc, fixedRef: { name: N.dc, keyRow: dc.keyRow } });
  return [
    dc, chongRows(`설계 내역서 총괄표 — ${st.info.name}`, d.design, { name: N.dn, rowOf: dn.rowOf, link: dn.link }, N.dt), dn,
    sc, chongRows(`착공 내역서 총괄표 — ${st.info.name}`, d.start, { name: N.sn, rowOf: sn.rowOf, link: sn.link }, N.stt), sn,
    ...bb.sheets,
  ];
}
