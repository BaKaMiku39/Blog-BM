import { promises as fs } from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';

/**
 * 备份：
 *   - 每天第一次有人打开后台/前台时，把内容（文章、修订、设计、友链、站点资料）复制到
 *     `data/backups/YYYY-MM-DD/`，保留最近 14 天；图片不复制（体积大且不会自己变），
 *     要连图片一起拿走就用「导出备份」。
 *   - 导出：把 data 目录（除备份和素材源文件）打成 zip，浏览器直接下载。
 */
const dataDir = path.join(process.cwd(), 'data');
const backupRoot = path.join(dataDir, 'backups');
const KEEP_DAYS = 14;

/** 备份里不带的东西：备份自己、访客计数、插画源文件 */
const SKIP = new Set(['backups', 'visits.json', 'stickers-src']);
/** 每日自动备份只带内容，不带图片 */
const CONTENT = ['posts', 'revisions', 'design.json', 'links.json', 'site-info.json', 'categories.json'];

let running = false;
let lastCheck = '';

/** 用上海时区算「今天」，服务器在 UTC 也不会把凌晨的备份记到前一天 */
function today(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

/** 每天一次：把内容复制到 data/backups/<日期>/；force 用于「立即备份」 */
export async function ensureDailyBackup(force = false): Promise<string | null> {
  const date = today();
  if (!force && (running || lastCheck === date)) return null;
  const target = path.join(backupRoot, date);
  if (!force && (await exists(target))) {
    lastCheck = date;
    return date;
  }
  if (running) return null;
  running = true;
  try {
    await fs.mkdir(target, { recursive: true });
    for (const name of CONTENT) {
      const source = path.join(dataDir, name);
      if (!(await exists(source))) continue;
      await fs.cp(source, path.join(target, name), { recursive: true, force: true });
    }
    lastCheck = date;
    await prune();
    return date;
  } catch {
    // 备份失败不能影响正常访问
    return null;
  } finally {
    running = false;
  }
}

async function prune(): Promise<void> {
  let names: string[];
  try {
    names = await fs.readdir(backupRoot);
  } catch {
    return;
  }
  const days = names.filter(name => /^\d{4}-\d{2}-\d{2}$/.test(name)).sort();
  for (const name of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) {
    await fs.rm(path.join(backupRoot, name), { recursive: true, force: true });
  }
}

export async function listBackups(): Promise<{ days: string[]; last: string }> {
  let names: string[] = [];
  try {
    names = await fs.readdir(backupRoot);
  } catch {
    /* 还没备份过 */
  }
  const days = names.filter(name => /^\d{4}-\d{2}-\d{2}$/.test(name)).sort().reverse();
  return { days, last: days[0] || '' };
}

/* ---------------- zip 导出 ---------------- */

/** CRC32 查表，ZIP 每个文件都要 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let value = i;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** DOS 时间/日期：ZIP 头里的老格式 */
function dosTime(ms: number): { time: number; date: number } {
  const date = new Date(ms);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** 图片本身已经压过，直接存；文本走 deflate */
const STORED = /\.(png|jpe?g|webp|gif|avif|ico|mp4|mp3|woff2?)$/i;

async function walk(dir: string, prefix: string): Promise<{ name: string; file: string; size: number; mtime: number }[]> {
  const out: { name: string; file: string; size: number; mtime: number }[] = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!prefix && SKIP.has(entry.name)) continue;
    const file = path.join(dir, entry.name);
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...await walk(file, name));
      continue;
    }
    if (!entry.isFile()) continue;
    try {
      const stat = await fs.stat(file);
      out.push({ name, file, size: stat.size, mtime: stat.mtimeMs });
    } catch {
      // 文件刚好被删就跳过
    }
  }
  return out;
}

/** data 目录打包成 zip，返回 Buffer 和文件数量 */
export async function exportArchive(): Promise<{ buffer: Buffer; files: number }> {
  const files = await walk(dataDir, '');
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const item of files) {
    const content = await fs.readFile(item.file);
    const name = Buffer.from(`data/${item.name}`, 'utf8');
    const method = STORED.test(item.name) ? 0 : 8;
    const body = method === 0 ? content : deflateRawSync(content, { level: 6 });
    const crc = crc32(content);
    const { time, date } = dosTime(item.mtime);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comment
    central.writeUInt16LE(0, 34); // disk
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + body.length;
  }

  const centralDir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return { buffer: Buffer.concat([...locals, centralDir, end]), files: files.length };
}
