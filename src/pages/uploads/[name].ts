import type { APIRoute } from 'astro';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const types: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

/** 普通上传的文件名：`时间戳-12位随机串`，缩略图再带 `-thumb` */
const RANDOM_NAME = /^\d+-[a-f0-9]{12}(?:-thumb)?\.(png|jpg|webp|gif|avif)$/;

/**
 * 固定槽位：本站资料的头像和首页图。
 * 内容会被覆盖，链接不变，所以不能长缓存，每次让浏览器回来问一句。
 */
const FIXED_NAME = /^(?:site-avatar|site-preview)(?:-thumb)?\.webp$/;

export const GET: APIRoute = async ({ params, request }) => {
  const name = params.name || '';
  const fixed = FIXED_NAME.test(name);
  if (!fixed && !RANDOM_NAME.test(name)) return new Response(null, { status: 404 });

  const file = path.join(process.cwd(), 'data', 'uploads', name);
  try {
    const stat = await fs.stat(file);
    const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    const mime = types[name.split('.').pop() || ''] || 'application/octet-stream';

    if (fixed) {
      // 换图后同一个地址要给新内容：有 ETag 就走 304，没变不重传
      if (request.headers.get('if-none-match') === etag) {
        return new Response(null, {
          status: 304,
          headers: { ETag: etag, 'Cache-Control': 'public, max-age=0, must-revalidate' },
        });
      }
      const bytes = await fs.readFile(file);
      return new Response(bytes, {
        headers: {
          'Content-Type': mime,
          ETag: etag,
          'Cache-Control': 'public, max-age=0, must-revalidate',
        },
      });
    }

    const bytes = await fs.readFile(file);
    return new Response(bytes, {
      headers: {
        'Content-Type': mime,
        // 文件名带时间戳和随机串，内容永不变化，可以长缓存
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
};
