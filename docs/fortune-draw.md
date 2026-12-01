# 今日一签（抽签）功能说明

> 面向：想了解实现、接手修改或做代码评审的人。
> 代码位置：`src/components/FortuneDraw.astro`、`src/pages/api/random.ts`、`src/lib/design.ts`、`src/styles/global.css`、`public/admin-design.js`、`src/pages/admin.astro`。
> 最后更新：2026-12-01

---

## 1. 它是什么

站点顶栏右侧挂着一张竖排的小签条，写着「抽个签」。点开后会弹出一张米色签纸，从六支（或后台自定义的）签里随机抽一支，显示「签级 + 签文」，并附一个「去看《随机文章》」的链接。

- 每天第一次打开：自动抽一支，不消耗次数
- 之后每点一次「再抽一次」，消耗一次机会
- 每天最多重抽 3 次（合计最多 4 支）
- 结果存在浏览器 `localStorage`，刷新、关页面再回来，当天显示的还是同一支
- 到第二天（按 `Asia/Shanghai` 换日）自动重置

它不需要登录，不写数据库，也不做服务端记录。

---

## 2. 入口与显示规则

| 项目 | 规则 |
|---|---|
| 挂载位置 | `src/layouts/Base.astro` 的 `<header>` 末尾，所有带顶栏的页面都有 |
| 开关 | `FEATURE_FORTUNE`，默认 `true`；设为 `false` 整块不渲染 |
| 桌面端 | 挂在顶栏下沿，随顶栏吸顶；宽 56px、高 92px |
| 首页未滚动时 | 顶栏透明，签条收起（淡出 + 上移 10px + 不可点击） |
| 滚动时 | 签纸绕绳结轻摆一下，`animationend` 后复位，避免连续滚动抖成筛子 |
| ≤820px | 直接 `display: none`，手机端不显示入口 |
| 减少动效 | `prefers-reduced-motion: reduce` 时禁用摆动、抽出动画和过渡 |

签条本身是纯 CSS 画的：一根红绳、一个绳结、一张竖排「抽个签」的纸、一个朱红小印。弹窗里的签纸也是 CSS 画的，没有图片资源。

---

## 3. 一次抽签发生了什么

```mermaid
flowchart TD
  A[点击「抽个签」] --> B{localStorage 里有今天的签吗}
  B -- 有 --> C[直接显示上次的签级/签文/文章链接]
  B -- 没有 --> D[从签池随机抽一支]
  D --> E[先写入 localStorage: 日期/签级/签文]
  E --> F[请求 /api/random 拿一篇已发布文章]
  F -- 成功 --> G[补上文章链接并再次写入 localStorage]
  F -- 失败 --> H[只显示签文，提示网络异常]
  G --> I[显示结果]
  H --> I
  I --> J{点「再抽一次」?}
  J -- 是且还有次数 --> K[count+1，重新抽]
  J -- 次数用完 --> L[按钮变「明天再抽」并禁用]
```

### 规则细节

- **换日**：`new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })` 取 `YYYY-MM-DD`。用户电脑时区不是东八区，也按北京时间换日。
- **每日次数**：`LIMIT = 3`，只统计「再抽一次」。第一次自动抽不计数。所以正常一天最多看到 4 支不同的签。
- **计数时机**：点下重抽就先 `count + 1` 再抽。即使随后 `/api/random` 失败，这次机会也算用掉了。
- **重开弹窗**：只显示当天存下来的结果，不会自动再抽；想换必须手动点。
- **存储键**：`localStorage['fortune-draws']`，结构：

```json
{
  "date": "2026-12-01",
  "count": 1,
  "rank": "中吉",
  "line": "想做的事，先做五分钟就好。",
  "post": { "title": "某篇文章", "slug": "some-slug" }
}
```

- **换设备/清缓存**：次数和结果都会重置，因为全部存在本地。服务端不知道你抽过几次。

---

## 4. 签文从哪来

优先级只有两级：

1. **后台「本站设计 → 今日一签」里配置的签文**（`design.fortunes`）
2. 后台一条都没填时，用组件脚本里内置的六支签

内置六支（`FortuneDraw.astro` 顶部）：

| 签级 | 签文 |
|---|---|
| 大吉 | 今天适合把喜欢的歌单从头听一遍。 |
| 中吉 | 想做的事，先做五分钟就好。 |
| 小吉 | 抬头看一眼窗外，天色比想象的好。 |
| 吉 | 记得给自己留一段什么都不用做的时间。 |
| 末吉 | 慢一点也没关系，路还长。 |
| 平 | 今天适合早点睡。 |

服务端渲染时，会把当前签池 `JSON.stringify` 进 DOM：

```astro
<div class="fortune" data-fortune data-fortune-pool={JSON.stringify(fortunePool)}>
```

客户端读取：

```ts
let pool = fortunes;
try {
  const custom = JSON.parse(root.dataset.fortunePool || '[]');
  if (Array.isArray(custom) && custom.length) pool = custom;
} catch {
  // 数据坏了就用内置的，别因为这个白屏
}
```

这样签文是随 HTML 一起下发的，打开弹窗不需要再请求接口；即使 JS 里 `JSON.parse` 失败，也会退回内置六支，不会白屏。

---

## 5. 后台怎么编辑签文

路径：`/admin?m=design` → 左侧「内容」组 →「今日一签」。

只有一个多行文本框，**一行一签**：

```text
大吉 | 今天适合把喜欢的歌单从头听一遍。
中吉 | 想见的人会先来找你。
小吉 | 早点睡，明天再说。
```

解析规则（`public/admin-design.js`）：

- 分隔符支持半角 `|`、全角 `｜`、Tab
- 空行忽略
- 以 `#` 开头的行忽略（可以当注释）
- 没写分隔符，或第一段超过 8 个字：整行当签文，签级默认「小吉」
- 写了分隔符但签级为空：默认「小吉」
- 签文截到 80 字，签级截到 8 字
- 最多保存 20 条

保存走 `/api/design` 的 POST，落到 `data/design.json`。这个接口是公开可读的（签文本来就会出现在页面上），只有登录后才能改；保存时还有版本冲突检测（`baseUpdatedAt` 不一致返回 409）。

---

## 6. 随机文章是怎么来的

`GET /api/random`：

- `getPosts()` 取全部文章，过滤掉 `draft`
- 在已发布文章里等概率随机取一篇
- 只返回 `title`、`slug`、`category`、`date`，不返回正文
- 一篇文章都没有时返回 `{ "post": null }`

前端拿到后：

```ts
postEl.href = `/posts/${post.slug}`;
postEl.textContent = `去看《${post.title}》`;
```

如果接口失败或超时，签文照常显示，只是没有文章链接，提示「没抓到签，网络开小差了。再试一次？」。

> 注意：这里用的是 `Math.random()`，不是密码学随机。抽签场景不需要不可预测性，够用。

---

## 7. 文件与职责

| 文件 | 职责 |
|---|---|
| `src/components/FortuneDraw.astro` | 签条、弹窗、全部交互逻辑、内置六支签 |
| `src/layouts/Base.astro` | 在顶栏挂载组件；`FEATURE_FORTUNE` 开关 |
| `src/lib/design.ts` | `Fortune` 类型、`design.fortunes` 的读取/校验/截断 |
| `src/pages/admin.astro` | 后台「今日一签」文本框 |
| `public/admin-design.js` | 把文本框解析成 `{ rank, line }[]`，随设计一起保存 |
| `src/pages/api/design.ts` | 设计数据读写（公开 GET、登录后 POST） |
| `src/pages/api/random.ts` | 随机返回一篇已发布文章 |
| `src/styles/global.css` | 签条、弹窗、动画、暗色主题、移动端与减动效适配 |

---

## 8. 样式与可访问性

- **签条**：56×92，竖排文字用 `writing-mode: vertical-rl` + `text-orientation: upright`，字体优先宋体，颜色是米纸 + 墨色 + 朱红。
- **弹窗**：原生 `<dialog>` + `showModal()`，按 Esc 可关；点击遮罩（`event.target === dialog`）也能关。
- **挂载**：脚本把 `<dialog>` 移到 `document.body`，因为 `position: fixed` 的弹窗留在 `<header>` 里会被顶栏的层叠上下文限制。
- **键盘**：入口是 `<button>`，有 `aria-label`；`focus-visible` 有 2px 朱红描边。
- **读屏**：装饰性的绳、结、印都是 `aria-hidden="true"`；签级、签文是纯文本。
- **XSS**：签文和文章标题都用 `textContent` 写入，不走 `innerHTML`，后台填 HTML 也只会当文字显示。
- **暗色主题**：签纸保持米色（当作实物道具），只加深投影，不改纸面颜色。

---

## 9. 边界情况

| 情况 | 表现 |
|---|---|
| 后台签文为空 | 用内置六支 |
| 后台签文 JSON 损坏 | 退回内置六支 |
| `localStorage` 不可用（隐私模式） | 当次能抽，跨刷新不记得；不报错 |
| 当天已抽过 | 打开直接显示上次结果，不自动重抽 |
| 重抽次数用完 | 按钮变「明天再抽」并禁用，提示「今天的重抽次数用完啦」 |
| `/api/random` 失败 | 签文正常，无文章链接，提示网络异常 |
| 站点没有已发布文章 | 接口返回 `null`，只显示签文 |
| 用户开了减少动效 | 跳过抽出动画和滚动摆动 |
| 屏幕 ≤820px | 入口隐藏，功能仍可通过其它方式触发吗？当前不能，手机端没有入口 |

---

## 10. 如果要做二次开发

常见改动点：

- **加签级颜色**：现在签级统一墨色。可以按 `rank` 给 `.fortune__rank` 加 `data-rank`，再写颜色规则。
- **加权概率**：现在是 `pool[Math.floor(Math.random() * pool.length)]` 等概率。要「大吉稀有」可以在数据里加 `weight`，抽的时候做前缀和。
- **跨设备同步**：把 `count/rank/post` 存到服务端（需要用户标识），或者接受现状（纯本地）。
- **分享结果**：可以把 `rank + line` 拼成一张 canvas 图，或生成带 query 的分享链接。
- **手机端入口**：现在 ≤820px 隐藏；如果要在手机显示，需要重新安排顶栏空间，或把入口放进页脚/侧栏。
- **多语言**：签级和提示文案目前写死中文，要做 i18n 得把组件里的字符串抽出来。

---

## 11. 代码附录

### 11.1 `src/components/FortuneDraw.astro`（完整）

```astro
---
import { getDesign } from '../lib/design';

// 签文以后台「本站设计 → 今日一签」为准；后台留空就用脚本里的内置六支签
const design = await getDesign();
const fortunePool = design.fortunes;
---
<div class="fortune" data-fortune data-fortune-pool={JSON.stringify(fortunePool)}>
  <button class="fortune__trigger" type="button" data-fortune-open aria-label="打开抽签，抽一支今日签">
    <span class="fortune__cord" aria-hidden="true"></span>
    <span class="fortune__knot" aria-hidden="true"></span>
    <span class="fortune__paper">
      <span class="fortune__txt">抽个签</span>
      <span class="fortune__seal" aria-hidden="true"></span>
    </span>
  </button>

  <dialog class="fortune__dialog" data-fortune-dialog aria-label="今日一签">
    <div class="fortune__card" data-fortune-card>
      <svg class="fortune__cord" viewBox="0 0 56 44" fill="none" aria-hidden="true">
        <path d="M20 42c-4-10-6-18 0-24M36 42c4-10 6-18 0-24M20 18c3-7 13-7 16 0" stroke="#c0513f" stroke-width="3" stroke-linecap="round" />
        <ellipse cx="28" cy="41" rx="4.2" ry="3.2" fill="#a83a31" />
      </svg>

      <div class="fortune__body" data-fortune-body>
        <p class="fortune__eyebrow">今日一签</p>
        <p class="fortune__rank" data-fortune-rank>……</p>
        <p class="fortune__line" data-fortune-line>正在抽……</p>
        <a class="fortune__post" data-fortune-post hidden></a>
      </div>

      <div class="fortune__actions">
        <button class="fortune__again" type="button" data-fortune-again>再抽一次</button>
        <button class="fortune__close" type="button" data-fortune-close>收起</button>
      </div>
      <p class="fortune__hint" data-fortune-hint></p>

      <svg class="fortune__seal" viewBox="0 0 34 34" aria-hidden="true">
        <circle cx="17" cy="17" r="16" fill="#c0513f" />
        <g transform="translate(17 17)" fill="#fff6f0">
          <ellipse rx="3.3" ry="4.3" cy="-4.4" />
          <ellipse rx="3.3" ry="4.3" cy="-4.4" transform="rotate(72)" />
          <ellipse rx="3.3" ry="4.3" cy="-4.4" transform="rotate(144)" />
          <ellipse rx="3.3" ry="4.3" cy="-4.4" transform="rotate(216)" />
          <ellipse rx="3.3" ry="4.3" cy="-4.4" transform="rotate(288)" />
        </g>
      </svg>
    </div>
  </dialog>
</div>

<script>
  // 六支签加一句人话，别写太满
  const fortunes = [
    { rank: '大吉', line: '今天适合把喜欢的歌单从头听一遍。' },
    { rank: '中吉', line: '想做的事，先做五分钟就好。' },
    { rank: '小吉', line: '抬头看一眼窗外，天色比想象的好。' },
    { rank: '吉', line: '记得给自己留一段什么都不用做的时间。' },
    { rank: '末吉', line: '慢一点也没关系，路还长。' },
    { rank: '平', line: '今天适合早点睡。' },
  ];

  const LIMIT = 3;
  const STORE = 'fortune-draws';
  const zone = 'Asia/Shanghai';

  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());

  type FortunePost = { title: string; slug: string };
  type FortuneState = { date: string; count: number; rank?: string; line?: string; post?: FortunePost | null };

  function readState(): FortuneState {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE) || 'null') as FortuneState | null;
      if (raw && raw.date === today()) {
        return { date: raw.date, count: Number(raw.count) || 0, rank: raw.rank, line: raw.line, post: raw.post ?? null };
      }
    } catch {
      // 读不到就当作今天还没抽过
    }
    return { date: today(), count: 0, rank: undefined, line: undefined, post: null };
  }

  function writeState(state: FortuneState) {
    try {
      localStorage.setItem(STORE, JSON.stringify(state));
    } catch {
      // 隐私模式写不进去只会丢掉跨刷新的记忆，不影响本次使用
    }
  }

  const root = document.querySelector<HTMLElement>('[data-fortune]');
  if (root) {
    // 后台配了签文就用后台的；没配继续用上面那六支
    let pool = fortunes;
    try {
      const custom = JSON.parse(root.dataset.fortunePool || '[]');
      if (Array.isArray(custom) && custom.length) pool = custom;
    } catch {
      // 数据坏了就用内置的，别因为这个白屏
    }
    const dialog = root.querySelector<HTMLDialogElement>('[data-fortune-dialog]')!;
    const card = root.querySelector<HTMLElement>('[data-fortune-card]')!;
    const trigger = root.querySelector<HTMLButtonElement>('[data-fortune-open]')!;
    const again = root.querySelector<HTMLButtonElement>('[data-fortune-again]')!;
    const close = root.querySelector<HTMLButtonElement>('[data-fortune-close]')!;
    const rankEl = root.querySelector<HTMLElement>('[data-fortune-rank]')!;
    const lineEl = root.querySelector<HTMLElement>('[data-fortune-line]')!;
    const postEl = root.querySelector<HTMLAnchorElement>('[data-fortune-post]')!;
    const body = root.querySelector<HTMLElement>('[data-fortune-body]')!;
    const hint = root.querySelector<HTMLElement>('[data-fortune-hint]')!;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    // 弹窗是 position:fixed，挂到 body 上，样式只受自己的类控制
    document.body.append(dialog);
    let busy = false;
    let failed = false;

    // 滚动时签条绕绳结摆一下：动画进行中不重置，避免连续滚动事件把关键帧打断成抖动
    const paper = root.querySelector<HTMLElement>('.fortune__paper')!;
    let swaying = false;
    paper.addEventListener('animationend', event => {
      if (event.animationName === 'fortune-sway') {
        paper.classList.remove('is-sway');
        swaying = false;
      }
    });
    addEventListener('scroll', () => {
      if (swaying || reduce.matches) return;
      // 挂件收起时（首页顶栏透明态）不空转
      if (getComputedStyle(root).visibility === 'hidden') return;
      swaying = true;
      paper.classList.add('is-sway');
    }, { passive: true });

    const syncChrome = () => {
      const left = Math.max(LIMIT - readState().count, 0);
      again.disabled = left === 0 || busy;
      again.textContent = left === 0 ? '明天再抽' : '再抽一次';
      hint.textContent =
        failed ? '没抓到签，网络开小差了。再试一次？' :
        left === 0 ? '今天的重抽次数用完啦，明天再来。' :
        left === 1 ? '还能再抽 1 次，且抽且珍惜～' :
        `今天还能再抽 ${left} 次，想换就再抽一次～`;
    };

    // 把一支签画到卡片上（post 可空：还没拿到文章链接时先只出签文）
    const showResult = (rank: string, line: string, post: FortunePost | null) => {
      rankEl.textContent = rank;
      lineEl.textContent = line;
      if (post) {
        postEl.href = `/posts/${post.slug}`;
        postEl.textContent = `去看《${post.title}》`;
        postEl.hidden = false;
      } else {
        postEl.hidden = true;
        postEl.removeAttribute('href');
      }
    };

    // counts：true 时计入每日重抽限额；只有当天第一次打开的自动抽不计数
    const draw = async (counts: boolean) => {
      if (busy) return;
      const state = readState();
      if (counts && state.count >= LIMIT) {
        syncChrome();
        return;
      }
      busy = true;
      again.disabled = true;
      hint.textContent = '正在为你抽签…';
      if (counts) writeState({ ...state, count: state.count + 1 });

      const pick = pool[Math.floor(Math.random() * pool.length)];
      const still = reduce.matches;

      if (!still) {
        body.classList.remove('is-in');
        // 重复点击时要重启动画，先摘类再强制回流
        card.classList.remove('is-drawing');
        void card.offsetWidth;
        card.classList.add('is-drawing');
        window.setTimeout(() => card.classList.remove('is-drawing'), 780);
        await new Promise(resolve => window.setTimeout(resolve, 300));
      }

      showResult(pick.rank, pick.line, null);
      // 签文先落库（文章链接拿到后补写），刷新/重开显示的就是这支
      writeState({ ...readState(), rank: pick.rank, line: pick.line, post: null });

      if (!still) body.classList.add('is-in');

      try {
        const response = await fetch('/api/random', { headers: { accept: 'application/json' } });
        const data = await response.json() as { post?: FortunePost | null };
        failed = false;
        if (data?.post) {
          showResult(pick.rank, pick.line, data.post);
          writeState({ ...readState(), post: data.post });
        }
      } catch {
        // 拿不到文章就只留签文，不闪空，提示用户网络异常
        failed = true;
        syncChrome();
      }

      if (!still) await new Promise(resolve => window.setTimeout(resolve, 40));
      busy = false;
      syncChrome();
    };

    syncChrome();

    trigger.addEventListener('click', () => {
      dialog.showModal();
      const stored = readState();
      // 只有当天第一次打开自动抽；之后重开都显示上一支，想换自己点重抽
      if (stored.rank && stored.line) {
        showResult(stored.rank, stored.line, stored.post ?? null);
        syncChrome();
      } else {
        void draw(false);
      }
    });
    again.addEventListener('click', () => { void draw(true); });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close();
    });
  }
</script>
```

### 11.2 `src/pages/api/random.ts`（完整）

```ts
import { json } from '../../lib/auth';
import { getPosts } from '../../lib/posts';
import type { APIRoute } from 'astro';

// 抽签时用：随机给出一篇已发布文章，不返回正文
export const GET: APIRoute = async () => {
  const posts = (await getPosts()).filter(post => !post.draft);
  if (!posts.length) return json({ post: null });
  const post = posts[Math.floor(Math.random() * posts.length)];
  return json({
    post: {
      title: post.title,
      slug: post.slug,
      category: post.category,
      date: post.date,
    },
  });
};
```

### 11.3 `src/lib/design.ts`（相关片段）

类型：

```ts
export type Fortune = {
  rank: string;
  line: string;
};
```

保存时的校验与截断：

```ts
const LIMITS = { socials: 12, filings: 8, quotes: 40, fortunes: 20, songs: 30, dayArt: 12 };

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
```

默认值里 `fortunes: []`，表示「没配过」，前端会退回内置六支。

### 11.4 `public/admin-design.js`（文本框解析）

```js
const splitEntries = text => String(text || '')
  .split(/\r?\n/)
  .map(line => line.trim())
  .filter(line => line && !line.startsWith('#'));

// 半角竖线、全角竖线、Tab 都当分隔符
const CUT = /\s*[|｜\t]\s*/;

function readFortunesText() {
  return splitEntries(el.fortunesText?.value).map(line => {
    const parts = line.split(CUT);
    // 没写分隔符，或者第一段长得不像签级（超过 8 个字），整行都算签文
    if (parts.length === 1 || parts[0].length > 8) return { rank: '小吉', line: line.slice(0, 80) };
    return { rank: parts[0] || '小吉', line: parts.slice(1).join(' | ').slice(0, 80) };
  }).filter(item => item.line);
}
```

### 11.5 `src/styles/global.css`（关键片段）

签条：

```css
.site-header .fortune {
  position: absolute;
  top: 100%;
  right: calc((100% - min(1760px, 100% - 32px)) / 2 + 6px);
  z-index: 21;
  transition: opacity .28s ease, transform .28s ease, visibility .28s;
}
.home-page .site-header:not(.is-scrolled):not(.is-articles) .fortune {
  opacity: 0;
  visibility: hidden;
  transform: translateY(-10px);
  pointer-events: none;
}
@media (max-width: 820px) {
  .site-header .fortune { display: none; }
}
```

抽出动画：

```css
.fortune__card.is-drawing { animation: fortune-draw .72s cubic-bezier(.2, .9, .25, 1); }
@keyframes fortune-draw {
  0% { transform: translateY(-30px) rotate(-2.8deg); opacity: .5; }
  34% { transform: translateY(0) rotate(1.9deg); opacity: 1; }
  58% { transform: translateY(-2px) rotate(-1.1deg); }
  78% { transform: rotate(.5deg); }
  100% { transform: none; }
}
.fortune__body.is-in { animation: fortune-in .34s cubic-bezier(.22, .9, .3, 1) both; }
@keyframes fortune-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
}
```

---

## 12. 一句话总结

一个纯前端、零数据库的每日抽签小挂件：签文可由后台配置，每天自动抽一次、允许重抽三次，结果和次数都存浏览器本地，顺手还能随机推一篇已发布文章。
