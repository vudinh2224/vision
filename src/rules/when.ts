import { evalCondition, getPath, type Condition } from '../engine/conditions';
import type { WhenCondition } from './types';

export { getPath };

const ALLOWED_OPS = new Set(['eq', 'ne', 'in', 'contains', 'gt', 'gte', 'lt', 'lte', 'exists']);
const OPS_NEED_VALUE = new Set(['eq', 'ne', 'in', 'contains', 'gt', 'gte', 'lt', 'lte']);

/** Kiểm tra cú pháp điều kiện `when` của một luật; trả về danh sách lỗi tiếng Việt có gắn id luật. */
export function validateWhen(cond: unknown, ruleId: string, loc = 'when'): string[] {
  const prefix = `Luật "${ruleId}" (${loc})`;
  if (!cond || typeof cond !== 'object' || Array.isArray(cond)) {
    return [`${prefix}: điều kiện phải là đối tượng JSON.`];
  }
  const obj = cond as Record<string, unknown>;
  const keys = Object.keys(obj);
  const groupKeys = ['all', 'any', 'not'].filter((k) => k in obj);

  if (groupKeys.length > 1) {
    return [`${prefix}: không được dùng đồng thời nhiều từ khóa (${groupKeys.join(', ')}).`];
  }

  if ('all' in obj || 'any' in obj) {
    const key = 'all' in obj ? 'all' : 'any';
    if (keys.some((k) => k !== key)) {
      return [`${prefix}: nhóm "${key}" không được chứa khóa thừa.`];
    }
    const list = obj[key];
    if (!Array.isArray(list) || list.length === 0) {
      return [`${prefix}: "${key}" phải là mảng không rỗng.`];
    }
    return list.flatMap((item, idx) => validateWhen(item, ruleId, `${loc}.${key}[${idx}]`));
  }

  if ('not' in obj) {
    if (keys.some((k) => k !== 'not')) {
      return [`${prefix}: nhóm "not" không được chứa khóa thừa.`];
    }
    return validateWhen(obj.not, ruleId, `${loc}.not`);
  }

  const errors: string[] = [];
  if (typeof obj.path !== 'string' || !obj.path.trim()) {
    errors.push(`${prefix}: thiếu "path" hợp lệ.`);
  }
  if (typeof obj.op !== 'string' || !ALLOWED_OPS.has(obj.op)) {
    errors.push(`${prefix}: toán tử "op" không hợp lệ ("${String(obj.op ?? '')}"). Chỉ hỗ trợ: ${[...ALLOWED_OPS].join(', ')}.`);
  } else {
    if (OPS_NEED_VALUE.has(obj.op) && !('value' in obj)) {
      errors.push(`${prefix}: toán tử "${obj.op}" cần có trường "value".`);
    }
    if (obj.op === 'in' && !Array.isArray(obj.value)) {
      errors.push(`${prefix}: toán tử "in" yêu cầu "value" phải là mảng.`);
    }
  }
  return errors;
}

/** Rút toàn bộ đường dẫn dữ kiện mà điều kiện `when` phụ thuộc vào. */
export function extractPaths(cond: WhenCondition): string[] {
  if ('all' in cond) return cond.all.flatMap(extractPaths);
  if ('any' in cond) return cond.any.flatMap(extractPaths);
  if ('not' in cond) return extractPaths(cond.not);
  return [cond.path];
}

/** Đánh giá điều kiện `when` trên `facts` (tái dùng bộ đánh giá chuẩn ở src/engine/conditions.ts). */
export function evalWhen(cond: WhenCondition, facts: Record<string, any>, ruleId: string): boolean {
  const errs = validateWhen(cond, ruleId);
  if (errs.length > 0) {
    throw new Error(errs.join(' '));
  }
  return evalCondition(cond as Condition, facts);
}
