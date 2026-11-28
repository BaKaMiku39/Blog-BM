import type { APIRoute } from 'astro';
import { isAdmin, json, sameOrigin } from '../../lib/auth';
import { listRevisions, readRevision, restoreRevision } from '../../lib/revisions';

/**
 * 文章修订历史。
 *
 * GET  ?slug=xxx            → 版本列表（时间倒序）
 * GET  ?slug=xxx&name=yyy   → 某个版本的原文（预览用）
 * POST { slug, name }       → 恢复该版本（恢复前会先给当前版本留底）
 */
export const GET: APIRoute = async context => {
  if (!isAdmin(context)) return json({ error: '请先登录' }, 401);
  const slug = context.url.searchParams.get('slug') || '';
  const name = context.url.searchParams.get('name') || '';
  try {
    if (name) return json({ content: await readRevision(slug, name) });
    return json({ revisions: await listRevisions(slug) });
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }
};

export const POST: APIRoute = async context => {
  if (!isAdmin(context)) return json({ error: '请先登录' }, 401);
  if (!sameOrigin(context.request)) return json({ error: '请求来源无效' }, 403);
  try {
    const body = (await context.request.json().catch(() => ({}))) as Record<string, unknown>;
    const slug = String(body.slug || '');
    const name = String(body.name || '');
    await restoreRevision(slug, name);
    return json({ ok: true, revisions: await listRevisions(slug) });
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }
};
