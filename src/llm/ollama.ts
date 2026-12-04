/**
 * Gọi LLM chạy CỤC BỘ qua Ollama (http://127.0.0.1:11434). Không thêm thư viện: dùng fetch có sẵn của Node.
 * Dữ liệu đơn là dữ liệu thật → CHỈ được gửi tới máy này: địa chỉ không phải loopback bị từ chối (không có ngoại lệ).
 */
export interface LlmCauHinh { url: string; model: string; timeoutMs: number }

export function laDiaChiNoiBo(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname);
  } catch { return false; }
}

export class LlmLoi extends Error {
  constructor(public code: 'khong_noi_bo' | 'khong_ket_noi' | 'het_gio' | 'http' | 'khong_phai_json', message: string) { super(message); }
}

/** Gửi một lời nhắc, yêu cầu trả về JSON (format:'json', nhiệt độ 0 để ổn định). Trả về đối tượng đã parse + thời gian (ms). */
export async function goiOllamaJson(cfg: LlmCauHinh, prompt: string, signal?: AbortSignal): Promise<{ json: unknown; ms: number }> {
  if (!laDiaChiNoiBo(cfg.url)) throw new LlmLoi('khong_noi_bo', `Địa chỉ LLM "${cfg.url}" không phải máy này (127.0.0.1/localhost): Vision không gửi nội dung đơn ra ngoài.`);
  const t0 = Date.now();
  const ac = new AbortController();
  const hetGio = setTimeout(() => ac.abort(), cfg.timeoutMs);
  const huy = () => ac.abort();
  signal?.addEventListener('abort', huy);
  let res: Response;
  try {
    res = await fetch(new URL('/api/generate', cfg.url), {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: ac.signal,
      body: JSON.stringify({ model: cfg.model, prompt, format: 'json', stream: false, options: { temperature: 0, num_ctx: 8192 } }),
    });
  } catch (e) {
    if (ac.signal.aborted && !signal?.aborted) throw new LlmLoi('het_gio', `LLM không trả lời trong ${Math.round(cfg.timeoutMs / 1000)} giây.`);
    if (signal?.aborted) throw new LlmLoi('het_gio', 'Đã hủy lời gọi LLM.');
    throw new LlmLoi('khong_ket_noi', `Không kết nối được Ollama tại ${cfg.url} (${(e as Error).message}). Kiểm tra Ollama đã chạy chưa.`);
  } finally {
    clearTimeout(hetGio);
    signal?.removeEventListener('abort', huy);
  }
  const body = await res.text();
  if (!res.ok) throw new LlmLoi('http', `Ollama trả lỗi HTTP ${res.status}: ${body.slice(0, 200)}`);
  let outer: any;
  try { outer = JSON.parse(body); } catch { throw new LlmLoi('khong_phai_json', 'Phản hồi của Ollama không phải JSON.'); }
  try { return { json: JSON.parse(String(outer?.response ?? '')), ms: Date.now() - t0 }; }
  catch { throw new LlmLoi('khong_phai_json', `LLM không trả về JSON hợp lệ: ${String(outer?.response ?? '').slice(0, 120)}`); }
}
