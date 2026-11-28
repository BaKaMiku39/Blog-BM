# 侧栏骨架 · 交接（三栏页面）

> 时间：2026-11-21 21:36（GMT+8）
> 状态：骨架已组件化（`SidebarShell`），`astro check` 0 error / 0 warning、构建通过；390 / 768 / 900 / 1024 / 1100 / 1440 / 1920 七档实测无横向溢出；**已发版**（归档 / 分类 / 标签三页与导航下拉于 2026-11-21 21:34 上线），线上 `/`、`/articles/`、`/archive/`、`/categories/`、`/tags/`、`/about/`、`/links/`、`/healthz` 均 200。
> 相关提交：`ee2904b`（文章列表页与关于页接入侧栏）、`2e72b26`（本文档 v1）。

---

## 1. 结论先行

首页、友链、文章列表（/articles）、关于（/about）、归档（/archive）、分类（/categories）、标签（/tags）共用同一套三栏骨架。结构由 `src/layouts/SidebarShell.astro` 统一渲染，页面不再手写左栏 / 中栏 / 右栏，也不直接引用 `ProfileColumn` / `SiteSidebar`。

- 骨架：`src/layouts/SidebarShell.astro`（左名片 / `<slot>` / 右栏）
- 左栏：`src/components/ProfileColumn.astro`（博主名片 + 欢迎卡 + 每日一句）
- 右栏：`src/components/SiteSidebar.astro`（时间名片 + 播放器位 + 站点统计 + 站点信息）
- 布局：`.shell.home-grid`，栏宽与断点全部在 `src/styles/global.css` 的 `.home-grid` 段（约 86–140 行）

**单篇文章详情页（`/posts/[slug]`）刻意不接入**：它需要「目录吸顶 + 作者卡」的阅读布局，塞进主页侧栏会把目录挤掉，右栏内容也会超出一屏导致吸顶失效。如果将来要改，先解决目录放哪再动。

---

## 2. 页面清单

| 页面 | 文件 | gridClass | pageClass | 备注 |
| --- | --- | --- | --- | --- |
| 首页 | `src/pages/index.astro` | —（`id="articles"`） | — | hero 之后才是骨架 |
| 友链 | `src/pages/links.astro` | `links-grid` | `links-page` | 传 `statsTitleId="links-site-stats-title"` |
| 文章列表 | `src/pages/articles.astro` | `articles-grid` | `articles-page` | 卡片网格自动两列 |
| 关于 | `src/pages/about.astro` | `about-grid` | `about-page` | 1024–1279 单独走平板布局，见 §4 |
| 归档 | `src/pages/archive.astro` | `archive-grid` | `archive-page` | 按年分组，行内日期 / 标题 / 分类 |
| 分类 | `src/pages/categories.astro` | `categories-grid` | `categories-page` | 两列卡片，带最新一篇 |
| 标签 | `src/pages/tags.astro` | `tags-grid` | `tags-page` | 标签云，链接到 `/articles?tag=` |

---

## 3. 结构契约

### 3.1 页面里只写这一层

```astro
---
import SidebarShell from '../layouts/SidebarShell.astro';
---
<SidebarShell gridClass="xxx-grid" pageClass="xxx-page">
  <!-- 页面自己的内容，直接放进来 -->
</SidebarShell>
```

组件内部固定渲染：

```html
<div class="shell home-grid xxx-grid">
  <aside class="profile-column">…</aside>
  <div class="main-column xxx-page"><slot /></div>
  <aside class="sidebar">…</aside>
</div>
```

`.home-grid` 靠 `> .profile-column` / `> .main-column` / `> .sidebar` 三个**直接子选择器**定位，所以标签名和顺序由组件保证，页面侧不需要、也不应该再包一层。

### 3.2 四条硬性要求

1. **不要再套 `.main-column` 或 `.sidebar`**：`SidebarShell` 已经渲染，重复会多出网格项，把布局顶散。
2. **中栏 `min-width: 0` 已由骨架兜底**（`.home-grid > *`，`global.css:96`）。页面样式里不需要重复声明；只有在脱离 `.home-grid` 单独用时才要自己加。
3. **不要再套 `.page-content`**。它现在是 `padding: 64px 0 96px`（`global.css:837`），和骨架的 `margin: 22px auto 70px` 叠加会多出一截空白；节奏交给 `xxx-grid` 的 `padding-bottom`。
4. **一个 `.home-grid` 页面只能有一个普通 `[data-bgm-slot]`**。播放器用 `document.querySelector('[data-bgm-slot]')` 取第一个匹配项；文章页的槽位由 `ArticleReader` 自带，并且带 `data-bgm-pin="true"`（直接钉住、不跟随滚动），那是另一套语义，不要往 `.home-grid` 页面里复制。

### 3.3 类名依赖面

`main-column` / `profile-column` / `sidebar` 是全局类名，目前只有 `SidebarShell` 和上述四个页面在用。改名或调整前先 `grep -rn "main-column" src/`，范围就是组件 + 四个页面，不会牵连后台。

---

## 4. 断点行为（2026-11-21 实测）

| 视口宽度 | 布局 |
| --- | --- |
| ≥ 1280 | 三栏 `280 / 1fr / 280`；左右栏 `display: flex` 竖排、间距 18px |
| 1024 – 1279 | 两栏 `1fr / 280`；右栏在右，左栏整体落到右栏下方（`grid-row: 2`）；顶部「抽个签」挂件隐藏以免压住时间名片 |
| 1024 – 1279（仅关于页） | 两栏 `280 / 1fr`；名片在左、正文在右，右栏 420px 居中落到下方 |
| 768 – 1023 | 两栏 `280 / 1fr`；右栏**不参与分栏**，420px 居中落到正文之后（不是隐藏） |
| < 768 | 单列；左栏隐藏，右栏铺满跟到正文下方（站点信息与播放器位此时都不渲染） |

实测栏宽：

- 1440：280 / 816 / 280（文章页）；右栏高 1071（文章 / 友链 / 关于）、1103（首页）
- 1100：772 + 280，右栏高 843–856（首页 / 文章 / 友链）；关于页为 280 / 772，右栏 420 居中在下方
- 1024：696 + 280（同上，关于页例外）
- 900：280 / 568；右栏 420 宽、高 751–764，位于正文之后
- 390：正文 358，右栏铺满 358
- 1920：中栏 1168（关于页正文单独收窄到 760，见 §6）

七档 `scrollWidth` 均等于视口宽度，无横向滚动。

> 注意 768–1023：右栏虽然不在分栏里，但仍然会渲染在正文之后。首页这类长列表页，时间名片和统计会被推到 4000px 以下——这是当前取舍，不是 bug；要改就显式隐藏，别让它半可见。

---

## 5. 两个侧栏组件里有什么

### ProfileColumn（左）

- `.profile-panel`：天气横幅（`banner-{weather}-day/night.webp`）+ 天气徽标 + 头像 + 名字 + 身份 + 签名 + 社交按钮
- `WelcomeCard`：欢迎卡，带「关于我 / GitHub 仓库」两个入口
- `QuoteCard`：每日一句
- 昼夜切换是 **CSS** 做的（`global.css:2088-2090` 按 `:root[data-theme='dark']` 切 `opacity`），组件脚本不读 `data-theme`；脚本只负责按常量换图：

```js
const BANNER_WEATHER = 'clear'; // clear / cloud / rain / snow
```

### SiteSidebar（右）

| 卡片 | 高度（1440） | 说明 |
| --- | --- | --- |
| `DayCard` | 331px | 问候语 + 大时间 + 日期 + 节气/农历 |
| `bgm-slot` | 130px | 播放器吸附位，`features.bgm` 关闭时不渲染；<1024 为 `display:none` |
| `SiteStatsCard` | 373–386px | 分类/标签统计条 |
| `SiteInfo` | 183–196px | 「交换信息」用的站点资料，≤1279 隐藏 |

整栏合计 1071–1103px，比一屏高，所以**在 ≥1280 时右栏不做吸顶**，跟着页面滚动——这是 2026-11-03 的既定决策（当时吸顶 + 内部滚动条观感更差）。新页面不要给它加 `position: sticky`。

`SiteSidebar` 支持 `statsTitleId` 属性，经 `SidebarShell` 透传；同页出现多份统计卡时用来区分 `aria-labelledby`，目前只有友链页传。

---

## 6. 本次改动清单（2026-11-21，已发版）

- 新增 `src/layouts/SidebarShell.astro`：三栏骨架组件，接收 `id` / `gridClass` / `pageClass` / `statsTitleId`
- 四个页面改为 `<SidebarShell>`，删除各自的 `ProfileColumn` / `SiteSidebar` 引用与包裹层
- `src/styles/global.css`
  - 修正 ≥1280 右栏不吸顶的注释（原文写「右栏只剩时间名片 + 播放器 + 站点信息，1440 高 679px」，与现状不符）
  - 新增关于页 1024–1279 的平板布局（`grid-column` 覆盖）
  - 关于页正文 `max-width: 760px`，解决 1920 下 1168px 行宽
  - 删除页面级重复的 `min-width: 0`（骨架已兜底）

```css
@media (min-width: 1024px) and (max-width: 1279px) {
  .about-grid.shell { grid-template-columns: 280px minmax(0, 1fr); }
  .about-grid > .main-column { grid-column: 2; grid-row: 1; }
  .about-grid > .profile-column { grid-column: 1; grid-row: 1; }
  .about-grid > .sidebar {
    grid-column: 1 / -1; grid-row: 2;
    width: 100%; max-width: 420px; margin-inline: auto;
  }
}

.about-grid .about-body { max-width: 760px; }
```

- `scripts/_layout.mjs`
  - 支持第 4 个参数按页过滤：`node scripts/_layout.mjs after 1440 about,home`
  - Chrome 路径可 `CHROME=` 覆盖，调试端口可 `CDP_PORT=` 覆盖
  - 起不来时直接报错退出（原来会静默截出 `ERR_CONNECTION_REFUSED` 白图）
  - 结束清理临时 profile 目录
- 发版：`dist` 全量替换，原产物备份在 `/opt/bakamiku/dist.bak-20261121-sidebar`，`systemctl restart bakamiku` 后 active

### 21:34 补充：归档 / 分类 / 标签

- 新增 `src/pages/archive.astro`、`categories.astro`、`tags.astro`，全部复用 `SidebarShell`，`gridClass` 分别为 `archive-grid` / `categories-grid` / `tags-grid`
- 新增 `src/components/ArticleTabs.astro`：`全部 / 归档 / 分类 / 标签` 切换条，≤900px 时承接导航下拉的功能
- 顶栏「文章」加二级菜单（`data-nav-dropdown`），桌面 hover / 点击展开，140ms 延迟关闭避免穿过 18px 间隙时误关
- 标签筛选改为 `?tag=`（原为 `?q=` 全文搜索），文章页文末标签与侧栏标签云同步修改
- sitemap 补 `/archive`、`/categories`、`/tags`
- 发版：2026-11-21 21:34，原产物备份 `/opt/bakamiku/dist.bak-20261121-archive`（17M）；线上 12 个地址均 200，`Base.BlcoFxRE.css` 含 `.nav-dropdown__panel` / `.tag-chip` / `.archive-list`

---

## 7. 给新页面加侧栏的步骤

1. `import SidebarShell from '../layouts/SidebarShell.astro';`
2. 用 `<SidebarShell gridClass="xxx-grid" pageClass="xxx-page">` 包住页面内容
3. `.xxx-grid { padding-bottom: 34px; }`（与友链 / 文章 / 关于对齐）
4. 需要改宽度时只改中栏的 `max-width`，不要动 `min-width`
5. `npm run check` → `npm run build`，然后量一遍：

```bash
# 需要系统 Node 24（WorkBuddy 内置的 22 会被 Astro 拒绝）
export PATH="/c/Program Files/nodejs:$PATH"

# 1) 另开一个终端起服务（dist 构建产物或 dev server 都行）
PORT=4399 node dist/server/entry.mjs

# 2) 回到项目目录跑脚本，SHOT_BASE 指向刚起的服务
SHOT_BASE=http://127.0.0.1:4399 node scripts/_layout.mjs after 1440,1024,390 home,about
```

第 4 个参数是**页名**（不是目录名），新页面要先在脚本的 `PAGES` 里登记 `name` / `url` 才能按名过滤；不传则跑全部五页。截图落在 `review-shots/layout/<tag>-<page>-<width>.png`（已 gitignore）。

6. 发版：打包 dist → `systemctl restart bakamiku`
7. 回滚：`git revert <commit>` 后重新构建发版；只回文档用 `git checkout 2e72b26 -- SIDEBAR-SHELL-HANDOFF.md`（v1）

---

## 8. 验收

**冒烟清单（每次动骨架都跑）**

| 检查 | 期望 |
| --- | --- |
| 390 / 768 / 900 / 1024 / 1100 / 1440 / 1920 的 `scrollWidth` | 等于视口宽度 |
| 每个 `.home-grid` 页面的 `[data-bgm-slot]` 数量 | 1（文章页为 1 个 `data-bgm-pin`） |
| 1024–1279 首屏 | 左栏名片可见（关于页同样是名片在左，见 §4） |
| 768–1023 | 右栏在正文之后、420px 居中 |
| `/archive` `/categories` `/tags` | 均 200；分类/标签计数与文章实际一致 |
| 两种主题各截一张 | 横幅、卡片、统计无错位 |

**本次结果**

- `astro check`：0 error / 0 warning（14 hints 为既有提示）
- `npm run build`：通过（约 4s）
- 七档实测（截图在 `review-shots/layout/after-*`）：三栏结构、卡片顺序、暗色主题正常；抽查 390 / 900 / 1100 / 1279 / 1440 / 1920 首屏，无错位、无横向溢出
- 线上：`/`、`/articles/`、`/archive/`、`/categories/`、`/tags/`、`/articles/?tag=Astro`、`/about/`、`/links/`、`/posts/v1-0-0-open-source/`、`/rss.xml`、`/sitemap.xml`、`/healthz` 共 12 个地址均 200；`Base.BlcoFxRE.css` 含 `.nav-dropdown__panel` / `.tag-chip` / `.archive-list` / `.category-card`；`?tag=Astro` 列表标题为「2 篇」，与标签页计数一致；nginx error log 无新增

---

## 9. 已知遗留

- **Git 状态**：HEAD 停在 `2e72b26`（文档 v1）。骨架组件化、归档/分类/标签、文档 v2 这些改动**都在工作区未提交**（21:00 曾提交为 `4829663` / `c5392a5` / `3a0a79e`，随后按用户要求 `git reset --mixed 2e72b26` 撤销，文件全部保留）。`190908f`、`dc02286`、`ee2904b`、`2e72b26` 也未推送到 GitHub（SSL eof / 502），网络恢复后先提交再 `git push`。线上运行的是工作区当前代码，与 git 无关。
- 文章详情页未接入骨架（有意为之）。
- 768–1023 右栏会落到长列表页底部（见 §4 的注意），暂未隐藏或重排。
- ≤560px 播放器整条铺满，会遮住约 130px 内容；迷你条方案一直没做。§8 的「无重叠」指栏与栏之间，不含这条悬浮播放器。
- 右栏统计卡与 `SiteInfo` 的数据来自 `data/site-info.json` 与站点配置，后台「站点资料」模块可改。
- DOM 顺序仍是「名片 → 正文 → 右栏」，读屏和 Tab 会先经过名片的三个社交链接。要改成正文优先，需要给 `.home-grid` 各档补显式 `grid-area`，属于独立改动。
