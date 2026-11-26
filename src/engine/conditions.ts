/**
 * Điều kiện rẽ nhánh dạng dữ liệu (không dùng eval để an toàn và dễ sửa trong JSON):
 *   { "path": "rowCount", "op": ">", "value": 0 }
 *   { "all": [ ...điều kiện ] }   { "any": [ ...điều kiện ] }   { "not": điều kiện }
 */
export type Condition =
  | { path: string; op: Op; value?: unknown }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export type Op =
  | '==' | '!=' | '>' | '>=' | '<' | '<='
  | 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte'
  | 'contains' | 'exists' | 'in' | 'matches';

export function getPath(obj: unknown, p: string): unknown {
  let cur: any = obj;
  for (const part of p.split('.').filter(Boolean)) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

function cmpNum(v: unknown, t: unknown, fn: (a: number, b: number) => boolean): boolean {
  if (v == null || t == null || typeof v === 'boolean' || typeof t === 'boolean' || v === '' || t === '') return false;
  const a = Number(v);
  const b = Number(t);
  return Number.isFinite(a) && Number.isFinite(b) && fn(a, b);
}

export function evalCondition(c: Condition, vars: Record<string, any>): boolean {
  if ('all' in c) return c.all.every((x) => evalCondition(x, vars));
  if ('any' in c) return c.any.some((x) => evalCondition(x, vars));
  if ('not' in c) return !evalCondition(c.not, vars);
  const v = getPath(vars, c.path);
  const t = c.value;
  switch (c.op) {
    case '==':
    case 'eq': return v === t || (v != null && t != null && String(v) === String(t));
    case '!=':
    case 'ne': return !(v === t || (v != null && t != null && String(v) === String(t)));
    case '>':
    case 'gt': return cmpNum(v, t, (a, b) => a > b);
    case '>=':
    case 'gte': return cmpNum(v, t, (a, b) => a >= b);
    case '<':
    case 'lt': return cmpNum(v, t, (a, b) => a < b);
    case '<=':
    case 'lte': return cmpNum(v, t, (a, b) => a <= b);
    case 'contains':
      return Array.isArray(v) ? v.includes(t) : typeof v === 'string' && typeof t === 'string' && v.includes(t);
    case 'exists': return v !== undefined && v !== null;
    case 'in': return Array.isArray(t) && t.includes(v as never);
    case 'matches': return typeof v === 'string' && typeof t === 'string' && new RegExp(t, 'i').test(v);
    default: throw new Error(`Toán tử điều kiện không hỗ trợ: ${(c as any).op}`);
  }
}
