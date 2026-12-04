import fs from 'node:fs';
import { goiOllamaJson, type LlmCauHinh } from './ollama';

/**
 * LLM local đọc NỘI DUNG ĐƠN để rút ra các dữ kiện cần hiểu ngữ nghĩa (luật từ khóa hay sai, vd đơn 5710 có cụm "tình tiết mới" nhưng là GĐT;
 * đơn 5708 OCR điền nhầm bản án sơ thẩm trong khi đơn đề nghị xem xét bản án phúc thẩm – hệ thật 02/12).
 *
 * Nguyên tắc: LLM chỉ là MỘT NGUỒN DỮ KIỆN, không quyết định hướng xử lý. Mọi giá trị LLM trả về đều được code KIỂM CHỨNG với văn bản gốc:
 *  - căn cứ trích dẫn phải có nguyên văn trong đơn; số bản án phải có trong đơn; NGÀY không lấy từ LLM (LLM hay bịa ngày) mà code tự tìm
 *    ngày đứng ngay sau số bản án đó trong đơn; cấp xét xử suy từ hậu tố số bản án (…PT/…ST) khi có.
 *  - giá trị không kiểm chứng được bị bỏ và ghi vào `bo_qua` để biết LLM đã sai chỗ nào.
 * Học dần: mỗi khi Phong lưu đơn, thủ tục/bản án Phong nhập thành một VÍ DỤ ĐÃ XÁC NHẬN (data/llm-vi-du.jsonl, chỉ trên máy này),
 * vài ví dụ gần nhất được đưa vào lời nhắc ở các lần sau.
 */
export const PHIEN_BAN_LLM_DOC_DON = 'llm-doc-don/1';

export type ThuTucLlm = 'giam_doc_tham' | 'tai_tham' | 'ca_hai' | 'khong_ro';
export type CapLlm = 'so_tham' | 'phuc_tham' | 'giam_doc_tham' | 'khong_ro';
export interface LlmDocDon {
  phienBan: string;
  model: string;
  ms: number;
  soViDu: number;
  thu_tuc: ThuTucLlm;
  can_cu_thu_tuc: string | null;
  ban_an_de_nghi: { so: string | null; ngay_iso: string | null; cap: CapLlm } | null;
  gui_vien_kiem_sat: boolean | null;
  /** Các giá trị LLM trả về nhưng không kiểm chứng được với văn bản đơn (đã bỏ). */
  bo_qua: string[];
}
export interface ViDuLlm { t: string; noiDung: string; thu_tuc: Exclude<ThuTucLlm, 'khong_ro'>; so_ban_an?: string | null; nguon: string }

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
const gon = (s: string) => fold(s).replace(/\s+/g, '');
const THU_TUC: ThuTucLlm[] = ['giam_doc_tham', 'tai_tham', 'ca_hai', 'khong_ro'];
const CAP: CapLlm[] = ['so_tham', 'phuc_tham', 'giam_doc_tham', 'khong_ro'];
const MAX_KY_TU = 6000;

export function taoPrompt(noiDung: string, viDu: ViDuLlm[]): string {
  const vd = viDu.map((x, i) => `Ví dụ ${i + 1} (thư ký đã xác nhận):\nNỘI DUNG: """${x.noiDung.slice(0, 700)}"""\nKẾT QUẢ ĐÚNG: {"thu_tuc":"${x.thu_tuc}"${x.so_ban_an ? `,"ban_an_de_nghi":{"so":"${x.so_ban_an}"}` : ''}}`).join('\n\n');
  // Không viết mẫu kiểu "a|b|c": hệ thật 02/12 mô hình chép nguyên chuỗi "giam_doc_tham|tai_tham|ca_hai|" và nối hai số bản án bằng "|".
  return `Bạn là trợ lý thư ký Tòa án nhân dân tối cao (Việt Nam). Đọc NỘI DUNG ĐƠN rồi trả về MỘT đối tượng JSON gồm 4 trường:
- "thu_tuc": chọn ĐÚNG MỘT giá trị trong: "giam_doc_tham", "tai_tham", "ca_hai", "khong_ro".
  "tai_tham" chỉ khi đơn yêu cầu RÕ thủ tục tái thẩm; "ca_hai" khi đơn yêu cầu cả giám đốc thẩm và tái thẩm; đơn đề nghị xem xét lại bản án/quyết định đã có hiệu lực mà không nêu thủ tục → "giam_doc_tham"; không đủ thông tin → "khong_ro".
- "can_cu_thu_tuc": trích NGUYÊN VĂN một cụm ngắn (≤20 từ) trong đơn làm căn cứ; không có thì "".
- "ban_an_de_nghi": đối tượng {"so": ..., "cap": ...}. "so" là ĐÚNG MỘT số bản án/quyết định mà người viết đơn đề nghị xem xét lại — bản án/quyết định CUỐI CÙNG đã có hiệu lực (đơn nhắc cả sơ thẩm và phúc thẩm thì lấy số phúc thẩm); chép đúng như trong đơn; đơn không ghi số thì "". "cap" chọn ĐÚNG MỘT trong: "so_tham", "phuc_tham", "giam_doc_tham", "khong_ro".
- "gui_vien_kiem_sat": true nếu chính đơn ghi "kính gửi Viện kiểm sát", ngược lại false.
Chỉ dùng thông tin có trong đơn, KHÔNG tự đặt ra số hay ngày. Không giải thích thêm.
Mẫu định dạng (giá trị chỉ minh họa): {"thu_tuc":"giam_doc_tham","can_cu_thu_tuc":"đề nghị xem xét lại bản án phúc thẩm","ban_an_de_nghi":{"so":"12/2025/DS-PT","cap":"phuc_tham"},"gui_vien_kiem_sat":false}`
    + `
${vd ? `\n${vd}\n` : ''}
NỘI DUNG ĐƠN:
"""${noiDung.slice(0, MAX_KY_TU)}"""`;
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Tìm số bản án trong văn bản (bỏ qua khoảng trắng, hoa/thường); trả về vị trí kết thúc trong văn bản gốc hoặc -1. */
function timSo(text: string, so: string): number {
  const chu = so.replace(/\s+/g, '').split('');
  if (chu.length < 3) return -1;
  const m = new RegExp(chu.map(escRe).join('\\s*'), 'i').exec(text);
  return m ? m.index + m[0].length : -1;
}

/** Ngày đứng ngay sau số bản án ("số 494/2026/HS-PT ngày 12/5/2026"). Không có thì null – KHÔNG dùng ngày LLM đưa ra. */
function ngaySauSo(text: string, viTriSau: number): string | null {
  const m = /^[^.;\n]{0,40}?ng[aà]y\s*(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})/i.exec(text.slice(viTriSau, viTriSau + 80));
  if (!m) return null;
  const d = Number(m[1]); const mo = Number(m[2]);
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
  return `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function capTheoSo(so: string): CapLlm | null {
  const k = gon(so);
  if (/(^|[-/])(\w*pt)$/.test(k)) return 'phuc_tham';
  if (/(^|[-/])(\w*st)$/.test(k)) return 'so_tham';
  if (/gdt$/.test(k)) return 'giam_doc_tham';
  return null;
}

/** Hàm thuần: chuẩn hóa + kiểm chứng kết quả thô của LLM với văn bản đơn. */
export function kiemChung(raw: unknown, noiDung: string, meta: { model: string; ms: number; soViDu: number }): LlmDocDon {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const bo_qua: string[] = [];
  const thu_tuc: ThuTucLlm = THU_TUC.includes(r.thu_tuc) ? r.thu_tuc : 'khong_ro';
  if (r.thu_tuc !== undefined && !THU_TUC.includes(r.thu_tuc)) bo_qua.push(`thu_tuc="${String(r.thu_tuc).slice(0, 30)}"`);
  let can_cu_thu_tuc: string | null = typeof r.can_cu_thu_tuc === 'string' && r.can_cu_thu_tuc.trim() ? r.can_cu_thu_tuc.trim().slice(0, 200) : null;
  if (can_cu_thu_tuc && !fold(noiDung).includes(fold(can_cu_thu_tuc))) { bo_qua.push('can_cu_thu_tuc (không có nguyên văn trong đơn)'); can_cu_thu_tuc = null; }

  let ban_an_de_nghi: LlmDocDon['ban_an_de_nghi'] = null;
  const ba = r.ban_an_de_nghi && typeof r.ban_an_de_nghi === 'object' ? r.ban_an_de_nghi : null;
  if (ba) {
    let so: string | null = typeof ba.so === 'string' && ba.so.trim() ? ba.so.trim().slice(0, 60).replace(/^(bản án|quyết định|ba|qđ)?\s*(phúc thẩm|sơ thẩm)?\s*(số)?\s*:?\s*/i, '').trim() || null : null;
    let viTri = -1;
    if (so) { viTri = timSo(noiDung, so); if (viTri < 0) { bo_qua.push(`ban_an_de_nghi.so="${so}" (không có trong đơn)`); so = null; } }
    if (typeof ba.ngay === 'string' && ba.ngay.trim()) bo_qua.push('ban_an_de_nghi.ngay (không lấy ngày từ LLM; code tự tìm ngày cạnh số bản án)');
    const capLlm: CapLlm = CAP.includes(ba.cap) ? ba.cap : 'khong_ro';
    const capSo = so ? capTheoSo(so) : null;
    if (capSo && capLlm !== 'khong_ro' && capSo !== capLlm) bo_qua.push(`ban_an_de_nghi.cap="${capLlm}" (hậu tố số bản án cho ${capSo})`);
    if (so || capLlm !== 'khong_ro') ban_an_de_nghi = { so, ngay_iso: so && viTri >= 0 ? ngaySauSo(noiDung, viTri) : null, cap: capSo ?? capLlm };
  }
  const gui_vien_kiem_sat = typeof r.gui_vien_kiem_sat === 'boolean' ? r.gui_vien_kiem_sat : null;
  return { phienBan: PHIEN_BAN_LLM_DOC_DON, model: meta.model, ms: meta.ms, soViDu: meta.soViDu, thu_tuc, can_cu_thu_tuc, ban_an_de_nghi, gui_vien_kiem_sat, bo_qua };
}

export async function llmDocNoiDung(cfg: LlmCauHinh, noiDung: string, viDu: ViDuLlm[], signal?: AbortSignal): Promise<LlmDocDon> {
  const { json, ms } = await goiOllamaJson(cfg, taoPrompt(noiDung, viDu), signal);
  return kiemChung(json, noiDung, { model: cfg.model, ms, soViDu: viDu.length });
}

/** Đọc tối đa n ví dụ đã xác nhận gần nhất (mỗi loại thủ tục có mặt nếu có, để LLM thấy cả GĐT lẫn tái thẩm). File hỏng dòng nào bỏ dòng đó. */
export function docViDu(file: string, n = 4): ViDuLlm[] {
  if (!fs.existsSync(file)) return [];
  const all: ViDuLlm[] = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { const x = JSON.parse(line); if (x && typeof x.noiDung === 'string' && THU_TUC.includes(x.thu_tuc) && x.thu_tuc !== 'khong_ro') all.push(x); } catch { /* dòng hỏng: bỏ */ }
  }
  const moiNhat = all.reverse();
  const chon: ViDuLlm[] = [];
  for (const loai of ['tai_tham', 'ca_hai', 'giam_doc_tham'] as const) { const x = moiNhat.find((v) => v.thu_tuc === loai); if (x) chon.push(x); }
  for (const x of moiNhat) { if (chon.length >= n) break; if (!chon.includes(x)) chon.push(x); }
  return chon.slice(0, n);
}

/** Ghi một ví dụ đã xác nhận (chỉ trên máy này). Trùng nội dung thì không ghi lại. */
export function ghiViDu(file: string, vd: Omit<ViDuLlm, 't'>): boolean {
  const k = gon(vd.noiDung).slice(0, 400);
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').split(/\r?\n/).some((l) => { try { return gon(JSON.parse(l).noiDung ?? '').slice(0, 400) === k; } catch { return false; } })) return false;
  fs.appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), ...vd, noiDung: vd.noiDung.slice(0, 2000) }) + '\n');
  return true;
}
