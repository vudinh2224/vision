import { computeFacts } from './facts';
import type { CaRecord, CanhBaoHoiCode, Facts, FactsTomTat, Params, Rule, Suggestion } from './types';
import { evalWhen, extractPaths, getPath } from './when';

const GLOBAL_ALWAYS_ASK_FLAGS = new Set<CanhBaoHoiCode>([
  'loai_don_chua_ho_tro',
  'thu_tuc_ket_hop',
  'cung_ban_an_khac_nguoi',
]);

const NON_VKS_ALWAYS_ASK_FLAGS = new Set<CanhBaoHoiCode>([
  'thu_tuc_chua_xac_dinh',
  'thieu_ban_an',
  'nguoi_thieu_ten',
]);

const RULE_BLOCKING_FLAGS: Partial<Record<CanhBaoHoiCode, string[]>> = {
  nguoi_gui_la_to_chuc: ['R01', 'R02', 'R04', 'R05', 'R06', 'R07'],
  co_uy_quyen: ['R04', 'R05', 'R06', 'R07'],
  nguoi_dung_don_khong_doc_duoc: ['R04', 'R05', 'R06', 'R07'],
};

const FLAG_AFFECTED_PATHS: Partial<Record<CanhBaoHoiCode, string[]>> = {
  ngay_hieu_luc_chua_ro: [
    'ngay_hieu_luc',
    'cap_xet_xu',
    'so_nam_tu_hieu_luc_den_gui',
    'trong_han_1_nam',
    'qua_1_nam_trong_3_nam',
    'qua_3_nam',
    'qua_5_nam',
    'da_tung_nop_trong_nam_dau',
  ],
  ngay_gui_khong_chac_chan: [
    'ngay_gui',
    'co_ngay_gui_chac_chan',
    'so_nam_tu_hieu_luc_den_gui',
    'trong_han_1_nam',
    'qua_1_nam_trong_3_nam',
    'qua_3_nam',
    'qua_5_nam',
  ],
};

const FLAG_MESSAGES: Record<CanhBaoHoiCode, string> = {
  loai_don_chua_ho_tro: 'Loại đơn chưa được hỗ trợ trong bộ luật (chỉ mới xử lý Đơn đề nghị GĐT/TT).',
  thu_tuc_chua_xac_dinh: 'Thủ tục giải quyết là "Chưa xác định" hoặc bị thiếu.',
  thu_tuc_ket_hop: 'Thủ tục giải quyết là dạng kết hợp (Giám đốc thẩm - Tái thẩm), chưa tách riêng.',
  thieu_ban_an: 'Thiếu thông tin bản án/quyết định đề nghị xem xét.',
  ngay_hieu_luc_chua_ro: 'Chưa rõ ngày bản án có hiệu lực (cấp xét xử không phải phúc thẩm hoặc thiếu ngày bản án).',
  nguoi_thieu_ten: 'Thiếu họ tên người đứng đơn (hoặc ô tên rỗng / tổ chức chưa đọc được tên).',
  cung_ban_an_khac_nguoi: 'Có đơn thụ lý mới liên quan cùng thủ tục nhưng khác hoàn toàn người đứng đơn.',
  ngay_gui_khong_chac_chan: 'Đơn nhận qua bưu điện nhưng thiếu ngày theo dấu bưu điện (đang tạm dùng ngày tiếp nhận).',
  don_co_canh_bao_doc: 'Hồ sơ có cảnh báo khi đọc từ giao diện.',
  co_uy_quyen: 'Đơn có người đại diện theo ủy quyền — cần kiểm tra lại bản scan xem ghi đúng tên người đại diện hay không.',
  nguoi_gui_la_to_chuc: 'Người gửi là cơ quan/tổ chức/doanh nghiệp — có thể là chuyển đơn hộ người khác, không tự xử lý.',
  nguoi_dung_don_khong_doc_duoc: 'Khối người đứng đơn trống/không đọc được (đang dùng dự phòng Người gửi) — không đủ cơ sở kết luận về CCCD.',
  noi_dung_chua_co_text: 'Hồ sơ chưa có văn bản trường Nội dung (noiDung.text) nên chưa kiểm tra được dấu hiệu kính gửi Viện kiểm sát.',
};

function formatVnDate(iso: string | null): string {
  if (!iso) return 'chưa rõ';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

function summarizeFacts(facts: Facts): FactsTomTat {
  return {
    loai_form: facts.loai_form,
    thu_tuc: facts.thu_tuc,
    cap_xet_xu: facts.cap_xet_xu,
    co_ban_an: facts.co_ban_an,
    so_nguoi: facts.nguoi.length,
    nguoi_nhan_dang: facts.nguoi.map((_, i) => `người #${i + 1}`),
    nguoi_thieu_ten: facts.nguoi_thieu_ten,
    thieu_cccd_ca_nhan: facts.thieu_cccd_ca_nhan,
    nguoi_dung_don_khong_doc_duoc: facts.nguoi_dung_don_khong_doc_duoc,
    co_uy_quyen: facts.co_uy_quyen,
    nguoi_gui_la_to_chuc: facts.nguoi_gui_la_to_chuc,
    noi_dung_gui_vks: facts.noi_dung_gui_vks,
    ngay_hieu_luc: facts.ngay_hieu_luc,
    ngay_gui: facts.ngay_gui,
    co_ngay_gui_chac_chan: facts.co_ngay_gui_chac_chan,
    so_nam_tu_hieu_luc_den_gui: facts.so_nam_tu_hieu_luc_den_gui,
    trong_han_1_nam: facts.trong_han_1_nam,
    qua_1_nam_trong_3_nam: facts.qua_1_nam_trong_3_nam,
    qua_3_nam: facts.qua_3_nam,
    qua_5_nam: facts.qua_5_nam,
    so_don_lien_quan_thu_ly_moi: facts.don_lien_quan_thu_ly_moi.length,
    so_don_lien_quan_da_tra_lai: facts.don_lien_quan_da_tra_lai.length,
    trung_don_da_tra_lai: facts.trung_don_da_tra_lai,
    trung: {
      day_du: facts.trung.day_du,
      mot_phan: facts.trung.mot_phan,
      so_nguoi_chua_phu: facts.trung.nguoi_chua_phu.length,
      don_trung_ma: facts.trung.don_trung_ma,
      loai: facts.trung.loai,
    },
    cung_ban_an_khac_nguoi: facts.cung_ban_an_khac_nguoi,
    da_tung_nop_trong_nam_dau: facts.da_tung_nop_trong_nam_dau,
    ket_qua_vks_dang_giai_quyet: facts.ket_qua_vks_dang_giai_quyet,
  };
}

function findBlockingFlagsForRule(rule: Rule, flags: CanhBaoHoiCode[]): CanhBaoHoiCode[] {
  const paths = extractPaths(rule.when);
  const blocking: CanhBaoHoiCode[] = [];
  for (const f of flags) {
    const affectedRules = RULE_BLOCKING_FLAGS[f];
    if (affectedRules && affectedRules.includes(rule.id)) {
      blocking.push(f);
      continue;
    }
    const affected = FLAG_AFFECTED_PATHS[f];
    if (!affected) continue;
    if (paths.some((p) => affected.some((a) => p === a || p.startsWith(`${a}.`)))) {
      blocking.push(f);
    }
  }
  return blocking;
}

function buildRuleReasons(rule: Rule, facts: Facts, nguoiCanNhap?: string[], chiTiet?: string): string[] {
  const reasons: string[] = [`Khớp luật ${rule.id}: ${rule.mo_ta}`];
  if (facts.ngay_hieu_luc && facts.ngay_gui && facts.so_nam_tu_hieu_luc_den_gui && ['R04', 'R05', 'R06'].includes(rule.id)) {
    const kq = facts.so_nam_tu_hieu_luc_den_gui;
    let hanText = 'trong hạn 1 năm';
    if (facts.qua_5_nam) hanText = 'đã quá hạn 5 năm';
    else if (facts.qua_3_nam) hanText = 'đã quá hạn 3 năm';
    else if (facts.qua_1_nam_trong_3_nam) hanText = 'quá hạn 1 năm nhưng chưa quá 3 năm';
    reasons.push(`Ngày bản án ${formatVnDate(facts.ngay_hieu_luc)}, ngày gửi ${formatVnDate(facts.ngay_gui)} → ${kq.mo_ta}, ${hanText}.`);
  }
  if (rule.huong === 'trung') {
    reasons.push(`Trùng đơn ${facts.trung.don_trung_ma ?? '(không rõ mã)'} (${chiTiet === 'co_ket_qua' ? 'đã có kết quả giải quyết' : 'chưa có kết quả giải quyết'}).`);
  }
  if (rule.huong === 'thu_ly_moi' && chiTiet === 'trung_tham_phan') {
    reasons.push(`Trùng một phần với đơn ${facts.trung.don_trung_ma ?? '(không rõ mã)'}; cần nhập ${nguoiCanNhap?.length ?? 0}/${facts.nguoi.length} người chưa được thụ lý.`);
  }
  if (rule.huong === 'chua_du_dieu_kien') {
    reasons.push('Có người đứng đơn cá nhân thiếu số CCCD (tổ chức không bắt buộc CCCD).');
  }
  if (rule.huong === 'chuyen_ngoai') {
    reasons.push('Nội dung đơn có cụm kính gửi Viện kiểm sát.');
  }
  if (rule.id === 'R06') {
    reasons.push(
      facts.da_tung_nop_trong_nam_dau
        ? 'Đã từng nộp đơn trong năm đầu kể từ ngày bản án có hiệu lực nhưng hiện đã quá mốc 5 năm.'
        : 'Chưa từng có đơn nộp trong năm đầu kể từ ngày bản án có hiệu lực (áp mốc 3 năm).',
    );
  }
  return reasons;
}

function suggestCore(
  facts: Facts,
  facts_tom_tat: FactsTomTat,
  rules: Rule[],
  phien_ban_luat: string,
): Suggestion {
  const matched = rules.filter((r) => evalWhen(r.when, facts as Record<string, any>, r.id));
  const luat_khop = matched.map((r) => r.id);

  // Quy tắc cứng (1a): cờ bắt buộc luôn trả can_hoi (riêng R08 chuyển Ngoài Tòa án chỉ bị chặn bởi cờ toàn cục)
  const isOnlyR08 = matched.length === 1 && matched[0].id === 'R08';
  const alwaysFlags = facts.canh_bao_hoi.filter(
    (f) => GLOBAL_ALWAYS_ASK_FLAGS.has(f) || (!isOnlyR08 && NON_VKS_ALWAYS_ASK_FLAGS.has(f)),
  );
  if (alwaysFlags.length > 0) {
    const prefix = matched.length > 0
      ? [`Luật ${luat_khop.join(', ')} đã khớp điều kiện nhưng bị chặn bởi cờ: ${alwaysFlags.join(', ')}.`]
      : [];
    return {
      huong: 'can_hoi',
      ly_do: [...prefix, ...alwaysFlags.map((f) => FLAG_MESSAGES[f])],
      luat_khop,
      canh_bao_hoi: facts.canh_bao_hoi,
      facts_tom_tat,
      phien_ban_luat,
    };
  }

  // Quy tắc cứng (2a): nhiều hơn 1 luật khớp -> xung đột -> can_hoi
  if (matched.length > 1) {
    return {
      huong: 'can_hoi',
      ly_do: [`Nhiều luật cùng khớp và xung đột (${luat_khop.join(', ')}).`],
      luat_khop,
      canh_bao_hoi: facts.canh_bao_hoi,
      facts_tom_tat,
      phien_ban_luat,
    };
  }

  // Quy tắc cứng (2b): 0 luật khớp -> can_hoi kèm lý do cụ thể theo cờ
  if (matched.length === 0) {
    const ly_do: string[] = [];
    const activeFlags = facts.canh_bao_hoi.filter((f) => f !== 'don_co_canh_bao_doc' && f !== 'noi_dung_chua_co_text');
    if (facts.qua_3_nam && facts.da_tung_nop_trong_nam_dau && facts.qua_5_nam === false) {
      ly_do.push('Đơn gửi quá 3 năm nhưng đã từng nộp trong năm đầu và chưa quá 5 năm (chưa có luật tự động cho trường hợp gia hạn còn hạn).');
    } else if (facts.don_lien_quan_thu_ly_moi.length > 0 && !facts.trung.day_du && !facts.trung.mot_phan) {
      ly_do.push(`Có ${facts.don_lien_quan_thu_ly_moi.length} đơn liên quan thụ lý mới (không khớp trùng cùng thủ tục), chưa có luật tự động.`);
    } else if (activeFlags.length > 0) {
      ly_do.push(`Không khớp luật tự động vì có cờ cần hỏi: ${activeFlags.join(', ')}.`);
    } else {
      ly_do.push('Không có luật nào khớp với dữ kiện hiện tại.');
    }
    for (const f of activeFlags) ly_do.push(FLAG_MESSAGES[f]);
    return {
      huong: 'can_hoi',
      ly_do,
      luat_khop: [],
      canh_bao_hoi: facts.canh_bao_hoi,
      facts_tom_tat,
      phien_ban_luat,
    };
  }

  const rule = matched[0];

  // Quy tắc cứng (1b): luật khớp phụ thuộc vào dữ kiện đang bị cờ chặn -> can_hoi và ghi rõ bị chặn bởi cờ nào
  const blockingFlags = findBlockingFlagsForRule(rule, facts.canh_bao_hoi);
  if (blockingFlags.length > 0) {
    return {
      huong: 'can_hoi',
      ly_do: [
        `Luật ${rule.id} đã khớp điều kiện nhưng bị chặn bởi cờ: ${blockingFlags.join(', ')}.`,
        ...blockingFlags.map((f) => FLAG_MESSAGES[f]),
      ],
      luat_khop,
      canh_bao_hoi: facts.canh_bao_hoi,
      facts_tom_tat,
      phien_ban_luat,
    };
  }

  let chi_tiet: string | undefined;
  if (typeof rule.chi_tiet === 'string') {
    chi_tiet = rule.chi_tiet;
  } else if (rule.chi_tiet && typeof rule.chi_tiet === 'object') {
    const val = getPath(facts, rule.chi_tiet.path);
    if (typeof val === 'string' && val) chi_tiet = val;
  }

  let nguoi_can_nhap: string[] | undefined;
  if (Array.isArray(rule.nguoi_can_nhap)) {
    nguoi_can_nhap = rule.nguoi_can_nhap;
  } else if (rule.nguoi_can_nhap && typeof rule.nguoi_can_nhap === 'object') {
    const val = getPath(facts, rule.nguoi_can_nhap.path);
    if (Array.isArray(val)) nguoi_can_nhap = val.filter((x): x is string => typeof x === 'string');
  }

  return {
    huong: rule.huong,
    ...(chi_tiet !== undefined ? { chi_tiet } : {}),
    ...(nguoi_can_nhap !== undefined ? { nguoi_can_nhap } : {}),
    ly_do: buildRuleReasons(rule, facts, nguoi_can_nhap, chi_tiet),
    luat_khop,
    canh_bao_hoi: facts.canh_bao_hoi,
    facts_tom_tat,
    phien_ban_luat,
  };
}

function suggestApprovedWithDraftNotice(
  facts: Facts,
  facts_tom_tat: FactsTomTat,
  rules: Rule[],
  phien_ban_luat: string,
): Suggestion {
  const approvedRules = rules.filter((r) => r.trang_thai === 'da_duyet');
  const res = suggestCore(facts, facts_tom_tat, approvedRules, phien_ban_luat);
  if (res.huong === 'can_hoi' && res.luat_khop.length === 0) {
    const matchedDrafts = rules.filter((r) => r.trang_thai !== 'da_duyet' && evalWhen(r.when, facts as Record<string, any>, r.id));
    if (matchedDrafts.length > 0) {
      const draftNote = matchedDrafts.map((r) => `luật ${r.id} chưa được duyệt`).join('; ');
      const rest = res.ly_do.filter((l) => l !== 'Không có luật nào khớp với dữ kiện hiện tại.');
      res.ly_do = [`Không áp dụng tự động: ${draftNote}.`, ...rest];
    }
  }
  return res;
}

/**
 * Đề xuất hướng xử lý cho một hồ sơ ca dựa trên bộ luật và tham số (không ném lỗi khi thiếu dữ liệu).
 * Mặc định CHỈ dùng luật đã duyệt (`trang_thai === 'da_duyet'`); truyền `baoGomLuatNhap: true` khi cần chạy cả luật nháp.
 */
export function suggest(
  record: CaRecord,
  rules: Rule[],
  params: Params,
  opts: { phien_ban_luat?: string; baoGomLuatNhap?: boolean } = {},
): Suggestion {
  const facts = computeFacts(record, params);
  const facts_tom_tat = summarizeFacts(facts);
  const phien_ban_luat = opts.phien_ban_luat ?? 'rules/3';

  if (opts.baoGomLuatNhap) {
    return suggestCore(facts, facts_tom_tat, rules, phien_ban_luat);
  }
  return suggestApprovedWithDraftNotice(facts, facts_tom_tat, rules, phien_ban_luat);
}

/** Chạy song song cả luật đã duyệt (`goi_y`) và toàn bộ luật kể cả nháp (`goi_y_ca_luat_nhap`) trên cùng dữ kiện. */
export function suggestWithDrafts(
  record: CaRecord,
  rules: Rule[],
  params: Params,
  opts: { phien_ban_luat?: string } = {},
): { goi_y: Suggestion; goi_y_ca_luat_nhap: Suggestion; facts: Facts } {
  const facts = computeFacts(record, params);
  const facts_tom_tat = summarizeFacts(facts);
  const phien_ban_luat = opts.phien_ban_luat ?? 'rules/3';
  return {
    goi_y: suggestApprovedWithDraftNotice(facts, facts_tom_tat, rules, phien_ban_luat),
    goi_y_ca_luat_nhap: suggestCore(facts, facts_tom_tat, rules, phien_ban_luat),
    facts,
  };
}
