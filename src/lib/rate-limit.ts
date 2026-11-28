/**
 * 登录失败节流 —— 单进程内存版。
 *
 * 同一个 IP 10 分钟内错 5 次，锁 15 分钟；输对了立刻清零。
 * 站点是单实例 Node，内存足够；重启即清空，也正好给「真忘了密码的自己」留条路。
 *
 * 只记失败，不记尝试：正常登录不受影响，扫描器也拿不到「密码对不对」之外的信息。
 */

const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 5;
const BLOCK_MS = 15 * 60 * 1000;
/** 条目上限，防止被换着 IP 刷爆内存 */
const MAX_ENTRIES = 2000;

type Entry = { hits: number[]; blockedUntil: number };

const entries = new Map<string, Entry>();

/**
 * 取客户端 IP：`x-real-ip` 优先，其次 `x-forwarded-for` 最后一段
 * （nginx 追加的那一段最可信，前面的可以被客户端伪造）。
 */
export function clientIp(headers: Headers, fallback = 'unknown'): string {
  const real = headers.get('x-real-ip')?.trim();
  const forwarded = headers.get('x-forwarded-for')?.split(',').pop()?.trim();
  return (real || forwarded || fallback).slice(0, 64);
}

function sweep(now: number): void {
  if (entries.size <= MAX_ENTRIES) return;
  for (const [key, entry] of entries) {
    const expired = entry.blockedUntil <= now && entry.hits.every(at => now - at >= WINDOW_MS);
    if (expired) entries.delete(key);
  }
}

function entryOf(key: string, now: number): Entry {
  const existing = entries.get(key);
  if (existing) return existing;
  sweep(now);
  const fresh: Entry = { hits: [], blockedUntil: 0 };
  entries.set(key, fresh);
  return fresh;
}

/** 还要等多少秒才能再试；0 表示现在可以 */
export function retryAfter(key: string): number {
  const now = Date.now();
  const entry = entries.get(key);
  if (!entry) return 0;
  if (entry.blockedUntil > now) return Math.ceil((entry.blockedUntil - now) / 1000);
  entry.hits = entry.hits.filter(at => now - at < WINDOW_MS);
  return 0;
}

/** 记一次失败；返回被锁后还要等多少秒（0 = 还没锁） */
export function recordFailure(key: string): number {
  const now = Date.now();
  const entry = entryOf(key, now);
  if (entry.blockedUntil > now) return Math.ceil((entry.blockedUntil - now) / 1000);
  entry.hits = entry.hits.filter(at => now - at < WINDOW_MS);
  entry.hits.push(now);
  if (entry.hits.length >= MAX_FAILURES) {
    entry.blockedUntil = now + BLOCK_MS;
    entry.hits = [];
    return Math.ceil(BLOCK_MS / 1000);
  }
  return 0;
}

/** 登录成功：这个 IP 的失败记录直接清掉 */
export function clearFailures(key: string): void {
  entries.delete(key);
}

/** 秒数转人话：「还差 3 分钟」 */
export function humanSeconds(seconds: number): string {
  if (seconds >= 60) return `约 ${Math.ceil(seconds / 60)} 分钟`;
  return `${Math.max(1, seconds)} 秒`;
}
