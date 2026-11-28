import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * 文章修订历史：每次覆盖或删除前，把旧的 .md 原样留一份。
 *
 * 存在 `data/revisions/<slug>/<时间>.md`，每篇最多留 20 份，超出按时间删旧的。
 * 恢复同样先给当前版本留一份，所以「恢复错了」还能再恢复回来。
 */
const postsDir = path.join(process.cwd(), 'data', 'posts');
const revisionsDir = path.join(process.cwd(), 'data', 'revisions');
const MAX_PER_POST = 20;
const validSlug = /^[a-z0-9][a-z0-9-]{0,79}$/;
const validName = /^\d{4}-\d{2}-\d{2}T[\d-]+Z(?:-deleted)?\.md$/;

export type Revision = {
  name: string;
  at: string;
  size: number;
  /** 删除文章时留下的最后一份 */
  deleted: boolean;
};

function safeSlug(slug: string): string {
  if (!validSlug.test(slug)) throw new Error('文章 ID 无效');
  return slug;
}

function dirOf(slug: string): string {
  return path.join(revisionsDir, safeSlug(slug));
}

function stamp(): string {
  // 2026-11-28T13:20:00.000Z → 2026-11-28T13-20-00-000Z，文件名里不能有冒号
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/** 覆盖 / 删除前调用：把当前磁盘上的文章留一份；没有这个文件就什么也不做 */
export async function snapshotPost(slug: string, options: { deleted?: boolean } = {}): Promise<void> {
  const dir = dirOf(slug);
  let source: string;
  try {
    source = await fs.readFile(path.join(postsDir, `${slug}.md`), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  await fs.mkdir(dir, { recursive: true });
  const name = `${stamp()}${options.deleted ? '-deleted' : ''}.md`;
  await fs.writeFile(path.join(dir, name), source, { flag: 'wx' });
  await prune(slug);
}

async function prune(slug: string): Promise<void> {
  const dir = dirOf(slug);
  const names = (await fs.readdir(dir)).filter(name => validName.test(name)).sort();
  for (const name of names.slice(0, Math.max(0, names.length - MAX_PER_POST))) {
    await fs.rm(path.join(dir, name), { force: true });
  }
}

export async function listRevisions(slug: string): Promise<Revision[]> {
  const dir = dirOf(slug);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const items: Revision[] = [];
  for (const name of names) {
    if (!validName.test(name)) continue;
    try {
      const stat = await fs.stat(path.join(dir, name));
      items.push({
        name,
        at: stat.mtime.toISOString(),
        size: stat.size,
        deleted: name.includes('-deleted'),
      });
    } catch {
      // 正好被清理掉就跳过
    }
  }
  return items.sort((a, b) => b.at.localeCompare(a.at));
}

/** 读一份历史版本，给「预览」或恢复用 */
export async function readRevision(slug: string, name: string): Promise<string> {
  if (!validName.test(name)) throw new Error('版本号无效');
  return fs.readFile(path.join(dirOf(slug), name), 'utf8');
}

/** 恢复某个版本：先给当前文章留底，再把历史版本写回去 */
export async function restoreRevision(slug: string, name: string): Promise<void> {
  const content = await readRevision(slug, name);
  await snapshotPost(slug);
  await fs.mkdir(postsDir, { recursive: true });
  const target = path.join(postsDir, `${safeSlug(slug)}.md`);
  const temporary = `${target}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(temporary, content, { flag: 'wx' });
  await fs.rename(temporary, target);
}
