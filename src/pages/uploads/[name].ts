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

/** 上传时生成的文件名：`时间戳-12位随机串`，缩略图再带 `-thumb` */
const NAME = /^\d+-[a-f0-9]{12}(?:-thumb)?\.(png|jpg|webp|gif|avif)$/;

export const GET: APIRoute = async ({ params }) => {
  const name = params.name || '';
  if (!NAME.test(name)) return new Response(null, { status: 404 });
  try {
    const bytes = await fs.readFile(path.join(process.cwd(), 'data', 'uploads', name));
    return new Response(bytes, {
      headers: {
        'Content-Type': types[name.split('.').pop() || ''] || 'application/octet-stream',
        // 文件名带时间戳和随机串，内容永不变化，可以长缓存
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
};
