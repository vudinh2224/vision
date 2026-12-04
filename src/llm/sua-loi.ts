import { chiDoiDinhDang } from '../util/nhap-lieu';
import { goiOllamaJson, type LlmCauHinh } from './ollama';

/**
 * LLM cục bộ đề xuất cách sửa MỘT ô chữ mà e-QLTA báo lỗi khi bấm "Lưu thông tin" (vd định dạng).
 * LLM chỉ được đổi cách viết/bỏ bớt ký tự; code kiểm chứng bằng chiDoiDinhDang — đề xuất thêm thông tin mới bị bỏ.
 */
export function taoPromptSuaLoi(o: { nhan: string; giaTri: string; loi: string }): string {
  return `Bạn giúp thư ký Tòa án sửa một ô trong phần mềm quản lý đơn. Khi bấm Lưu, phần mềm báo lỗi ở ô này.
- Nhãn ô: "${o.nhan.slice(0, 80)}"
- Giá trị hiện tại: "${o.giaTri.slice(0, 300)}"
- Thông báo lỗi: "${o.loi.slice(0, 200)}"
Hãy sửa giá trị cho đúng định dạng phần mềm yêu cầu. CHỈ được bỏ bớt ký tự hoặc đổi cách viết (dấu chấm, khoảng trắng, gạch ngang, chữ hoa/thường); KHÔNG được thêm thông tin không có trong giá trị hiện tại.
Trả về MỘT đối tượng JSON: {"gia_tri_moi": "..."}. Không sửa được thì {"gia_tri_moi": ""}.`;
}

export async function llmSuaGiaTri(cfg: LlmCauHinh, o: { nhan: string; giaTri: string; loi: string }, signal?: AbortSignal): Promise<{ giaTri: string | null; ms: number; boQua?: string }> {
  const { json, ms } = await goiOllamaJson(cfg, taoPromptSuaLoi(o), signal);
  const moi = typeof (json as any)?.gia_tri_moi === 'string' ? String((json as any).gia_tri_moi).trim() : '';
  if (!moi) return { giaTri: null, ms };
  if (!chiDoiDinhDang(o.giaTri, moi)) return { giaTri: null, ms, boQua: `"${moi.slice(0, 60)}" thêm thông tin không có trong giá trị cũ` };
  return { giaTri: moi, ms };
}
