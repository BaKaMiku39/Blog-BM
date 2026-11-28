/**
 * 头像卡横幅的天气 —— 晴 / 多云 / 雨 / 雪 四选一。
 *
 * 数据来自高德开放平台，两步：
 *   1. `/v3/ip`：把访客 IP 换成城市（adcode）；
 *   2. `/v3/weather/weatherInfo`：查该城市实时天气，把中文天气词翻成横幅那四张图。
 *
 * 定位不到（内网 IP、境外、接口出错）就用 `src/config/site.ts` 里的默认城市，
 * 再不行就当晴天 —— 横幅是装饰，绝不能因为它打不开页面。
 *
 * 注意：访客 IP 会发给高德用于定位，这是这个方案的前提；不想这么做就把
 * `.env` 的 AMAP_KEY 清空，横幅会固定用默认城市的天气。
 *
 * 缓存两层：IP → 城市 6 小时，城市 → 天气 15 分钟。首次最多等 FIRST_WAIT，
 * 超了先返回兜底值，请求继续在后台跑，下次访问就是真天气。
 */
import { env } from '../config';
import { site } from '../config/site';

export type WeatherKind = 'clear' | 'cloud' | 'rain' | 'snow';

/** 后台「天气」分组传进来的覆盖值；缺省就用 .env / site.ts */
export type WeatherOptions = {
  key?: string;
  city?: string;
  adcode?: string;
};

export interface WeatherNow {
  kind: WeatherKind;
  /** 摄氏温度，没取到就是 null */
  temperature: number | null;
  /** 「苏州市 · 多云 7°C」，给 title / 调试用 */
  label: string;
  /** true = 真实天气，false = 兜底值 */
  live: boolean;
  /** 取到该值的时刻（毫秒），缓存判断用 */
  at: number;
}

const WEATHER_TTL = 15 * 60 * 1000;
const PLACE_TTL = 6 * 60 * 60 * 1000;
/** 定位失败后别反复问同一个 IP */
const PLACE_FAIL_TTL = 30 * 60 * 1000;
const FAIL_TTL = 60 * 1000;
const FAIL_MAX = 30 * 60 * 1000;
/** 首次取数最多等这么久，超了先用兜底值渲染 */
const FIRST_WAIT = 900;
/** 后台那次请求自己的超时；不挡页面，可以放宽点 */
const TIMEOUT = 5000;
/** 缓存条数上限，防止被扫描器刷爆内存 */
const MAX_ENTRIES = 500;

const FALLBACK: WeatherNow = { kind: 'clear', temperature: null, label: '晴', live: false, at: 0 };

/** 高德返回的天气词是固定词表，显式写出来比拼正则可靠 */
const WORD_KIND: Record<string, WeatherKind> = {
  晴: 'clear',
  晴间多云: 'cloud',
  晴转多云: 'cloud',
  多云: 'cloud',
  多云转晴: 'cloud',
  少云: 'cloud',
  阴: 'cloud',
  雾: 'cloud',
  霾: 'cloud',
  浮尘: 'cloud',
  扬沙: 'cloud',
  沙尘暴: 'cloud',
  强沙尘暴: 'cloud',
  阵雨: 'rain',
  雷阵雨: 'rain',
  雷阵雨伴有冰雹: 'rain',
  小雨: 'rain',
  中雨: 'rain',
  大雨: 'rain',
  暴雨: 'rain',
  大暴雨: 'rain',
  特大暴雨: 'rain',
  雨夹雪: 'snow',
  阵雪: 'snow',
  小雪: 'snow',
  中雪: 'snow',
  大雪: 'snow',
  暴雪: 'snow',
  冰雹: 'snow',
};

const KIND_LABEL: Record<WeatherKind, string> = { clear: '晴', cloud: '多云', rain: '雨', snow: '雪' };

/**
 * 中文天气词 → 横幅四态。
 * 词表外的（「小雨转中雨」这类组合词）按关键字兜底：先雪、再雨、再云，最后晴天。
 */
export function kindOfText(raw: string): WeatherKind {
  const word = String(raw || '').trim();
  if (!word) return 'clear';
  if (WORD_KIND[word]) return WORD_KIND[word];
  if (/雨夹雪|雪|冰雹/.test(word)) return 'snow';
  if (/雨/.test(word)) return 'rain';
  if (/多云|阴|雾|霾|沙|尘/.test(word)) return 'cloud';
  if (/晴/.test(word)) return 'clear';
  return 'clear';
}

/* ---------------- 缓存 ---------------- */

const weathers = new Map<string, WeatherNow>();
const places = new Map<string, { adcode: string; city: string; at: number }>();
const placeFails = new Map<string, number>();
const inflight = new Map<string, Promise<WeatherNow>>();

let lastFailAt = 0;
let failCount = 0;
let warned = false;

/** 超上限就丢掉最早写进来的那条（Map 保持插入顺序，够用了） */
function trim<T>(map: Map<string, T>): void {
  while (map.size > MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** 同样的错只喊一次，免得刷日志 */
function warnOnce(reason: string): void {
  if (warned) return;
  warned = true;
  console.warn(`[weather] 取天气失败（${reason}），横幅先按晴天处理`);
}

/** 连续失败时把重试间隔翻倍，最多半小时 */
function backoff(): number {
  return Math.min(FAIL_TTL * 2 ** Math.max(failCount - 1, 0), FAIL_MAX);
}

/* ---------------- IP 处理 ---------------- */

function normalizeIp(value: string): string {
  let ip = String(value || '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') return '';
  if (/^127\./.test(ip)) return '';
  return ip;
}

function isPrivateIp(ip: string): boolean {
  if (!ip) return true;
  if (ip.includes(':')) {
    const head = ip.toLowerCase();
    return head === '::1' || head.startsWith('fc') || head.startsWith('fd') || head.startsWith('fe80');
  }
  return /^10\./.test(ip)
    || /^192\.168\./.test(ip)
    || /^169\.254\./.test(ip)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
}

/**
 * 从请求头里取访客 IP。
 *
 * nginx 用的是 `$proxy_add_x_forwarded_for`：它会把真实对端**追加**在末尾，
 * 前面那几段是访客自己能随便伪造的。所以取最后一段，别取第一段 ——
 * 否则改个请求头就能让站点去查任意城市的天气，白烧额度。
 * 配了 `X-Real-IP` 时优先用它；没有反代就退回 Astro 给的 socket 地址。
 */
export function ipOf(headers: Headers, fallback = ''): string {
  const real = headers.get('x-real-ip')?.trim();
  const forwarded = headers.get('x-forwarded-for')?.split(',').pop()?.trim();
  return normalizeIp(real || forwarded || fallback);
}

/* ---------------- 高德 ---------------- */

/** 高德在「查不到」时会把字段返回成 []，统一收敛成字符串 */
function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

async function fetchJson(url: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT),
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = (await response.json()) as Record<string, unknown>;
  // 高德用 status=1 表示成功，失败时 info 里有人话（配额超限、key 无效…）
  if (String(data.status) !== '1') {
    throw new Error(`高德 ${String(data.info || '返回失败')}(${String(data.infocode || '')})`);
  }
  return data;
}

/** IP → 城市；拿不到就返回 null（并记一笔，半小时内不再问） */
async function locate(ip: string, key: string): Promise<{ adcode: string; city: string } | null> {
  const now = Date.now();
  const cached = places.get(ip);
  if (cached && now - cached.at < PLACE_TTL) return cached;

  const failedAt = placeFails.get(ip);
  if (failedAt && now - failedAt < PLACE_FAIL_TTL) return null;

  const data = await fetchJson(`https://restapi.amap.com/v3/ip?key=${encodeURIComponent(key)}&ip=${encodeURIComponent(ip)}`);
  const adcode = textOf(data.adcode);
  if (!adcode) {
    placeFails.set(ip, now);
    trim(placeFails);
    return null;
  }

  const place = { adcode, city: textOf(data.city) || textOf(data.province), at: now };
  places.set(ip, place);
  placeFails.delete(ip);
  trim(places);
  return place;
}

async function fetchWeather(adcode: string, key: string, fallbackCity: string): Promise<WeatherNow> {
  const data = await fetchJson(
    `https://restapi.amap.com/v3/weather/weatherInfo?key=${encodeURIComponent(key)}&city=${encodeURIComponent(adcode)}&extensions=base`,
  );
  const live = Array.isArray(data.lives) ? (data.lives[0] as Record<string, unknown> | undefined) : undefined;
  if (!live) throw new Error('返回里没有 lives');

  const word = textOf(live.weather);
  const kind = kindOfText(word);
  const rawTemp = Number(textOf(live.temperature));
  const temperature = Number.isFinite(rawTemp) ? Math.round(rawTemp) : null;
  const city = textOf(live.city) || fallbackCity;

  return {
    kind,
    temperature,
    label: `${city} · ${word || KIND_LABEL[kind]}${temperature === null ? '' : ` ${temperature}°C`}`,
    live: true,
    at: Date.now(),
  };
}

/** 定位 + 查天气，结果写进两层缓存 */
async function resolve(ip: string, key: string, fallbackAdcode: string, fallbackCity: string): Promise<WeatherNow> {
  let adcode: string = fallbackAdcode;

  if (ip) {
    try {
      const place = await locate(ip, key);
      if (place) adcode = place.adcode;
    } catch (error) {
      // 接口本身出错也算「定位不到」，半小时内别再为这个 IP 反复请求
      placeFails.set(ip, Date.now());
      trim(placeFails);
      warnOnce(error instanceof Error ? error.message : String(error));
    }
  }

  // 同一城市可能已经被别的访客查过，别重复浪费额度
  const reuse = weathers.get(adcode);
  if (reuse && Date.now() - reuse.at < WEATHER_TTL) return reuse;

  const value = await fetchWeather(adcode, key, fallbackCity);
  weathers.set(adcode, value);
  trim(weathers);
  return value;
}

function track(ip: string, key: string, fallbackAdcode: string, fallbackCity: string): Promise<WeatherNow> {
  const id = `${ip || '_default'}|${fallbackAdcode}`;
  const running = inflight.get(id);
  if (running) return running;

  const task = resolve(ip, key, fallbackAdcode, fallbackCity)
    .then(value => {
      lastFailAt = 0;
      failCount = 0;
      return value;
    })
    .catch((error: unknown) => {
      failCount += 1;
      lastFailAt = Date.now();
      warnOnce(error instanceof Error ? error.message : String(error));
      return FALLBACK;
    })
    .finally(() => {
      inflight.delete(id);
    });

  inflight.set(id, task);
  return task;
}

/* ---------------- 对外 ---------------- */

/**
 * 拿当前访客所在地的天气。
 *
 * - 这个 IP 的城市已知、城市天气也没过期：立刻返回，零等待；
 * - 只差天气：先给旧值，后台刷新；
 * - 完全没数据：最多等 FIRST_WAIT，超了返回兜底值，请求仍在后台跑。
 */
export async function getWeather(rawIp = '', options: WeatherOptions = {}): Promise<WeatherNow> {
  // 后台「天气」里配的值优先，其次 .env / site.ts —— 这样不改代码也能换 key 和默认城市
  const key = options.key || env.weather.amapKey;
  const fallbackCity = options.city || site.weather.city;
  const fallbackAdcode = options.adcode || site.weather.adcode;
  if (!key) return FALLBACK;

  const candidate = normalizeIp(rawIp);
  const ip = isPrivateIp(candidate) ? '' : candidate;
  const now = Date.now();
  const place = ip ? places.get(ip) : undefined;
  const adcode = place?.adcode || fallbackAdcode;

  const cached = weathers.get(adcode);
  const fresh = cached && now - cached.at < WEATHER_TTL;
  // 这个 IP 最近定位失败过，就直接当「用默认城市」，别再为它等两秒
  const locateFailedAt = ip ? placeFails.get(ip) : 0;
  const locateGivenUp = Boolean(locateFailedAt) && now - (locateFailedAt as number) < PLACE_FAIL_TTL;
  const needLocate = Boolean(ip) && !place && !locateGivenUp;

  if (!needLocate && fresh) return cached;

  const inBackoff = Boolean(lastFailAt) && now - lastFailAt < backoff();

  if (!needLocate && cached) {
    if (!inBackoff) void track(ip, key, fallbackAdcode, fallbackCity);
    return cached;
  }
  if (inBackoff) return FALLBACK;

  const request = track(ip, key, fallbackAdcode, fallbackCity);
  const timeout = new Promise<WeatherNow>(resolveWith => {
    setTimeout(() => resolveWith(FALLBACK), FIRST_WAIT);
  });
  return Promise.race([request, timeout]);
}
