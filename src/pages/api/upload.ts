import type { APIRoute } from 'astro';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { isAdmin, json, sameOrigin } from '../../lib/auth';

/**
 * 图片上传：统一转 WebP + 生成缩略图。
 *
 * - 位图（PNG/JPEG/WebP/AVIF）→ 长边压到 2000 以内、质量 82 的 WebP，体积通常只剩三分之一；
 * - GIF 保留原文件（转 WebP 会掉动画），另外用它第一帧生成缩略图；
 * - 缩略图长边 480，媒体库九宫格用它，别让后台一屏拉几十张原图。
 *
 * 文件命名带时间戳和随机串，[name].ts 按这个格式校验，避免路径穿越。
 */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']);
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_EDGE = 2000;
const THUMB_EDGE = 480;

export const POST: APIRoute = async context => {
  if (!isAdmin(context)) return json({ error: '请先登录' }, 401);
  if (!sameOrigin(context.request)) return json({ error: '请求来源无效' }, 403);

  const form = await context.request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File) || !IMAGE_TYPES.has(file.type)) return json({ error: '只支持 PNG、JPEG、WebP、GIF、AVIF' }, 400);
  if (file.size > MAX_BYTES) return json({ error: '图片不能超过 8MB' }, 400);

  const input = Buffer.from(await file.arrayBuffer());
  let width = 0;
  let height = 0;
  try {
    const meta = await sharp(input).metadata();
    width = meta.width || 0;
    height = meta.height || 0;
  } catch {
    return json({ error: '这个文件不是能识别的图片' }, 400);
  }

  const base = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const animated = file.type === 'image/gif';
  const mainName = `${base}${animated ? '.gif' : '.webp'}`;
  const thumbName = `${base}-thumb.webp`;

  let main: Buffer;
  if (animated) {
    main = input;
  } else {
    try {
      main = await sharp(input)
        .rotate() // 手机照片的 EXIF 方向
        .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82, effort: 4 })
        .toBuffer();
    } catch {
      return json({ error: '图片转换失败，换一张试试' }, 400);
    }
  }

  let thumb: Buffer;
  try {
    thumb = await sharp(input)
      .rotate()
      .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 70, effort: 3 })
      .toBuffer();
  } catch {
    // 缩略图失败不挡上传，媒体库会退回用原图
    thumb = Buffer.alloc(0);
  }

  const dir = path.join(process.cwd(), 'data', 'uploads');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, mainName), main, { flag: 'wx' });
  if (thumb.length) await fs.writeFile(path.join(dir, thumbName), thumb, { flag: 'wx' });

  return json({
    url: `/uploads/${mainName}`,
    thumb: thumb.length ? `/uploads/${thumbName}` : `/uploads/${mainName}`,
    width,
    height,
    size: main.length,
    originalSize: file.size,
  });
};
