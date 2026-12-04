import fs from 'node:fs';
import path from 'node:path';
import { WorkError, type RunContext, type StepFn } from '../engine/types';
import { dirs } from '../paths';
import { suggestWithDrafts } from '../rules/engine';
import { loadParams, loadRules } from '../rules/loader';
import type {
  CaRecord,
  CanhBaoHoiCode,
  Facts,
  FactsTomTat,
  Params,
  Rule,
  Suggestion,
  SuggestionFile,
  SuggestionHistoryEntry,
  SuggestionSummaryItem,
} from '../rules/types';
import { sanitizeTelegramError, telegramBot } from '../telegram';
import { formatDonLabel } from '../util/don-label';
import { PHIEN_BAN_BO_DOC } from './don_read';

const FLAG_SHORT_LABELS: Record<CanhBaoHoiCode, string> = {
  loai_don_chua_ho_tro: 'loại đơn chưa hỗ trợ',
  thu_tuc_chua_xac_dinh: 'thủ tục chưa xác định',
  thu_tuc_ket_hop: 'thủ tục kết hợp',
  thieu_ban_an: 'thiếu bản án',
  ngay_hieu_luc_chua_ro: 'ngày hiệu lực chưa rõ',
  nguoi_thieu_ten: 'thiếu tên người đứng đơn',
  cung_ban_an_khac_nguoi: 'cùng bản án khác người',
  ngay_gui_khong_chac_chan: 'thiếu ngày dấu bưu điện',
  don_co_canh_bao_doc: 'có cảnh báo khi đọc',
  co_uy_quyen: 'có ủy quyền',
  nguoi_gui_la_to_chuc: 'người gửi là tổ chức',
  nguoi_dung_don_khong_doc_duoc: 'khối người đứng đơn trống',
  noi_dung_chua_co_text: 'chưa có nội dung đơn',
  don_he_cu: 'đơn hệ cũ (không scan)',
  chua_ro_ban_scan: 'chưa rõ bản scan',
  nhieu_toa_so_tham: 'nhiều tòa sơ thẩm',
  khong_suy_ra_toa_tinh: 'không suy ra tòa tỉnh',
  so_tham_toa_tinh: 'sơ thẩm tòa tỉnh',
  bo_sung_ho_so_can_xem: 'bổ sung hồ sơ cần xem',
  chua_biet_toa_nhan: 'chưa biết tòa nhận',
  co_don_lien_quan_cung_nguoi_cung_ban_an: 'có đơn liên quan cùng người cùng bản án',
  can_xem_scan: 'cần xem bản scan trước khi kết luận',
  thieu_cccd_ca_nhan: 'khung nhập không có CCCD (cần xem bản scan)',
  thu_tuc_vision_doan: 'thủ tục trống – Vision tạm coi là GĐT',
  llm_ban_an_khac_form: 'LLM thấy bản án đề nghị khác form',
  cong_van_chuyen_moc_ngay: 'công văn chuyển: mốc ngày cho kết luận khác nhau',
};

export interface RuntimeSuggestionEntry {
  urlDonId: string;
  maDon: string | null;
  soHieuDon?: string | null;
  goi_y: SuggestionSummaryItem;
  goi_y_ca_luat_nhap: SuggestionSummaryItem;
  facts_tom_tat: FactsTomTat;
}

function getRulesBundle(ctx: RunContext): { params: Params; rules: Rule[]; phien_ban_luat: string } {
  const cached = ctx.vars._rulesBundle as { params: Params; rules: Rule[]; phien_ban_luat: string } | undefined;
  if (cached) return cached;
  const params = loadParams();
  const { rules, phien_ban_luat } = loadRules();
  const bundle = { params, rules, phien_ban_luat };
  ctx.vars._rulesBundle = bundle;
  return bundle;
}

function anonymizePeopleList(names: string[] | undefined, facts: Facts): string[] | undefined {
  if (!names) return undefined;
  return names.map((k) => {
    const idx = facts.nguoi.indexOf(k);
    return idx >= 0 ? `người #${idx + 1}` : 'người #?';
  });
}

function toSummaryItem(s: Suggestion, facts: Facts): SuggestionSummaryItem {
  const nguoi = anonymizePeopleList(s.nguoi_can_nhap, facts);
  return {
    huong: s.huong,
    ...(s.chi_tiet !== undefined ? { chi_tiet: s.chi_tiet } : {}),
    ...(s.noi_nhan !== undefined ? { noi_nhan: s.noi_nhan } : {}),
    ...(nguoi !== undefined ? { nguoi_can_nhap: nguoi } : {}),
    ly_do: s.ly_do,
    luat_khop: s.luat_khop,
    canh_bao_hoi: s.canh_bao_hoi,
  };
}

/**
 * Chạy engine gợi ý (chỉ luật đã duyệt cho `goi_y`, đầy đủ cả luật nháp cho `goi_y_ca_luat_nhap`)
 * và lưu kết quả cục bộ tại `data/suggestions/<urlDonId>.json`. Không ghi họ tên hay nội dung đơn.
 */
export const goi_y_don: StepFn = async (ctx, params) => {
  const don = ctx.vars.don as any;
  const urlDonId = String(don?.urlDonId ?? ctx.vars.item?.rowKey ?? '').trim();
  if (!don || !urlDonId) {
    throw new WorkError('no_don', 'Chưa có dữ liệu đơn để gợi ý xử lý (cần read_don trước).', undefined, 'error');
  }
  const lq = ctx.vars.lienQuan as any;
  const record: CaRecord = {
    meta: {
      docLuc: new Date().toISOString(),
      runId: ctx.runId,
      flowId: ctx.flowId,
      phienBanBoDoc: PHIEN_BAN_BO_DOC,
    },
    don,
    lienQuan: {
      banAn: lq?.banAn ?? [],
      ketQuaGiaiQuyet: lq?.ketQuaGiaiQuyet ?? [],
      don: lq?.don ?? [],
    },
    canhBao: [...(don.canhBao ?? []), ...(lq?.canhBao ?? [])],
  };

  const { params: ruleParams, rules, phien_ban_luat } = getRulesBundle(ctx);
  const { goi_y, goi_y_ca_luat_nhap, facts } = suggestWithDrafts(record, rules, ruleParams, { phien_ban_luat });

  const goiYSummary = toSummaryItem(goi_y, facts);
  const goiYNhapSummary = toSummaryItem(goi_y_ca_luat_nhap, facts);
  const maDon: string | null = don.tieuDe?.maDon ?? ctx.vars.item?.maDon ?? null;
  const tab: string | null = ctx.vars.openedDon?.tab ?? ctx.vars.item?.tab ?? ctx.vars.activeTab ?? null;

  const sugDir = path.resolve(String(params.thuMuc ?? dirs.suggestions));
  fs.mkdirSync(sugDir, { recursive: true });
  const outFile = path.join(sugDir, `${urlDonId}.json`);

  let prevHistory: SuggestionHistoryEntry[] = [];
  if (fs.existsSync(outFile)) {
    try {
      const old = JSON.parse(fs.readFileSync(outFile, 'utf8')) as Partial<SuggestionFile>;
      if (Array.isArray(old.lich_su)) prevHistory = old.lich_su;
    } catch (err) {
      ctx.log.warn(`Không đọc được lịch sử gợi ý cũ của ${urlDonId}: ${(err as Error).message}`, undefined, 'work');
    }
  }

  const newEntry: SuggestionHistoryEntry = {
    luc: new Date().toISOString(),
    runId: ctx.runId,
    huong: goiYSummary.huong,
    chi_tiet: goiYSummary.chi_tiet ?? null,
    luat_khop: goiYSummary.luat_khop,
  };
  const lich_su = prevHistory.length > 0 && prevHistory[prevHistory.length - 1]?.runId === ctx.runId
    ? [...prevHistory.slice(0, -1), newEntry]
    : [...prevHistory, newEntry];

  const filePayload: SuggestionFile = {
    urlDonId,
    maDon,
    tab,
    goi_y: goiYSummary,
    goi_y_ca_luat_nhap: goiYNhapSummary,
    facts_tom_tat: goi_y.facts_tom_tat,
    phien_ban_luat,
    lich_su,
  };
  fs.writeFileSync(outFile, JSON.stringify(filePayload, null, 2));

  const list = Array.isArray(ctx.vars.suggestions) ? (ctx.vars.suggestions as RuntimeSuggestionEntry[]) : [];
  const soHieuDon: string | null = (don.thongTinChung?.soHieuDon ?? ctx.vars.item?.soHieu ?? '').trim() || null;
  const runtimeEntry: RuntimeSuggestionEntry = {
    urlDonId,
    maDon,
    soHieuDon,
    goi_y: goiYSummary,
    goi_y_ca_luat_nhap: goiYNhapSummary,
    facts_tom_tat: goi_y.facts_tom_tat,
  };
  ctx.vars.suggestions = [...list.filter((x) => x.urlDonId !== urlDonId), runtimeEntry];

  const label = formatDonLabel(soHieuDon, urlDonId);
  const msg = `Gợi ý đơn ${label}: ${goiYSummary.huong}${goiYSummary.chi_tiet ? ` (${goiYSummary.chi_tiet})` : ''} [${goiYSummary.luat_khop.join(', ') || 'cần hỏi'}].`;
  ctx.log.info(msg);
  return { message: msg };
};

function formatHuongDisplay(g: SuggestionSummaryItem): string {
  if (g.huong === 'trung') {
    if (g.chi_tiet === 'co_ket_qua') return 'Trùng (chuyển vụ trưởng)';
    if (g.chi_tiet === 'chua_co_ket_qua') return 'Trùng (chuyển vụ giám đốc)';
    return 'Trùng';
  }
  if (g.huong === 'thu_ly_moi') {
    return g.chi_tiet === 'trung_tham_phan' ? 'Thụ lý mới (trùng thẩm phán)' : 'Thụ lý mới';
  }
  if (g.huong === 'tra_lai') {
    if (g.chi_tiet === 'dieu_327_qua_1_nam') return 'Trả lại đơn (quá 1 năm)';
    if (g.chi_tiet === 'dieu_334_het_thoi_han_khang_nghi') return 'Trả lại đơn (hết thời hạn kháng nghị)';
    return g.chi_tiet ? `Trả lại đơn (${g.chi_tiet})` : 'Trả lại đơn';
  }
  if (g.huong === 'chua_du_dieu_kien') {
    return g.chi_tiet === 'thieu_cccd' ? 'Chưa đủ điều kiện (thiếu CCCD)' : 'Chưa đủ điều kiện';
  }
  if (g.huong === 'chuyen_ngoai') {
    if (g.chi_tiet === 'ngoai_toa_an') return 'Chuyển ngoài (Ngoài Tòa án)';
    if (g.chi_tiet === 'toa_khac') return 'Chuyển ngoài (Tòa khác)';
    return 'Chuyển ngoài';
  }
  const flagTexts = (g.canh_bao_hoi ?? [])
    .filter((f) => f !== 'don_co_canh_bao_doc' && f !== 'noi_dung_chua_co_text')
    .map((f) => FLAG_SHORT_LABELS[f] ?? f);
  const allFlagTexts = flagTexts.length > 0
    ? flagTexts
    : (g.canh_bao_hoi ?? []).map((f) => FLAG_SHORT_LABELS[f] ?? f);
  const draftMatched = g.ly_do.some((l) => /chưa được duyệt/i.test(l));
  const askLabel = allFlagTexts.length > 0
    ? allFlagTexts.join(', ')
    : (draftMatched ? 'luật nháp chưa được duyệt' : 'chưa rõ hướng');
  return `CẦN HỎI: ${askLabel}`;
}

function formatNguoiCanNhap(list: string[] | undefined): string {
  if (!list || list.length === 0) return '';
  const compact = list.map((x, idx) => (idx === 0 ? x : x.replace(/^người\s+/i, '')));
  return `người cần nhập: ${compact.join(', ')}`;
}

function formatShortReason(entry: RuntimeSuggestionEntry): string {
  const g = entry.goi_y;
  const f = entry.facts_tom_tat;
  const parts: string[] = [];

  if (g.luat_khop.length > 0) {
    parts.push(`luật ${g.luat_khop.join(', ')}`);
  }

  if (g.huong === 'trung') {
    parts.push(`trùng đơn ${f.trung.don_trung_ma ?? '?'}`);
  } else if (g.huong === 'thu_ly_moi') {
    if (g.chi_tiet === 'trung_tham_phan') {
      parts.push(`trùng 1 phần đơn ${f.trung.don_trung_ma ?? '?'}`);
      const nhapText = formatNguoiCanNhap(g.nguoi_can_nhap);
      if (nhapText) parts.push(nhapText);
    } else if (f.thu_tuc === 'tai_tham') {
      parts.push('tái thẩm');
    } else if (f.so_nam_tu_hieu_luc_den_gui) {
      parts.push(f.so_nam_tu_hieu_luc_den_gui.mo_ta);
    }
  } else if (g.huong === 'tra_lai') {
    if (f.so_nam_tu_hieu_luc_den_gui) parts.push(f.so_nam_tu_hieu_luc_den_gui.mo_ta);
  } else if (g.huong === 'chua_du_dieu_kien') {
    parts.push(`${f.so_nguoi} người đứng đơn`);
  } else if (g.huong === 'chuyen_ngoai') {
    parts.push('kính gửi VKS');
  } else {
    const draftNotes = g.ly_do.flatMap((l) => {
      const matches = [...l.matchAll(/luật\s+[A-Z0-9_]+\s+chưa được duyệt/gi)];
      return matches.map((m) => m[0]);
    });
    if (draftNotes.length > 0) parts.push([...new Set(draftNotes)].join(', '));
    else if (f.so_don_lien_quan_thu_ly_moi > 0) parts.push(`${f.so_don_lien_quan_thu_ly_moi} đơn liên quan thụ lý mới`);
    else if (f.so_nam_tu_hieu_luc_den_gui) parts.push(f.so_nam_tu_hieu_luc_den_gui.mo_ta);
    else parts.push(`${f.so_nguoi} người`);
  }

  return parts.join(', ') || 'không có';
}

export function splitTelegramMessage(text: string, maxLen = 3500): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let current = '';
  for (const line of text.split('\n')) {
    if (line.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      for (let i = 0; i < line.length; i += maxLen) {
        chunks.push(line.slice(i, i + maxLen));
      }
      continue;
    }
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxLen) {
      chunks.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function buildSuggestionSummaryText(
  suggestions: RuntimeSuggestionEntry[],
  errorItems: Array<{ maDon: string; reason: string }> = [],
): string {
  const total = suggestions.length;
  const autoCount = suggestions.filter((s) => s.goi_y.huong !== 'can_hoi').length;
  const askCount = total - autoCount;

  const lines: string[] = [
    `Gợi ý xử lý đơn chờ xử lý: ${total} đơn (${autoCount} gợi ý tự động, ${askCount} cần hỏi${errorItems.length ? `, ${errorItems.length} lỗi` : ''})`,
  ];

  for (const entry of suggestions) {
    const ma = entry.soHieuDon !== undefined ? formatDonLabel(entry.soHieuDon, entry.urlDonId) : (entry.maDon ?? entry.urlDonId);
    const huongDisplay = formatHuongDisplay(entry.goi_y);
    const reason = formatShortReason(entry);
    lines.push(`${ma} · ${huongDisplay} · ${reason}`);
  }

  if (errorItems.length > 0) {
    lines.push('');
    lines.push(`Đơn lỗi khi đọc (${errorItems.length}):`);
    for (const err of errorItems) {
      lines.push(`- ${err.maDon}: ${err.reason}`);
    }
  }

  return lines.join('\n');
}

/** Gửi MỘT tin tóm tắt gợi ý xử lý qua Telegram (tách ≤3500 ký tự nếu dài). Tuyệt đối không chứa họ tên/địa chỉ/nội dung đơn. */
export const bao_cao_goi_y: StepFn = async (ctx, params) => {
  const suggestions = Array.isArray(ctx.vars.suggestions) ? (ctx.vars.suggestions as RuntimeSuggestionEntry[]) : [];
  const items = Array.isArray(ctx.vars.items) ? (ctx.vars.items as Array<{ index: number; key?: string; status: string; reason?: string }>) : [];
  const rows = Array.isArray(ctx.vars.rows) ? (ctx.vars.rows as Array<{ rowKey?: string; maDon?: string; soHieu?: string }>) : [];

  const errorItems = items
    .filter((it) => it.status === 'skipped_error')
    .map((it) => {
      const row = rows.find((r) => r.rowKey && r.rowKey === it.key) ?? rows[it.index];
      const maDon = row
        ? formatDonLabel(row.soHieu, row.rowKey)
        : it.key
          ? formatDonLabel(null, it.key)
          : `đơn #${it.index + 1}`;
      const rawReason = String(it.reason ?? 'lỗi không xác định').split('\n')[0].slice(0, 140);
      return { maDon, reason: rawReason };
    });

  const text = buildSuggestionSummaryText(suggestions, errorItems);
  const autoCount = suggestions.filter((s) => s.goi_y.huong !== 'can_hoi').length;
  const askCount = suggestions.length - autoCount;
  const errNames = errorItems.length ? ` [${errorItems.map((e) => e.maDon).join(', ')}]` : '';
  const shortSummary = `${suggestions.length} đơn (${autoCount} gợi ý tự động, ${askCount} cần hỏi${errorItems.length ? `, ${errorItems.length} lỗi${errNames}` : ''})`;

  if (!telegramBot.isConfigured()) {
    ctx.log.info(`Chưa cấu hình Telegram; bỏ qua gửi báo cáo gợi ý (${shortSummary}).`);
    return { message: `Chưa cấu hình Telegram; kết quả cục bộ: ${shortSummary}` };
  }

  const chatId = params.chatId ? String(params.chatId) : undefined;
  const chunks = splitTelegramMessage(text, 3500);
  try {
    for (const chunk of chunks) {
      await telegramBot.sendMessage(chunk, chatId);
    }
    telegramBot.markReported(ctx.runId);
    return { message: `Đã gửi tóm tắt gợi ý qua Telegram (${chunks.length} tin): ${shortSummary}.` };
  } catch (e) {
    const msg = sanitizeTelegramError((e as Error).message);
    ctx.log.error(`Không gửi được báo cáo gợi ý Telegram: ${msg}`, undefined, 'system');
    return { message: `Lỗi gửi Telegram (${msg}); kết quả cục bộ: ${shortSummary}` };
  }
};


/**
 * Văn bản Telegram cho MỘT đơn đang chờ xử lý (Phong cho phép gửi dữ liệu thật, không cần che):
 * số hiệu, gợi ý + lý do, các cờ cần hỏi, và tóm tắt bảng "Danh sách đơn liên quan".
 */
export function buildDonTelegramText(
  entry: RuntimeSuggestionEntry,
  lienQuanDon: Array<Record<string, any>>,
  opts: { daOcr?: boolean; coPdf?: boolean } = {},
): string {
  const ma = formatDonLabel(entry.soHieuDon ?? null, entry.urlDonId);
  const g = entry.goi_y;
  const lines: string[] = [`ĐƠN ${ma}`, `Gợi ý: ${formatHuongDisplay(g)}`, `Căn cứ: ${formatShortReason(entry)}`];
  const hoi = (g.canh_bao_hoi ?? []).map((f) => FLAG_SHORT_LABELS[f] ?? f);
  if (hoi.length && g.huong !== 'can_hoi') lines.push(`Lưu ý: ${hoi.join('; ')}`);
  lines.push(opts.daOcr ? 'Đã bấm OCR lại trước khi đọc (chưa lưu).' : 'Chưa OCR lại (dữ liệu như đang hiện trên hệ thống).');
  lines.push(`Đơn liên quan: ${lienQuanDon.length}`);
  lienQuanDon.slice(0, 12).forEach((d, i) => {
    const kq = d.ketQuaGiaiQuyetTomTat ? 'có KQ GQ' : 'chưa KQ GQ';
    const nguoi = String(d.nguoiDungDon?.goc ?? d.nguoiDungDon?.hoTenChuanHoa ?? '').split('\n')[0].slice(0, 40);
    lines.push(`#${i + 1} ${d.soHieu ?? '?'} · ${d.tag ?? '?'} · ${d.thuTucGiaiQuyet ?? 'thủ tục ?'} · ${kq}${d.soThuLy ? ` · TL ${d.soThuLy}` : ''}${nguoi ? ` · ${nguoi}` : ''}`);
  });
  if (lienQuanDon.length > 12) lines.push(`… và ${lienQuanDon.length - 12} đơn khác (xem ảnh).`);
  lines.push(opts.coPdf ? 'Kèm: ảnh bảng đơn liên quan + bản PDF của đơn.' : 'Kèm: ảnh bảng đơn liên quan (không có PDF).');
  lines.push('Chờ anh quyết định — Vision KHÔNG tự lưu/chuyển.');
  return lines.join('\n');
}
