/**
 * Kiểm thử module LLM cục bộ (dữ liệu GIẢ). Ollama giả chạy trên 127.0.0.1; không gọi mô hình thật.
 * Chạy: npx tsx test/llm.unit.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { docViDu, ghiViDu, kiemChung, llmDocNoiDung, taoPrompt } from '../src/llm/doc-don';
import { goiOllamaJson, laDiaChiNoiBo, LlmLoi } from '../src/llm/ollama';

const ND = 'Tôi là Nguyễn Văn Giả. Bản án sơ thẩm số 12/2025/DS-ST ngày 01/02/2025 của Tòa án nhân dân khu vực 9 tỉnh Mẫu và bản án phúc thẩm số 34/2025/DS-PT ngày 15/8/2025 của Tòa án nhân dân tỉnh Mẫu. Sau khi bản án có hiệu lực, phát sinh tình tiết mới. Đề nghị xem xét lại bản án phúc thẩm.';
const meta = { model: 'gia', ms: 1, soViDu: 0 };

// 1. Chỉ cho phép địa chỉ trên máy này
assert.ok(laDiaChiNoiBo('http://127.0.0.1:11434'));
assert.ok(laDiaChiNoiBo('http://localhost:11434'));
assert.ok(!laDiaChiNoiBo('http://192.168.1.5:11434'));
assert.ok(!laDiaChiNoiBo('https://api.example.com'));
assert.ok(!laDiaChiNoiBo('http://127.0.0.1.example.com:11434'));
await assert.rejects(goiOllamaJson({ url: 'http://10.0.0.1:11434', model: 'x', timeoutMs: 1000 }, 'p'), (e: unknown) => e instanceof LlmLoi && e.code === 'khong_noi_bo');

// 2. Kiểm chứng: giữ giá trị có trong đơn, bỏ giá trị bịa; NGÀY do code tìm cạnh số bản án, không lấy của LLM
{
  const k = kiemChung({ thu_tuc: 'giam_doc_tham', can_cu_thu_tuc: 'Đề nghị xem xét lại bản án phúc thẩm', ban_an_de_nghi: { so: 'số 34/2025/DS-PT', ngay: '01/02/2025', cap: 'so_tham' }, gui_vien_kiem_sat: false }, ND, meta);
  assert.equal(k.thu_tuc, 'giam_doc_tham');
  assert.equal(k.can_cu_thu_tuc, 'Đề nghị xem xét lại bản án phúc thẩm');
  assert.equal(k.ban_an_de_nghi?.so, '34/2025/DS-PT', 'bỏ tiền tố "số"');
  assert.equal(k.ban_an_de_nghi?.ngay_iso, '2025-08-15', 'ngày lấy từ văn bản cạnh số bản án, không phải ngày LLM đưa (bịa)');
  assert.equal(k.ban_an_de_nghi?.cap, 'phuc_tham', 'cấp suy từ hậu tố -PT, sửa cấp LLM nói sai');
  assert.ok(k.bo_qua.some((x) => /ngay/.test(x)) && k.bo_qua.some((x) => /cap/.test(x)));
  assert.equal(k.gui_vien_kiem_sat, false);
}
{
  const k = kiemChung({ thu_tuc: 'giam_doc', can_cu_thu_tuc: 'câu không có trong đơn', ban_an_de_nghi: { so: '99/2024/HS-PT', cap: 'phuc_tham' } }, ND, meta);
  assert.equal(k.thu_tuc, 'khong_ro', 'giá trị ngoài danh mục → khong_ro');
  assert.equal(k.can_cu_thu_tuc, null, 'trích dẫn không có nguyên văn → bỏ');
  assert.equal(k.ban_an_de_nghi?.so, null, 'số bản án không có trong đơn → bỏ');
  assert.equal(k.bo_qua.length, 3);
  assert.equal(kiemChung('rác', ND, meta).thu_tuc, 'khong_ro');
  assert.equal(kiemChung({ ban_an_de_nghi: { so: 'số bản án người viết đơn đề nghị', cap: 'khong_ro' } }, ND, meta).ban_an_de_nghi, null, 'chữ mẫu lọt ra (không phải số) → bỏ');
}
// Số viết khác khoảng trắng/hoa thường vẫn nhận
assert.equal(kiemChung({ ban_an_de_nghi: { so: '34 / 2025 / ds-pt' } }, ND, meta).ban_an_de_nghi?.ngay_iso, '2025-08-15');

// 3. Ví dụ đã xác nhận: ghi không trùng, đọc ưu tiên có đủ loại thủ tục
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-llm-'));
  const f = path.join(dir, 'llm-vi-du.jsonl');
  try {
    assert.deepEqual(docViDu(f), []);
    assert.equal(ghiViDu(f, { noiDung: 'Đơn giả A đề nghị tái thẩm', thu_tuc: 'tai_tham', nguon: 'test' }), true);
    assert.equal(ghiViDu(f, { noiDung: 'Đơn giả A  đề nghị tái thẩm', thu_tuc: 'tai_tham', nguon: 'test' }), false, 'trùng nội dung → không ghi lại');
    for (let i = 0; i < 6; i++) ghiViDu(f, { noiDung: `Đơn giả GĐT số ${i}`, thu_tuc: 'giam_doc_tham', nguon: 'test' });
    fs.appendFileSync(f, '{dòng hỏng\n');
    const vd = docViDu(f, 4);
    assert.equal(vd.length, 4);
    assert.ok(vd.some((x) => x.thu_tuc === 'tai_tham'), 'phải giữ ví dụ tái thẩm dù cũ hơn');
    assert.equal(vd.find((x) => x.thu_tuc === 'giam_doc_tham')?.noiDung, 'Đơn giả GĐT số 5', 'ví dụ GĐT mới nhất trước');
    assert.ok(taoPrompt(ND, vd).includes('Ví dụ 1 (thư ký đã xác nhận)'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// 4. Gọi Ollama giả: JSON đúng, JSON hỏng, HTTP lỗi, hết giờ
{
  let mode: 'ok' | 'rac' | 'loi' | 'cham' = 'ok'; let lastBody: any = null;
  const srv = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    lastBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (mode === 'cham') { await new Promise((r) => setTimeout(r, 1500)); }
    if (mode === 'loi') { res.writeHead(500); res.end('model not found'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ response: mode === 'rac' ? 'không phải json' : JSON.stringify({ thu_tuc: 'tai_tham', ban_an_de_nghi: { so: '34/2025/DS-PT', cap: 'phuc_tham' } }) }));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const cfg = { url, model: 'qwen-gia', timeoutMs: 5000 };
  try {
    const k = await llmDocNoiDung(cfg, ND, []);
    assert.equal(k.thu_tuc, 'tai_tham'); assert.equal(k.ban_an_de_nghi?.so, '34/2025/DS-PT'); assert.equal(k.model, 'qwen-gia');
    assert.equal(lastBody.format, 'json'); assert.equal(lastBody.options.temperature, 0); assert.equal(lastBody.stream, false);
    mode = 'rac'; await assert.rejects(llmDocNoiDung(cfg, ND, []), (e: unknown) => e instanceof LlmLoi && e.code === 'khong_phai_json');
    mode = 'loi'; await assert.rejects(llmDocNoiDung(cfg, ND, []), (e: unknown) => e instanceof LlmLoi && e.code === 'http');
    mode = 'cham'; await assert.rejects(llmDocNoiDung({ ...cfg, timeoutMs: 300 }, ND, []), (e: unknown) => e instanceof LlmLoi && e.code === 'het_gio');
  } finally { srv.closeAllConnections(); srv.close(); }
  await assert.rejects(llmDocNoiDung({ url: 'http://127.0.0.1:1', model: 'x', timeoutMs: 2000 }, ND, []), (e: unknown) => e instanceof LlmLoi && e.code === 'khong_ket_noi');
}

console.log('[UNIT] llm: tất cả ca kiểm thử LLM cục bộ đạt.');
