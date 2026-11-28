import type { APIRoute } from 'astro';
import { isAdmin, json, sameOrigin } from '../../lib/auth';
import { ensureDailyBackup, exportArchive, listBackups } from '../../lib/backup';

/**
 * 备份接口：
 *   GET               → 最近 14 天的每日备份列表
 *   GET ?download=1   → 打包 data 目录下载（含图片）
 *   POST { action }   → 立即做一次每日备份
 */
export const GET: APIRoute = async context => {
  if (!isAdmin(context)) return json({ error: '请先登录' }, 401);
  if (context.url.searchParams.get('download') === '1') {
    try {
      const { buffer, files } = await exportArchive();
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      return new Response(new Uint8Array(buffer), {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="bakamiku-${stamp}.zip"`,
          'Content-Length': String(buffer.length),
          'Cache-Control': 'no-store',
          'X-Backup-Files': String(files),
        },
      });
    } catch (error) {
      return json({ error: (error as Error).message || '导出失败' }, 500);
    }
  }
  return json(await listBackups());
};

export const POST: APIRoute = async context => {
  if (!isAdmin(context)) return json({ error: '请先登录' }, 401);
  if (!sameOrigin(context.request)) return json({ error: '请求来源无效' }, 403);
  const date = await ensureDailyBackup(true);
  if (!date) return json({ error: '备份失败，可能是 data 目录没有写权限' }, 500);
  return json({ ok: true, date, ...(await listBackups()) });
};
