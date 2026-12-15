// 주소가 gw.worknium.co.kr/estimation → www.worknium.co.kr/estimation 으로 바뀌면서, 예전 주소(브라우저)에 저장된 공사를 한 번 가져옴
//   브라우저 저장소는 주소마다 따로라서, 예전 주소의 move.html 을 안 보이게 열어 받아 옴. 예전 주소 쪽은 지우지 않음
const OLD = 'https://gw.worknium.co.kr', NEW = 'www.worknium.co.kr', DONE = 'naeyuk-moved';
const IDX = 'naeyuk.projects', EX = 'naeyuk.v2';
type Items = Record<string, string>;
type Meta = { id: string; name: string };
const parse = <T,>(s: string | undefined | null): T | null => { try { return JSON.parse(s ?? 'null') as T; } catch { return null; } };

/** 지금 저장소(now)에 예전 것(old)을 더할 때 새로 써야 할 것만. 지금 있는 공사는 덮어쓰지 않음 */
export function mergeItems(now: Items, old: Items): Items {
  if (!old[IDX] && !old[EX]) return {};
  if (!now[IDX] && !now[EX]) return { ...old };
  const out: Items = {};
  const list = parse<Meta[]>(now[IDX]) ?? [], olds = parse<Meta[]>(old[IDX]) ?? [];
  const add: Meta[] = [];
  for (const m of olds) {
    const k = `naeyuk.p.${m.id}`;
    if (!old[k] || now[k]) continue;
    out[k] = old[k]; add.push(m);
  }
  // 예시 공사는 주소마다 같은 이름으로 저장됨 → 내용이 다르면 따로 한 공사로
  if (old[EX] && !now[EX]) out[EX] = old[EX];
  else if (old[EX] && old[EX] !== now[EX] && !now['naeyuk.p.moved-example']) {
    const j = parse<{ info?: { name?: string } }>(old[EX]);
    const exMeta = olds.find((m) => !old[`naeyuk.p.${m.id}`]);
    if (j && exMeta) {
      const name = `${j.info?.name ?? exMeta.name} (예전 주소)`;
      out['naeyuk.p.moved-example'] = JSON.stringify({ ...j, info: { ...exMeta, ...j.info, id: 'moved-example', name } });
      add.push({ ...exMeta, id: 'moved-example', name });
    }
  }
  if (add.length) out[IDX] = JSON.stringify([...list, ...add.filter((m) => !list.some((x) => x.id === m.id))]);
  return out;
}

function ask(): Promise<Items> {
  return new Promise((res, rej) => {
    const f = document.createElement('iframe');
    const end = (fn: () => void) => { clearTimeout(t); removeEventListener('message', on); f.remove(); fn(); };
    const on = (e: MessageEvent) => {
      if (e.origin !== OLD || e.source !== f.contentWindow) return;
      if (e.data?.type === 'naeyuk-move-ready') f.contentWindow!.postMessage('naeyuk-move?', OLD);
      if (e.data?.type === 'naeyuk-move') end(() => res(e.data.items as Items));
    };
    const t = setTimeout(() => end(() => rej(new Error('timeout'))), 10000);
    addEventListener('message', on);
    f.style.display = 'none'; f.src = `${OLD}/estimation/move.html`;
    document.body.append(f);
  });
}

/** 프로그램을 띄우기 전에 부름. 실패하면 알리고, 다음에 열 때 다시 시도 */
export async function moveFromOldAddress() {
  if (location.hostname !== NEW || localStorage.getItem(DONE)) return;
  const wrote: string[] = [], before: Items = {};
  try {
    const old = await ask();
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; if (k.startsWith('naeyuk.')) before[k] = localStorage.getItem(k)!; }
    const add = mergeItems(before, old);
    for (const [k, v] of Object.entries(add)) { wrote.push(k); localStorage.setItem(k, v); }
    localStorage.setItem(DONE, new Date().toISOString());
  } catch {
    for (const k of wrote) { if (k in before) localStorage.setItem(k, before[k]); else localStorage.removeItem(k); }   // 반만 들어간 것은 되돌림
    alert('예전 주소에 저장된 공사를 아직 가져오지 못했어요.\n지워진 것은 아니에요. 다음에 열 때 다시 가져옵니다.');
  }
}
