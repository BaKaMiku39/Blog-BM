import type { APIRoute } from 'astro';
import { isAdmin, json, sameOrigin } from '../../lib/auth';
import { DesignConflictError, designFileExists, getDesign, saveDesign, type Design } from '../../lib/design';

/**
 * 这个接口是公开可读的（设计数据都是页面上看得见的东西），
 * 但高德 key 不是 —— 它是能烧额度的密钥，只回一个「配没配」的布尔值。
 * 后台把输入框留空提交时，saveDesign 会保留原来的 key。
 */
const publicDesign = (design: Design) => ({ ...design, amapKey: '' });

/** 本站设计：公开可读，只有登录后能改。 */
export const GET: APIRoute = async () => {
  try {
    const design = await getDesign(true);
    return json({
      design: publicDesign(design),
      amapKeySet: Boolean(design.amapKey),
      saved: await designFileExists(),
    });
  } catch (error) {
    return json({ error: (error as Error).message }, 400);
  }
};

export const POST: APIRoute = async context => {
  if (!isAdmin(context)) return json({ error: '请先登录' }, 401);
  if (!sameOrigin(context.request)) return json({ error: '请求来源无效' }, 403);
  try {
    const body = (await context.request.json().catch(() => ({}))) as Record<string, unknown>;
    // 编辑器打开时的那一版 + 是否强制覆盖；其余字段才是设计内容
    const { baseUpdatedAt, force, ...design } = body;
    const saved = await saveDesign(design, {
      baseUpdatedAt: typeof baseUpdatedAt === 'string' ? baseUpdatedAt : undefined,
      force: force === true,
    });
    return json({ design: publicDesign(saved), amapKeySet: Boolean(saved.amapKey) });
  } catch (error) {
    if (error instanceof DesignConflictError) {
      // 409 让后台弹「要不要覆盖」，附带服务端当前值方便对比
      return json(
        { error: error.message, design: publicDesign(error.current), amapKeySet: Boolean(error.current.amapKey) },
        409,
      );
    }
    return json({ error: (error as Error).message }, 400);
  }
};
