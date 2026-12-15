import { describe, expect, it } from 'vitest';
import { mergeItems } from '../auth/move';
const idx = (...m: [string, string][]) => JSON.stringify(m.map(([id, name]) => ({ id, name })));
describe('예전 주소 공사 가져오기', () => {
  const old = { 'naeyuk.projects': idx(['ex', '용암교'], ['a', '가공사']), 'naeyuk.v2': '{"bidRate":0.9}', 'naeyuk.p.a': '{"x":1}', 'naeyuk.cur': 'a' };
  it('새 주소가 비어 있으면 그대로', () => expect(mergeItems({}, old)).toEqual(old));
  it('예전 주소가 비어 있으면 아무것도 안 함', () => expect(mergeItems({ 'naeyuk.v2': '{}' }, {})).toEqual({}));
  it('새 주소에 공사가 있으면 덮어쓰지 않고 더함', () => {
    const now = { 'naeyuk.projects': idx(['ex', '용암교'], ['b', '나공사']), 'naeyuk.v2': '{}', 'naeyuk.p.b': '{"y":2}', 'naeyuk.cur': 'b' };
    const r = mergeItems(now, old);
    expect(Object.keys(r).sort()).toEqual(['naeyuk.p.a', 'naeyuk.p.moved-example', 'naeyuk.projects']);
    expect(JSON.parse(r['naeyuk.projects']).map((m: { id: string }) => m.id)).toEqual(['ex', 'b', 'a', 'moved-example']);
    expect(JSON.parse(r['naeyuk.p.moved-example']).bidRate).toBe(0.9);
  });
  it('같은 공사 id는 지금 것을 남김', () => expect(mergeItems({ 'naeyuk.projects': idx(['a', '새것']), 'naeyuk.p.a': '{"x":9}', 'naeyuk.v2': '{"bidRate":0.9}' }, old)['naeyuk.p.a']).toBeUndefined());
});
