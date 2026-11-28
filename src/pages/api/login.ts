import type { APIRoute } from 'astro';
import { checkPassword, configured, json, sameOrigin, setSession } from '../../lib/auth';
import { clearFailures, clientIp, humanSeconds, recordFailure, retryAfter } from '../../lib/rate-limit';

/**
 * 登录：同一 IP 10 分钟内错 5 次锁 15 分钟。
 * 被锁时返回 429 + Retry-After，后台直接把「请 X 分钟后再试」显示出来。
 */
export const POST: APIRoute = async context => {
  if (!sameOrigin(context.request)) return json({ error: '请求来源无效' }, 403);
  if (!configured()) return json({ error: '请先配置 ADMIN_PASSWORD 和 SESSION_SECRET' }, 503);

  const ip = clientIp(context.request.headers);
  const wait = retryAfter(ip);
  if (wait) {
    return json(
      { error: `试错次数太多，请${humanSeconds(wait)}后再试` },
      429,
      { 'Retry-After': String(wait) },
    );
  }

  const data = await context.request.json().catch(() => ({}));
  if (!checkPassword(String(data.password || ''))) {
    const blocked = recordFailure(ip);
    if (blocked) {
      return json(
        { error: `密码错误次数过多，已锁定，请${humanSeconds(blocked)}后再试` },
        429,
        { 'Retry-After': String(blocked) },
      );
    }
    return json({ error: '密码错误' }, 401);
  }

  clearFailures(ip);
  setSession(context);
  return json({ ok: true });
};
