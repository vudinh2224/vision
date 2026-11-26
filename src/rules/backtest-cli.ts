import { runBacktest } from './backtest';

function parseCliArgs(argv: string[]): { casesDirs: string[]; outDir?: string } {
  const casesDirs: string[] = [];
  let outDir: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--ra') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error('Thiếu đường dẫn sau tham số --ra.');
      outDir = next;
      i++;
    } else if (arg.startsWith('--ra=')) {
      outDir = arg.slice(5);
      if (!outDir) throw new Error('Thiếu đường dẫn trong tham số --ra=.');
    } else if (arg.startsWith('--')) {
      throw new Error(`Tham số không hỗ trợ: ${arg}`);
    } else {
      casesDirs.push(arg);
    }
  }
  return { casesDirs, outDir };
}

try {
  const args = parseCliArgs(process.argv.slice(2));
  const { report, outDir } = runBacktest({
    ...(args.casesDirs.length ? { casesDirs: args.casesDirs } : {}),
    ...(args.outDir ? { outDir: args.outDir } : {}),
  });
  const s = report.tom_tat;
  console.log(`[BACKTEST] Xong (${s.phien_ban_luat}).`);
  console.log(`  Tổng ca đối chiếu: ${s.tong_ca_doi_chieu} (chưa xử lý: ${s.so_chua_xu_ly}, loại trừ: ${s.so_loai_tru}, trùng lặp: ${s.so_trung_lap_url_don_id}, file hỏng: ${s.so_file_hong})`);
  console.log(`  Khớp: ${s.khop} | Lệch: ${s.lech} | Đúng chỗ cần hỏi: ${s.dung_cho_can_hoi} | Bỏ sót: ${s.bo_sot}`);
  console.log(`  Đã xuất báo cáo tại: ${outDir}`);
} catch (err) {
  console.error(`[BACKTEST] Lỗi: ${(err as Error).message}`);
  process.exitCode = 1;
}
