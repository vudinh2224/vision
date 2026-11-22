import fs from 'node:fs';
import path from 'node:path';
import { validateFlow } from './engine/engine';
import type { FlowDef } from './engine/types';
import { dirs } from './paths';

const safeId = (id: string) => /^[a-zA-Z0-9_-]{1,60}$/.test(id);

/** Chép các quy trình mặc định sang data/flows nếu chưa có (để bạn sửa thoải mái mà không mất bản gốc). */
export function seedFlows(): void {
  if (!fs.existsSync(dirs.defaultFlows)) return;
  for (const f of fs.readdirSync(dirs.defaultFlows)) {
    if (!f.endsWith('.json')) continue;
    const dest = path.join(dirs.flows, f);
    if (!fs.existsSync(dest)) fs.copyFileSync(path.join(dirs.defaultFlows, f), dest);
  }
}

export function listFlows(): { id: string; name: string; description?: string; valid: boolean }[] {
  const out: { id: string; name: string; description?: string; valid: boolean }[] = [];
  for (const f of fs.readdirSync(dirs.flows).sort()) {
    if (!f.endsWith('.json')) continue;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dirs.flows, f), 'utf8'));
      out.push({ id: path.basename(f, '.json'), name: j.name ?? f, description: j.description, valid: validateFlow(j).length === 0 });
    } catch {
      out.push({ id: path.basename(f, '.json'), name: `${f} (JSON hỏng)`, valid: false });
    }
  }
  return out;
}

export function readFlowText(id: string): string {
  if (!safeId(id)) throw new Error('id quy trình không hợp lệ');
  return fs.readFileSync(path.join(dirs.flows, id + '.json'), 'utf8');
}

export function readFlow(id: string): FlowDef {
  return JSON.parse(readFlowText(id)) as FlowDef;
}

/** Lưu nếu hợp lệ; trả về danh sách lỗi nếu không. */
export function saveFlowText(id: string, text: string): string[] {
  if (!safeId(id)) return ['id quy trình không hợp lệ'];
  let j: any;
  try {
    j = JSON.parse(text);
  } catch (e) {
    return [`JSON sai cú pháp: ${(e as Error).message}`];
  }
  const errs = validateFlow(j);
  if (errs.length) return errs;
  fs.writeFileSync(path.join(dirs.flows, id + '.json'), JSON.stringify(j, null, 2));
  return [];
}

export function resetFlow(id: string): boolean {
  if (!safeId(id)) return false;
  const src = path.join(dirs.defaultFlows, id + '.json');
  if (!fs.existsSync(src)) return false;
  fs.copyFileSync(src, path.join(dirs.flows, id + '.json'));
  return true;
}
