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

export type Op = '==' | '!=' | '>' | '>=' | '<' | '<=' | 'contains' | 'exists' | 'in' | 'matches';

export function getPath(obj: unknown, p: string): unknown {
  let cur: any = obj;
  for (const part of p.split('.').filter(Boolean)) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function evalCondition(c: Condition, vars: Record<string, any>): boolean {
  if ('all' in c) return c.all.every((x) => evalCondition(x, vars));
  if ('any' in c) return c.any.some((x) => evalCondition(x, vars));
  if ('not' in c) return !evalCondition(c.not, vars);
  const v = getPath(vars, c.path);
  const t = c.value;
  switch (c.op) {
    case '==': return v === t || (v != null && t != null && String(v) === String(t));
    case '!=': return !(v === t || (v != null && t != null && String(v) === String(t)));
    case '>': return Number(v) > Number(t);
    case '>=': return Number(v) >= Number(t);
    case '<': return Number(v) < Number(t);
    case '<=': return Number(v) <= Number(t);
    case 'contains':
      return Array.isArray(v) ? v.includes(t) : typeof v === 'string' && typeof t === 'string' && v.includes(t);
    case 'exists': return v !== undefined && v !== null;
    case 'in': return Array.isArray(t) && t.includes(v as never);
    case 'matches': return typeof v === 'string' && typeof t === 'string' && new RegExp(t, 'i').test(v);
    default: throw new Error(`Toán tử điều kiện không hỗ trợ: ${(c as any).op}`);
  }
}
