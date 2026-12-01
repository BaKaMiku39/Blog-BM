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
 * 普通上传的文件名带时间戳和随机串，[name].ts 按这个格式校验，避免路径穿越。
 * 「本站资料」里的头像和首页图走 slot 参数，固定写到 site-avatar.webp / site-preview.webp，
 * 换图只覆盖内容、链接不变——友链里的图才不用每次重新交换。
 */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']);
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_EDGE = 2000;
const THUMB_EDGE = 480;

/** 固定链接的槽位：后台改图后地址保持不变 */
const SLOTS: Record<string, string> = {
  'site-preview': 'site-preview',
  'site-avatar': 'site-avatar',
};

const UPLOAD_NAME = /^\d+-[a-f0-9]{12}(?:-thumb)?\.(?:png|jpg|webp|gif|avif)$/;

/** 用 sharp 量一下尺寸，顺便把不能识别的文件挡掉 */
async function dimensions(input: Buffer): Promise<{ width: number; height: number } | null> {
  try {
    const meta = await sharp(input).metadata();
    return { width: meta.width || 0, height: meta.height || 0 };
  } catch {
    return null;
  }
}

/** 把任意来源的图压成固定槽位的 WebP（GIF 取首帧，固定图不需要动画） */
async function writeFixed(slot: string, input: Buffer) {
  const base = SLOTS[slot];
  const mainName = `${base}.webp`;
  const thumbName = `${base}-thumb.webp`;

  let main: Buffer;
  let thumb: Buffer;
  try {
    main = await sharp(input)
      .rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toBuffer();
    thumb = await sharp(input)
      .rotate()
      .resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 70, effort: 3 })
      .toBuffer();
  } catch {
    return null;
  }

  const dir = path.join(process.cwd(), 'data', 'uploads');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, mainName), main);
  await fs.writeFile(path.join(dir, thumbName), thumb);

  return {
    url: `/uploads/${mainName}`,
    thumb: `/uploads/${thumbName}`,
    width: 0,
    height: 0,
    size: main.length,
    originalSize: input.length,
    fixed: true,
  };
}

export const POST: APIRoute = async context => {
  if (!isAdmin(context)) return json({ error: '请先登录' }, 401);
  if (!sameOrigin(context.request)) return json({ error: '请求来源无效' }, 403);

  const contentType = context.request.headers.get('content-type') || '';

  /* ---- 模式一：从媒体库挑一张，复制到固定槽位 ---- */
  if (contentType.includes('application/json')) {
    const body = await context.request.json().catch(() => null);
    const slot = String(body?.slot || '');
    const from = String(body?.from || '');
    if (!SLOTS[slot]) return json({ error: '参数不对' }, 400);
    if (!/^\/uploads\/[^/]+$/.test(from) || !UPLOAD_NAME.test(path.basename(from))) {
      return json({ error: '只能选本站上传的图片' }, 400);
    }
    let input: Buffer;
    try {
      input = await fs.readFile(path.join(process.cwd(), 'data', 'uploads', path.basename(from)));
    } catch {
      return json({ error: '找不到这张图，刷新媒体库再试' }, 404);
    }
    const meta = await dimensions(input);
    if (!meta) return json({ error: '这个文件不是能识别的图片' }, 400);
    const saved = await writeFixed(slot, input);
    if (!saved) return json({ error: '图片转换失败，换一张试试' }, 400);
    return json({ ...saved, width: meta.width, height: meta.height });
  }

  /* ---- 模式二：直接传文件 ---- */
  const form = await context.request.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File) || !IMAGE_TYPES.has(file.type)) return json({ error: '只支持 PNG、JPEG、WebP、GIF、AVIF' }, 400);
  if (file.size > MAX_BYTES) return json({ error: '图片不能超过 8MB' }, 400);

  const input = Buffer.from(await file.arrayBuffer());
  const meta = await dimensions(input);
  if (!meta) return json({ error: '这个文件不是能识别的图片' }, 400);

  const slot = String(form?.get('slot') || '');
  if (slot && !SLOTS[slot]) return json({ error: '图片位不对' }, 400);
  if (SLOTS[slot]) {
    const saved = await writeFixed(slot, input);
    if (!saved) return json({ error: '图片转换失败，换一张试试' }, 400);
    return json({ ...saved, width: meta.width, height: meta.height });
  }

  const base = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const animated = file.type === 'image/gif';
  const mainName = `${base}${animated ? '.gif' : '.webp'}`;
  const thumbName = `${base}-thumb.webp`;
  const width = meta.width;
  const height = meta.height;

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
