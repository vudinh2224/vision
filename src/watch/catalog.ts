import fs from 'node:fs';
import path from 'node:path';
import { files, ROOT } from '../paths';

export type NoticeClass = 'transient' | 'cosmetic' | 'session' | 'fatal' | 'unknown' | 'info';
export interface Notice { kind: 'message' | 'notification' | 'modal' | 'empty'; level: 'error' | 'warning' | 'success' | 'info' | 'loading'; text: string; t: number; }
export interface CatalogEntry { id: string; match: { regex: string; flags?: string; level?: string }; class: Exclude<NoticeClass, 'unknown' | 'info'>; note: string; }
export interface Classification { class: NoticeClass; entryId?: string; }

export function loadCatalog(): CatalogEntry[] {
  const read = (f: string): CatalogEntry[] => { try { const x = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(x) ? x : []; } catch { return []; } };
  const all = read(path.join(ROOT, 'catalog', 'notices.default.json'));
  const user = read(files.noticesUser);
  const byId = new Map(all.map((x) => [x.id, x])); for (const x of user) if (x && x.id) byId.set(x.id, x);
  return [...byId.values()];
}
export function classify(notice: Pick<Notice, 'text' | 'level'>, entries = loadCatalog()): Classification {
  for (const e of entries) { try { if ((!e.match.level || e.match.level === notice.level) && new RegExp(e.match.regex, e.match.flags).test(notice.text.replace(/\s+/g, ' ').trim())) return { class: e.class, entryId: e.id }; } catch { /* mục catalog sai bị bỏ qua */ } }
  return ['success', 'info', 'loading'].includes(notice.level) ? { class: 'info' } : { class: 'unknown' };
}
export function validateCatalog(input: unknown): string[] {
  if (!Array.isArray(input)) return ['Danh mục phải là một mảng JSON.'];
  const ids = new Set<string>(); const errors: string[] = [];
  for (const [i, x] of input.entries()) { const e = x as Partial<CatalogEntry>; if (!e || typeof e.id !== 'string' || !e.id) errors.push(`Mục ${i + 1}: thiếu id.`); else if (ids.has(e.id)) errors.push(`Mục ${i + 1}: id bị trùng.`); else ids.add(e.id); if (!e.match || typeof e.match.regex !== 'string') errors.push(`Mục ${i + 1}: thiếu match.regex.`); else { try { new RegExp(e.match.regex, e.match.flags); } catch { errors.push(`Mục ${i + 1}: regex không hợp lệ.`); } } if (!['transient', 'cosmetic', 'session', 'fatal'].includes(String(e.class))) errors.push(`Mục ${i + 1}: class không hợp lệ.`); }
  return errors;
}
