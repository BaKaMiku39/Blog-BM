import type { APIRoute } from 'astro';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isAdmin, json, sameOrigin } from '../../lib/auth';

/**
 * 媒体库：列出 / 删除 data/uploads 里的图。
 *
 * GET   → 按上传时间倒序，最多 200 张；带缩略图地址和体积。
 * DELETE → `{ name }`，同时删原图与缩略图；只认上传生成的文件名，其它路径一律拒绝。
 */
const NAME = /^(\d+-[a-f0-9]{12})(-thumb)?\.(png|jpg|webp|gif|avif)$/;
const MAX_ITEMS = 200;
const dir = path.join(process.cwd(), 'data', 'uploads');

type Item = {
  name: string;
  url: string;
  thumb: string;
  size: number;
  at: number;
};

export const GET: APIRoute = async context => {
  if (!isAdmin(context)) return json({ error: '请先登录' }, 401);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return json({ items: [], total: 0 });
  }

  // 只保留原图（缩略图跟着原图一起返回）
  const bases = names
    .map(name => ({ name, match: NAME.exec(name) }))
    .filter(({ match }) => match && !match[2])
    .map(({ name }) => name);

  const items: Item[] = [];
  await Promise.all(
    bases.map(async name => {
      try {
        const stat = await fs.stat(path.join(dir, name));
        const base = name.replace(/\.[a-z]+$/i, '');
        const thumbName = `${base}-thumb.webp`;
        const hasThumb = names.includes(thumbName);
        items.push({
          name,
          url: `/uploads/${name}`,
          thumb: `/uploads/${hasThumb ? thumbName : name}`,
          size: stat.size,
          at: stat.mtimeMs,
        });
      } catch {
        // 刚好被删掉就跳过
      }
    }),
  );

  items.sort((a, b) => b.at - a.at);
  return json({
    items: items.slice(0, MAX_ITEMS),
    total: items.length,
    bytes: items.reduce((sum, item) => sum + item.size, 0),
  });
};

export const DELETE: APIRoute = async context => {
  if (!isAdmin(context)) return json({ error: '请先登录' }, 401);
  if (!sameOrigin(context.request)) return json({ error: '请求来源无效' }, 403);
  const body = (await context.request.json().catch(() => ({}))) as Record<string, unknown>;
  const name = String(body.name || '');
  const match = NAME.exec(name);
  if (!match || match[2]) return json({ error: '文件名不合法' }, 400);

  const base = match[1];
  await fs.rm(path.join(dir, name), { force: true });
  await fs.rm(path.join(dir, `${base}-thumb.webp`), { force: true });
  return json({ ok: true });
};
