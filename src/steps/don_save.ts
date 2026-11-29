import fs from 'node:fs';
import path from 'node:path';
import { dirs } from '../paths';
import { WorkError, type StepFn } from '../engine/types';
import { donLabel } from '../util/don-label';
import { PHIEN_BAN_BO_DOC } from './don_read';
import { recordCaseUuids } from './util';

const safeUrl = (u: string) => { try { const x = new URL(u); return x.origin + x.pathname; } catch { return ''; } };

const parseBoDocVersion = (v: unknown): number => {
  const m = /^don-read\/(\d+)$/.exec(String(v ?? '').trim());
  return m ? Number(m[1]) : 0;
};

/** Liệt kê các ca đã lưu trong sổ ca (data/cases) để làm mới bằng bộ đọc hiện tại. */
export const liet_ke_ca_da_luu: StepFn = async (ctx, params) => {
  const casesDir = path.resolve(String(params.thuMuc ?? dirs.cases));
  const chiCaCu = params.chiCaCu !== false;
  const chiCoBanScan = params.chiCoBanScan === true;
  const boQuaDaLuuScan = params.boQuaDaLuuScan === true;
  const max = Math.max(0, Number(params.max ?? 60) || 60);
  const curVer = parseBoDocVersion(PHIEN_BAN_BO_DOC);

  ctx.vars.casesDir = casesDir;
  if (!fs.existsSync(casesDir)) {
    ctx.vars.rows = [];
    ctx.vars.rowCount = 0;
    const msg = 'Có 0 ca; chọn 0 ca cần làm mới.';
    ctx.log.info(msg);
    return { message: msg };
  }

  const files = fs.readdirSync(casesDir).filter((f) => f.toLowerCase().endsWith('.json')).sort();
  let tongCa = 0;
  const selected: Array<{ rowKey: string; maDon: string | null; tab: string | null; thuMuc: string; uuTienScan?: number }> = [];

  for (const file of files) {
    let rec: any;
    try {
      rec = JSON.parse(fs.readFileSync(path.join(casesDir, file), 'utf8'));
    } catch (err) {
      ctx.log.warn(`Bỏ qua file ca hỏng ${file}: ${(err as Error).message}`, undefined, 'work');
      continue;
    }
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
      ctx.log.warn(`Bỏ qua file ca hỏng ${file}: nội dung không phải đối tượng JSON.`, undefined, 'work');
      continue;
    }
    tongCa++;
    const urlDonId = String(rec.don?.urlDonId ?? path.basename(file, '.json')).trim();
    const maDon = rec.don?.tieuDe?.maDon ?? null;
    const tab = rec.soCa?.tab ?? null;

    if (chiCoBanScan && rec.don?.banScan?.coKhungXem !== true) continue;
    if (boQuaDaLuuScan && fs.existsSync(path.join(dirs.scans, urlDonId, 'meta.json'))) continue;

    if (chiCaCu) {
      const oldVer = parseBoDocVersion(rec.meta?.phienBanBoDoc);
      const textVal = rec.don?.noiDung?.text;
      const thieuText = textVal === undefined || (textVal === null && rec.don?.noiDung?.co !== false);
      if (oldVer >= curVer && !thieuText) continue;
    }

    const nguoi = Array.isArray(rec.don?.nguoiDungDon) ? rec.don.nguoiDungDon : [];
    const uuTienScan = (nguoi.some((p: any) => p?.coCccd === false) ? 4 : 0)
      + (nguoi.some((p: any) => p?.nguon === 'nguoiGuiDon') ? 2 : 0)
      + (!rec.don?.banAn ? 1 : 0);
    selected.push({ rowKey: urlDonId, maDon, tab, thuMuc: casesDir, uuTienScan });
  }

  selected.sort((a, b) => (b.uuTienScan ?? 0) - (a.uuTienScan ?? 0) || a.rowKey.localeCompare(b.rowKey));
  const chosen = selected.slice(0, max);

  ctx.vars.rows = chosen;
  ctx.vars.rowCount = chosen.length;
  ctx.vars.scanRemaining = Math.max(0, selected.length - chosen.length);
  const scanText = chiCoBanScan ? ' cần lưu scan' : ' cần làm mới';
  const msg = `Có ${tongCa} ca; chọn ${chosen.length} ca${scanText}${ctx.vars.scanRemaining > 0 ? ` (còn ${ctx.vars.scanRemaining} ca sau)` : ''}.`;
  return { message: msg };
};

/** Ghi hồ sơ đã đọc của một đơn thành file JSON CỤC BỘ (data/runs/<runId>/don/<uuid>.json). Không gửi đi đâu. */
export const luu_ho_so: StepFn = async (ctx, params) => {
  const don = ctx.vars.don; const lq = ctx.vars.lienQuan;
  if (!don || !don.urlDonId) throw new WorkError('no_don', 'Chưa có dữ liệu đơn để lưu hồ sơ (cần read_don trước).', undefined, 'error');
  // Ghi đè chỉ khi flow yêu cầu rõ (ghiDe). Mở đơn bằng URL KHÔNG có nghĩa là ghi đè (M2a/M2b mở thẳng bằng URL cho mọi đơn).
  const isOverwrite = Boolean(params.ghiDe);
  const soHieuMoi = String(don.thongTinChung?.soHieuDon ?? '').trim();

  const dir = path.join(dirs.runs, ctx.runId, 'don'); fs.mkdirSync(dir, { recursive: true });
  const canhBao = [...(don.canhBao ?? []), ...(lq?.canhBao ?? [])];
  const record = {
    meta: { docLuc: new Date().toISOString(), runId: ctx.runId, flowId: ctx.flowId, url: safeUrl(ctx.page.url()), phienBanBoDoc: PHIEN_BAN_BO_DOC },
    don, lienQuan: { banAn: lq?.banAn ?? [], ketQuaGiaiQuyet: lq?.ketQuaGiaiQuyet ?? [], don: lq?.don ?? [] }, canhBao,
    thongBaoHeThongGapKhiDoc: ctx.watcher.recentNotices?.() ?? [],
  };
  fs.writeFileSync(path.join(dir, `${don.urlDonId}.json`), JSON.stringify(record, null, 2));

  // Sổ ca: bản lưu chung theo mã đơn (data/cases/<uuid>.json) để lần sau bỏ qua đơn đã lấy; dùng để học quy tắc.
  if (params.soCa) {
    if (params.chiLuuCoScan && don.banScan?.coKhungXem === false) {
      recordCaseUuids(path.join(dirs.data, 'cases-he-cu.json'), [don.urlDonId], record.meta.docLuc);
    } else {
      const casesDir = path.resolve(String(params.thuMuc ?? ctx.vars.item?.thuMuc ?? ctx.vars.casesDir ?? dirs.cases));
    fs.mkdirSync(casesDir, { recursive: true });
    const caseFile = path.join(casesDir, `${don.urlDonId}.json`);
    let prevSoCa: Record<string, unknown> | null = null;
    let prevDocLuc: string | null = null;
    let prevSoHieu = '';

    if (fs.existsSync(caseFile)) {
      try {
        const old = JSON.parse(fs.readFileSync(caseFile, 'utf8'));
        if (old && typeof old.soCa === 'object' && old.soCa) prevSoCa = old.soCa;
        if (typeof old?.meta?.docLuc === 'string') prevDocLuc = old.meta.docLuc;
        prevSoHieu = String(old?.don?.thongTinChung?.soHieuDon ?? '').trim();
      } catch (err) {
        ctx.log.warn(`Không đọc được soCa cũ của ${donLabel(don)}: ${(err as Error).message}`, undefined, 'work');
      }
      // Chỉ chặn khi bản cũ CÓ số hiệu mà lần đọc mới mất số hiệu (đọc hỏng). Đơn hệ cũ vốn không có số hiệu thì cho qua.
      if (isOverwrite && prevSoHieu && !soHieuMoi) {
        throw new WorkError('incomplete_don', 'Hồ sơ đọc thiếu Số hiệu đơn (soHieuDon) trong khi bản cũ có; không ghi đè bản cũ.', undefined, 'error');
      }
      if (isOverwrite) {
        const backupDir = path.join(casesDir, '_cu');
        const backupFile = path.join(backupDir, `${don.urlDonId}.json`);
        if (!fs.existsSync(backupFile)) {
          fs.mkdirSync(backupDir, { recursive: true });
          fs.copyFileSync(caseFile, backupFile);
        }
      }
    }

    const nowIso = record.meta.docLuc;
    const layLanDau = typeof prevSoCa?.layLanDau === 'string' && prevSoCa.layLanDau
      ? prevSoCa.layLanDau
      : (prevDocLuc ?? nowIso);
    const nonEmptyStr = (v: unknown): string | null => {
      const s = typeof v === 'string' ? v.trim() : '';
      return s || null;
    };
    const tab =
      nonEmptyStr(ctx.vars.openedDon?.tab) ??
      nonEmptyStr(params.tab) ??
      nonEmptyStr(prevSoCa?.tab) ??
      null;
    const rowsList = Array.isArray(ctx.vars.rows) ? ctx.vars.rows : [];
    const rowMeta = rowsList.find((x: any) => x.rowKey === don.urlDonId) ?? ctx.vars.item;
    const nguoiXuLyDanhSach = rowMeta?.nguoiXuLy ?? (prevSoCa?.nguoiXuLyDanhSach as string | null | undefined) ?? null;
    const trangThaiDanhSach = rowMeta?.trangThai ?? (prevSoCa?.trangThaiDanhSach as string | null | undefined) ?? null;
    const soCa = {
      ...(prevSoCa ?? {}),
      tab,
      nguoiXuLyDanhSach,
      trangThaiDanhSach,
      layLanDau,
      laySauTuRun: ctx.runId,
      ...(isOverwrite ? { lamMoiLuc: nowIso } : {}),
    };
    fs.writeFileSync(caseFile, JSON.stringify({ ...record, soCa }, null, 2));
    }
  }

  // tóm tắt KHÔNG chứa họ tên/địa chỉ/nội dung: dùng cho tab Kết quả
  const sumFile = path.join(dirs.runs, ctx.runId, 'don-summary.json');
  let sum: any[] = []; try { sum = JSON.parse(fs.readFileSync(sumFile, 'utf8')); } catch { sum = []; }
  sum = sum.filter((x) => x.urlDonId !== don.urlDonId);
  sum.push({ urlDonId: don.urlDonId, maDon: don.tieuDe.maDon, loaiForm: don.loaiForm, soNguoiDungDon: don.nguoiDungDon.length, soDonLienQuan: record.lienQuan.don.length, soBanAnLienQuan: record.lienQuan.banAn.length, soKetQuaGiaiQuyet: record.lienQuan.ketQuaGiaiQuyet.length, soCanhBao: canhBao.length, daXuLy: don.thanhTienTrinh.daXuLy });
  fs.writeFileSync(sumFile, JSON.stringify(sum, null, 2));
  const msg = `Đã lưu hồ sơ đơn ${donLabel(don)} (${don.loaiForm}): ${record.lienQuan.don.length} đơn liên quan, ${canhBao.length} cảnh báo.`;
  ctx.log.info(msg); return { message: msg };
};
