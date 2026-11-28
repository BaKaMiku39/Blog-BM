/* 三栏骨架验收：量各栏宽高 + 截图。
 *
 * 用法：node scripts/_layout.mjs <tag> [widths] [pages]
 *   tag     截图文件名前缀，如 before / after
 *   widths  逗号分隔，默认 1440
 *   pages   逗号分隔的页名，默认全部（home,articles,post,about,links）
 *
 * 需要先起服务（默认 http://localhost:4321）：
 *   npm run dev            # 或 node dist/server/entry.mjs
 *   SHOT_BASE=http://127.0.0.1:4399 node scripts/_layout.mjs after 1440 about
 * 截图落在 review-shots/layout/<tag>-<page>-<width>.png（已 gitignore）。
 * Chrome 路径可用 CHROME 覆盖，调试端口可用 CDP_PORT 覆盖。
 */
import { spawn } from 'node:child_process';
import { promises as fs, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = process.cwd();
const BASE = process.env.SHOT_BASE || 'http://localhost:4321';
const TAG = process.argv[2] || 'before';
const WIDTHS = (process.argv[3] || '1440').split(',').map(Number);
const PAGE_FILTER = (process.argv[4] || '').split(',').map(s => s.trim()).filter(Boolean);
const OUT = path.join(ROOT, 'review-shots', 'layout');
const PORT = Number(process.env.CDP_PORT) || 9350;

const CHROME_CANDIDATES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find(candidate => existsSync(candidate));

const PAGES = [
  { name: 'home', url: '/' },
  { name: 'articles', url: '/articles/' },
  { name: 'post', url: '/posts/v1-0-0-open-source/' },
  { name: 'about', url: '/about/' },
  { name: 'links', url: '/links/' },
];

if (!CHROME) {
  console.error('找不到 Chrome，请用 CHROME=/path/to/chrome 指定。');
  process.exit(1);
}
const pages = PAGE_FILTER.length ? PAGES.filter(page => PAGE_FILTER.includes(page.name)) : PAGES;
if (!pages.length) {
  console.error(`没有匹配的页面：${PAGE_FILTER.join(',')}；可选 ${PAGES.map(p => p.name).join(',')}`);
  process.exit(1);
}

const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'layout-shot-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let ready = false;
for (let i = 0; i < 60; i += 1) {
  try {
    if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) { ready = true; break; }
  } catch { /* 还没起来 */ }
  await sleep(250);
}
if (!ready) {
  console.error(`Chrome 调试端口 ${PORT} 在 15s 内没有就绪（可能被占用，试试 CDP_PORT=9351）。`);
  chrome.kill();
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  process.exit(1);
}

class Session {
  constructor(url) {
    this.ws = new WebSocket(url); this.id = 0; this.pending = new Map();
    this.ready = new Promise(resolve => this.ws.addEventListener('open', resolve));
    this.ws.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (!message.id || !this.pending.has(message.id)) return;
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      message.error ? pending.reject(new Error(message.error.message)) : pending.resolve(message.result);
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
}

await fs.mkdir(OUT, { recursive: true });
const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' })).json();
const page = new Session(target.webSocketDebuggerUrl);
await page.ready;
await page.send('Page.enable');
await page.send('Runtime.enable');

for (const width of WIDTHS) {
  const height = width < 768 ? 844 : 900;
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 });
  for (const entry of pages) {
    await page.send('Page.navigate', { url: BASE + entry.url });
    await sleep(1200);
    const result = await page.send('Runtime.evaluate', {
      expression: `(() => {
        const pick = (selector) => [...document.querySelectorAll(selector)].map(el => {
          const rect = el.getBoundingClientRect();
          return { sel: selector, cls: el.className, h: Math.round(rect.height), w: Math.round(rect.width), top: Math.round(rect.top + scrollY) };
        });
        return JSON.stringify({ scrollW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight, boxes: [...pick('.home-grid > *'), ...pick('.article-layout > *'), ...pick('.reader-aside > *'), ...pick('.reader-author > *'), ...pick('.home-grid > .sidebar > *'), ...pick('.home-grid > .profile-column > *')] }, null, 0);
      })()`,
    });
    console.log(`--- ${entry.name} @${width} ---\n${result.result.value}`);
    const { data } = await page.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await fs.writeFile(path.join(OUT, `${TAG}-${entry.name}-${width}.png`), Buffer.from(data, 'base64'));
  }
}

page.ws.close();
chrome.kill();
await sleep(300);
await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
