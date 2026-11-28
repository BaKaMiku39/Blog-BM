import crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { config, env } from '../config';

/**
 * 「本站设计」——站点身份、首页文案、社交链接、句签、音乐、页脚备案。
 *
 * 存在 `data/design.json`，后台 `/admin?m=design` 编辑。
 * 字段缺失就回落到 `src/config/site.ts` 与 `.env`，所以删掉这个文件也不会把站点改空。
 * 数组字段（社交、备案、句库、签文、歌曲、插画）为空数组时，前台继续用代码里的内置默认，
 * 这样老数据不需要迁移。
 */
export type SocialLink = {
  /** 图标键，前台按 SOCIAL_ICONS 映射；认不出来的画一个通用链接图标 */
  icon: string;
  label: string;
  href: string;
};

export type Filing = {
  label: string;
  href: string;
  /** 图标键：icp（工信部）/ mps（公安备案）/ moe（萌ICP）/ '' 纯文字 */
  icon: string;
};

export type Quote = {
  text: string;
  from: string;
};

export type Fortune = {
  rank: string;
  line: string;
};

export type Track = {
  /** 网易云歌曲 id，Meting 接口按它取音频 */
  id: string;
  title: string;
  artist: string;
  pic: string;
};

export type Bgm = {
  /** 自建 Meting 的服务地址；默认 /meting（线上 nginx 反代，dev 由 vite 代理） */
  base: string;
  /** Meting 的音源站：netease / tencent / kugou … */
  server: string;
  /** 取流方式，目前只用 url */
  type: string;
  songs: Track[];
};

export type Design = {
  /** 保存时间（ISO），用来发现「另一个标签页已经保存过」 */
  updatedAt: string;
  /** 顶栏左上角的站点标志 */
  logo: string;
  siteName: string;
  /** 浏览器标签页标题的后半句 */
  tagline: string;
  /** 默认 meta description */
  description: string;

  /** 高德 Web 服务 key：访客 IP 定位 + 当地天气；存这里就不用改 .env */
  amapKey: string;
  /** 定位不到时用的默认城市 */
  weatherCity: string;
  /** 默认城市的 adcode，高德行政区划里查 */
  weatherAdcode: string;

  /** 首页首屏：眉标（日文那行） */
  heroKicker: string;
  /** 首屏主标题第一行 */
  heroTitle: string;
  /** 首屏主标题第二行，前台是渐变高亮的那句 */
  heroAccent: string;
  /** 首屏副标题 */
  heroLede: string;

  avatar: string;
  authorName: string;
  /** 名片第二行：热爱代码与二次元 · 长期折腾中 */
  role: string;
  /** 名片第三行：用文字收藏思考… */
  motto: string;

  welcomeTitle: string;
  welcomeText: string;

  /** 旧的三个社交字段：只用于老数据回退，新数据走 socials */
  github: string;
  bilibili: string;
  email: string;

  /** 社交链接：可增删、可选图标 */
  socials: SocialLink[];

  /** 今日一句的句库：为空则用 src/lib/quotes.ts 的内置句子按日期轮换 */
  quotes: Quote[];
  /** 今日一签的签文：为空则用组件内置的六支签 */
  fortunes: Fortune[];

  /** 背景音乐：songs 为空则用 src/lib/playlist.ts 的内置歌单 */
  bgm: Bgm;

  /** 时间名片的插画池：为空则用 src/lib/dayart.ts 的内置图 */
  dayArt: string[];

  /** 旧的备案字段：只用于老数据回退，新数据走 filings */
  icp: string;
  policeIcp: string;
  moeIcpLabel: string;
  moeIcpHref: string;

  /** 页脚备案：可增删，每条自带链接 */
  filings: Filing[];
};

const designPath = path.join(process.cwd(), 'data', 'design.json');
const imagePattern = /^(?:\/(?:uploads|images)\/[^\s]*|https:\/\/[^\s]+)$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 各列表的上限，防止一次粘进几千条把页面拖垮 */
const LIMITS = { socials: 12, filings: 8, quotes: 40, fortunes: 20, songs: 30, dayArt: 12 };

/** 页面一次渲染会问到好几遍，给个 1 秒缓存，避免每个组件都读一次盘 */
let cache: { value: Design; expires: number } | null = null;
const CACHE_MS = 1000;
/** 写文件排队，避免两次保存同时 rename */
let writes: Promise<unknown> = Promise.resolve();

function line(value: unknown, max: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function block(value: unknown, max: number): string {
  return String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
}

function image(value: unknown, fallback: string): string {
  const url = String(value ?? '').trim();
  if (!url) return fallback;
  return imagePattern.test(url) ? url : fallback;
}

function url(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

/** 链接字段：允许 http(s) 与 mailto，其它一律当空 */
function href(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  if (/^mailto:/i.test(raw)) return raw.slice(0, 200);
  return url(raw);
}

function rows(raw: unknown): Record<string, unknown>[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => item && typeof item === 'object' && !Array.isArray(item)) as Record<string, unknown>[];
}

function socialsOf(raw: unknown, fallback: SocialLink[]): SocialLink[] {
  if (!Array.isArray(raw)) return fallback;
  const out: SocialLink[] = [];
  for (const item of rows(raw).slice(0, LIMITS.socials)) {
    const link = href(item.href);
    if (!link) continue;
    const label = line(item.label, 20);
    out.push({ icon: line(item.icon, 24) || 'link', label: label || '链接', href: link });
  }
  return out;
}

const FILING_ICON_KEYS = new Set(['icp', 'mps', 'moe', '']);

function filingsOf(raw: unknown, fallback: Filing[]): Filing[] {
  if (!Array.isArray(raw)) return fallback;
  const out: Filing[] = [];
  for (const item of rows(raw).slice(0, LIMITS.filings)) {
    const label = line(item.label, 60);
    if (!label) continue;
    const icon = line(item.icon, 8).toLowerCase();
    out.push({ label, href: href(item.href), icon: FILING_ICON_KEYS.has(icon) ? icon : '' });
  }
  return out;
}

function quotesOf(raw: unknown, fallback: Quote[]): Quote[] {
  if (!Array.isArray(raw)) return fallback;
  const out: Quote[] = [];
  for (const item of rows(raw).slice(0, LIMITS.quotes)) {
    const text = line(item.text, 120);
    if (!text) continue;
    out.push({ text, from: line(item.from, 40) });
  }
  return out;
}

function fortunesOf(raw: unknown, fallback: Fortune[]): Fortune[] {
  if (!Array.isArray(raw)) return fallback;
  const out: Fortune[] = [];
  for (const item of rows(raw).slice(0, LIMITS.fortunes)) {
    const rank = line(item.rank, 8);
    const text = line(item.line, 80);
    if (!rank || !text) continue;
    out.push({ rank, line: text });
  }
  return out;
}

function tracksOf(raw: unknown, fallback: Track[]): Track[] {
  if (!Array.isArray(raw)) return fallback;
  const out: Track[] = [];
  for (const item of rows(raw).slice(0, LIMITS.songs)) {
    const id = line(item.id, 32).replace(/[^\dA-Za-z]/g, '');
    if (!id) continue;
    out.push({
      id,
      title: line(item.title, 80) || '未命名',
      artist: line(item.artist, 60),
      pic: image(item.pic, ''),
    });
  }
  return out;
}

const servers = new Set(['netease', 'tencent', 'kugou', 'baidu', 'kuwo']);
const types = new Set(['url', 'name', 'id']);

/** Meting 地址：允许站内路径（/meting）或完整 http(s) 地址，末尾斜杠去掉 */
function metingBaseOf(raw: unknown, fallback: string): string {
  const value = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!value) return fallback;
  if (value.startsWith('/')) return value;
  try {
    new URL(value);
    return value;
  } catch {
    return fallback;
  }
}

function bgmOf(raw: unknown, fallback: Bgm): Bgm {
  if (!raw || typeof raw !== 'object') return fallback;
  const data = raw as Record<string, unknown>;
  const server = line(data.server, 12).toLowerCase();
  const type = line(data.type, 8).toLowerCase();
  return {
    base: metingBaseOf(data.base, fallback.base),
    server: servers.has(server) ? server : fallback.server,
    type: types.has(type) ? type : fallback.type,
    songs: tracksOf(data.songs, fallback.songs),
  };
}

function artOf(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback;
  const out: string[] = [];
  for (const item of raw.slice(0, LIMITS.dayArt)) {
    const value = image(item, '');
    if (value) out.push(value);
  }
  return out;
}

export function defaultDesign(): Design {
  return {
    updatedAt: '',
    logo: '/images/avatar-miku.png',
    siteName: config.site.name,
    tagline: config.site.tagline,
    description: config.site.description,
    amapKey: env.weather.amapKey,
    weatherCity: config.site.weather.city,
    weatherAdcode: config.site.weather.adcode,
    heroKicker: config.site.kicker,
    heroTitle: '在这里，',
    heroAccent: '记录热爱与思考。',
    heroLede: `欢迎来到${config.site.author.name}的Blog，一杯抹茶，一段青春。`,
    avatar: config.site.author.avatar,
    authorName: config.site.author.name,
    role: config.site.author.role,
    motto: config.site.author.motto,
    welcomeTitle: '欢迎来到我的小窝',
    welcomeText: `我是 ${config.site.author.name}，一个喜欢把东西真正做出来的人。这里堆着技术笔记、项目记录，和一点没什么用的碎碎念——写代码，也写喜欢的世界。随便翻翻，别客气～`,
    github: env.social.github ?? '',
    bilibili: env.social.bilibili ?? '',
    email: env.social.email ?? '',
    socials: [],
    quotes: [],
    fortunes: [],
    bgm: { base: env.media.metingBase || '/meting', server: 'netease', type: 'url', songs: [] },
    dayArt: [],
    icp: env.site.icp ?? '',
    policeIcp: env.site.moeIcp ?? '',
    moeIcpLabel: config.site.moeIcp.label,
    moeIcpHref: config.site.moeIcp.href,
    filings: [],
  };
}

/** 老数据没写过 socials 时，把旧的三个链接拼成列表，行为不变 */
export function resolvedSocials(design: Design): SocialLink[] {
  if (design.socials.length) return design.socials;
  const legacy: SocialLink[] = [];
  if (design.github) legacy.push({ icon: 'github', label: 'GitHub', href: design.github });
  if (design.bilibili) legacy.push({ icon: 'bilibili', label: 'Bilibili', href: design.bilibili });
  if (design.email) legacy.push({ icon: 'mail', label: '邮箱', href: `mailto:${design.email}` });
  return legacy;
}

/** 同理：老数据的三个备案号拼成列表 */
export function resolvedFilings(design: Design): Filing[] {
  if (design.filings.length) return design.filings;
  const legacy: Filing[] = [];
  if (design.icp) legacy.push({ label: design.icp, href: 'https://beian.miit.gov.cn', icon: 'icp' });
  if (design.policeIcp) legacy.push({ label: design.policeIcp, href: 'https://beian.mps.gov.cn', icon: 'mps' });
  if (design.moeIcpLabel) legacy.push({ label: design.moeIcpLabel, href: design.moeIcpHref || 'https://icp.gov.moe', icon: 'moe' });
  return legacy;
}

/** 有就用文件里的（哪怕是空字符串），没有就回落到默认值 */
function merge(parsed: Record<string, unknown>, fallback: Design): Design {
  const pick = (key: keyof Design) => (Object.prototype.hasOwnProperty.call(parsed, key) ? parsed[key] : undefined);
  const text = (key: keyof Design, max: number, fallbackValue: string) => {
    const raw = pick(key);
    if (raw === undefined) return fallbackValue;
    return line(raw, max);
  };
  const mail = pick('email');
  return {
    updatedAt: typeof pick('updatedAt') === 'string' ? String(pick('updatedAt')).slice(0, 40) : fallback.updatedAt,
    logo: image(pick('logo') ?? fallback.logo, fallback.logo),
    siteName: text('siteName', 40, fallback.siteName) || fallback.siteName,
    tagline: text('tagline', 60, fallback.tagline),
    description: text('description', 200, fallback.description),
    amapKey: text('amapKey', 64, fallback.amapKey),
    weatherCity: text('weatherCity', 20, fallback.weatherCity),
    weatherAdcode: text('weatherAdcode', 12, fallback.weatherAdcode).replace(/\D/g, '') || fallback.weatherAdcode,
    heroKicker: text('heroKicker', 40, fallback.heroKicker),
    heroTitle: text('heroTitle', 40, fallback.heroTitle) || fallback.heroTitle,
    heroAccent: text('heroAccent', 40, fallback.heroAccent),
    heroLede: text('heroLede', 120, fallback.heroLede),
    avatar: image(pick('avatar') ?? fallback.avatar, fallback.avatar),
    authorName: text('authorName', 40, fallback.authorName) || fallback.authorName,
    role: text('role', 60, fallback.role),
    motto: text('motto', 80, fallback.motto),
    welcomeTitle: text('welcomeTitle', 60, fallback.welcomeTitle),
    welcomeText: pick('welcomeText') === undefined ? fallback.welcomeText : block(pick('welcomeText'), 400),
    github: url(pick('github') === undefined ? fallback.github : pick('github')),
    bilibili: url(pick('bilibili') === undefined ? fallback.bilibili : pick('bilibili')),
    email: mail === undefined ? fallback.email : line(mail, 120),
    socials: socialsOf(pick('socials'), fallback.socials),
    quotes: quotesOf(pick('quotes'), fallback.quotes),
    fortunes: fortunesOf(pick('fortunes'), fallback.fortunes),
    bgm: bgmOf(pick('bgm'), fallback.bgm),
    dayArt: artOf(pick('dayArt'), fallback.dayArt),
    icp: text('icp', 60, fallback.icp),
    policeIcp: text('policeIcp', 60, fallback.policeIcp),
    moeIcpLabel: text('moeIcpLabel', 60, fallback.moeIcpLabel),
    moeIcpHref: url(pick('moeIcpHref') === undefined ? fallback.moeIcpHref : pick('moeIcpHref')),
    filings: filingsOf(pick('filings'), fallback.filings),
  };
}

/** data/design.json 是否存在：不存在说明前台全用内置默认值 */
export async function designFileExists(): Promise<boolean> {
  try {
    await fs.access(designPath);
    return true;
  } catch {
    return false;
  }
}

export async function getDesign(force = false): Promise<Design> {
  if (!force && cache && Date.now() < cache.expires) return cache.value;
  const fallback = defaultDesign();
  let source: string;
  try {
    source = await fs.readFile(designPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    cache = { value: fallback, expires: Date.now() + CACHE_MS };
    return fallback;
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(source) as Record<string, unknown>;
  } catch {
    cache = { value: fallback, expires: Date.now() + CACHE_MS };
    return fallback;
  }
  const value = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? merge(parsed, fallback) : fallback;
  cache = { value, expires: Date.now() + CACHE_MS };
  return value;
}

/** 另一个标签页已经保存过；带上服务端当前值，让后台决定要不要强制覆盖 */
export class DesignConflictError extends Error {
  current: Design;
  constructor(current: Design) {
    super('另一个页面已经保存过，内容已更新');
    this.name = 'DesignConflictError';
    this.current = current;
  }
}

/** 保存失败时抛中文错误，直接给后台当提示 */
export async function saveDesign(input: unknown, options: { baseUpdatedAt?: string; force?: boolean } = {}): Promise<Design> {
  if (!input || typeof input !== 'object') throw new Error('内容无效');
  const data = input as Record<string, unknown>;
  const fallback = defaultDesign();

  // 编辑器打开时拿到的是哪一版；不一致就说明别人（另一个标签页/手机）先存了
  const stored = await getDesign(true);
  if (!options.force && options.baseUpdatedAt !== undefined && (options.baseUpdatedAt || '') !== (stored.updatedAt || '')) {
    throw new DesignConflictError(stored);
  }

  const requireUrl = (label: string, raw: unknown): string => {
    const value = line(raw, 300);
    if (!value) return '';
    const normalized = url(value);
    if (!normalized) throw new Error(`${label}不是合法地址，要带 https:// 或 http://`);
    return normalized;
  };
  const requireImage = (label: string, raw: unknown, fallbackValue: string): string => {
    const value = line(raw, 300);
    if (!value) return fallbackValue;
    if (!imagePattern.test(value)) throw new Error(`${label}要填 /uploads/… 、/images/… 或 https:// 开头的图片地址`);
    return value;
  };
  /** 列表里的链接：允许空，非空就必须合法，报错带上序号方便定位 */
  const listHref = (label: string, raw: unknown, index: number): string => {
    const value = line(raw, 300);
    if (!value) return '';
    const normalized = href(value);
    if (!normalized) throw new Error(`${label}第 ${index + 1} 条的地址不合法，要带 https:// 或 mailto:`);
    return normalized;
  };
  const listImage = (label: string, raw: unknown, index: number): string => {
    const value = line(raw, 300);
    if (!value) return '';
    if (!imagePattern.test(value)) throw new Error(`${label}第 ${index + 1} 张要填 /uploads/… 或 https:// 开头的图片地址`);
    return value;
  };

  const siteName = line(data.siteName, 40) || fallback.siteName;
  const authorName = line(data.authorName, 40) || fallback.authorName;
  const email = line(data.email, 120);
  if (email && !emailPattern.test(email)) throw new Error('邮箱格式不对');

  const socials: SocialLink[] = rows(data.socials)
    .slice(0, LIMITS.socials)
    .map((item, index) => ({
      icon: line(item.icon, 24) || 'link',
      label: line(item.label, 20),
      href: listHref('社交链接', item.href, index),
    }))
    .filter(item => item.href)
    .map(item => ({ ...item, label: item.label || '链接' }));

  const filings: Filing[] = rows(data.filings)
    .slice(0, LIMITS.filings)
    .map((item, index) => {
      const icon = line(item.icon, 8).toLowerCase();
      return {
        label: line(item.label, 60),
        href: listHref('页脚备案', item.href, index),
        icon: FILING_ICON_KEYS.has(icon) ? icon : '',
      };
    })
    .filter(item => item.label);

  const quotes: Quote[] = rows(data.quotes)
    .slice(0, LIMITS.quotes)
    .map(item => ({ text: line(item.text, 120), from: line(item.from, 40) }))
    .filter(item => item.text);

  const fortunes: Fortune[] = rows(data.fortunes)
    .slice(0, LIMITS.fortunes)
    .map(item => ({ rank: line(item.rank, 8), line: line(item.line, 80) }))
    .filter(item => item.rank && item.line);

  const bgmRaw = (data.bgm && typeof data.bgm === 'object' ? data.bgm : {}) as Record<string, unknown>;

  const songs: Track[] = rows(bgmRaw.songs)
    .slice(0, LIMITS.songs)
    .map(item => ({
      id: line(item.id, 32).replace(/[^\dA-Za-z]/g, ''),
      title: line(item.title, 80),
      artist: line(item.artist, 60),
      pic: line(item.pic, 300),
    }))
    .filter(item => item.id)
    .map(item => ({
      ...item,
      title: item.title || '未命名',
      pic: imagePattern.test(item.pic) ? item.pic : '',
    }));

  const dayArt: string[] = (Array.isArray(data.dayArt) ? data.dayArt : [])
    .slice(0, LIMITS.dayArt)
    .map((item, index) => listImage('插画', item, index))
    .filter(Boolean);

  const server = line(bgmRaw.server, 12).toLowerCase();
  const type = line(bgmRaw.type, 8).toLowerCase();

  const next: Design = {
    updatedAt: new Date().toISOString(),
    logo: requireImage('站点标志', data.logo, fallback.logo),
    siteName,
    tagline: line(data.tagline, 60),
    description: line(data.description, 200),
    amapKey: line(data.amapKey, 64) || fallback.amapKey,
    weatherCity: line(data.weatherCity, 20) || fallback.weatherCity,
    weatherAdcode: line(data.weatherAdcode, 12).replace(/\D/g, '') || fallback.weatherAdcode,
    heroKicker: line(data.heroKicker, 40),
    heroTitle: line(data.heroTitle, 40) || fallback.heroTitle,
    heroAccent: line(data.heroAccent, 40),
    heroLede: line(data.heroLede, 120),
    avatar: requireImage('头像', data.avatar, fallback.avatar),
    authorName,
    role: line(data.role, 60),
    motto: line(data.motto, 80),
    welcomeTitle: line(data.welcomeTitle, 60),
    welcomeText: block(data.welcomeText, 400),
    github: requireUrl('GitHub 链接', data.github),
    bilibili: requireUrl('Bilibili 链接', data.bilibili),
    email,
    socials,
    quotes,
    fortunes,
    bgm: {
      base: metingBaseOf(bgmRaw.base, fallback.bgm.base),
      server: servers.has(server) ? server : 'netease',
      type: types.has(type) ? type : 'url',
      songs,
    },
    dayArt,
    icp: line(data.icp, 60),
    policeIcp: line(data.policeIcp, 60),
    moeIcpLabel: line(data.moeIcpLabel, 60),
    moeIcpHref: requireUrl('萌 ICP 链接', data.moeIcpHref),
    filings,
  };

  const operation = writes.then(async () => {
    await fs.mkdir(path.dirname(designPath), { recursive: true });
    const temporary = `${designPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      await fs.writeFile(temporary, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' });
      await fs.rename(temporary, designPath);
    } finally {
      await fs.rm(temporary, { force: true });
    }
    cache = { value: next, expires: Date.now() + CACHE_MS };
    return next;
  });
  writes = operation.catch(() => {});
  return operation;
}
