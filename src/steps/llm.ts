import { CancelledError, WorkError, type StepFn } from '../engine/types';
import { docViDu, llmDocNoiDung } from '../llm/doc-don';
import { LlmLoi } from '../llm/ollama';
import { files } from '../paths';

/**
 * Bước "LLM đọc nội dung đơn" (CHỈ ĐỌC, không đụng trang web): gửi nội dung đơn cho LLM chạy CỤC BỘ (Ollama trên máy này),
 * kiểm chứng kết quả với văn bản gốc rồi gắn vào `ctx.vars.don.llm` (luu_ho_so lưu cùng hồ sơ, bộ luật dùng làm dữ kiện tham khảo).
 * LLM tắt / Ollama chưa chạy / lỗi → chỉ cảnh báo và đi tiếp: bộ luật vẫn chạy như khi không có LLM (không bao giờ chặn lượt chạy).
 */
export const llm_doc_don: StepFn = async (ctx) => {
  const don = ctx.vars.don;
  if (!don) throw new WorkError('no_don', 'Chưa có dữ liệu đơn để LLM đọc (cần read_don trước).', undefined, 'error');
  if (!ctx.settings.llmBat) return { message: 'LLM local đang tắt (Cài đặt → llmBat): bỏ qua.' };
  const text: string | null = typeof don.noiDung?.text === 'string' && don.noiDung.text.trim() ? don.noiDung.text : null;
  if (!text) { ctx.log.info('LLM: đơn chưa có nội dung (ô Nội dung đơn trống) nên không đọc.'); return { message: 'Không có nội dung đơn.' }; }

  const viDu = docViDu(files.llmViDu);
  const ac = new AbortController();
  const iv = setInterval(() => { try { ctx.checkCancel(); } catch { ac.abort(); } }, 500);
  try {
    const kq = await llmDocNoiDung({ url: ctx.settings.llmUrl, model: ctx.settings.llmModel, timeoutMs: ctx.settings.llmTimeoutMs }, text, viDu, ac.signal);
    don.llm = kq;
    const ba = kq.ban_an_de_nghi;
    const tom = `thủ tục ${kq.thu_tuc}${ba?.so ? `, bản án đề nghị ${ba.so}${ba.cap !== 'khong_ro' ? ` (${ba.cap})` : ''}` : ''}`;
    ctx.log.info(`LLM (${kq.model}, ${Math.round(kq.ms / 1000)} giây, ${viDu.length} ví dụ mẫu): ${tom}${kq.bo_qua.length ? `; đã bỏ ${kq.bo_qua.length} giá trị không kiểm chứng được` : ''}.`);
    return { message: `LLM: ${tom}` };
  } catch (e) {
    ctx.checkCancel(); // bị hủy giữa chừng → ném CancelledError của engine
    if (e instanceof CancelledError) throw e;
    const msg = e instanceof LlmLoi ? e.message : `Lỗi khi gọi LLM: ${(e as Error).message}`;
    ctx.log.warn(`${msg} Bỏ qua bước LLM, bộ luật vẫn chạy như bình thường.`, undefined, 'system');
    return { message: 'LLM lỗi: bỏ qua.' };
  } finally {
    clearInterval(iv);
  }
};
