# 借用一个 Meting 服务，给自己的博客加 BGM

这份说明是给「自己搭博客、但不想再架一套音乐接口」的人看的。
接口用的是 `https://meting.example.com/meting`，歌单填你自己的网易云歌单 ID（把下面的 `你的歌单ID` 换掉即可）。

---

## 0. 先搞清楚它是怎么工作的

```
你的网页  ──GET /meting/api?server=netease&type=url&id=xxx──▶  朋友的服务器（Meting）
                                                              │ 带着 cookie 去问网易云
你的网页  ◀────────────── 302 Location: https://m*.music.126.net/xxx.mp3 ─────┘
          └── 浏览器直接去网易云 CDN 拉音频，不再经过朋友的服务器
```

也就是说：**音频流量不走朋友的服务器**，他只承担「换一次地址」的请求，一次几十毫秒。
所以借别人的 Meting 是可行的，代价很小——但别把请求频率搞得太难看（见第 5 节）。

---

## 1. 三种接法，按需选

### A. 运行时拉歌单（推荐，歌单变了不用改代码）

```js
const API = 'https://meting.example.com/meting';

const list = await fetch(`${API}/api?server=netease&type=playlist&id=你的歌单ID`).then(r => r.json());
// => [{ title, author, pic, url, lrc }, ...] 共 59 条
// url 字段本身已经是可播地址（指向朋友的 /meting/api?...&type=url&id=xxx）

const audio = new Audio(list[0].url);
audio.play();
```

### B. 静态内联（想让歌单稳定、不受对方改动影响）

把本目录的 `playlist.ts` 覆盖到你项目的 `src/lib/playlist.ts`（Astro 模板），或者按 `playlist.json` 的字段自己映射。
字段只有四个：`id / title / artist / pic`，播放时再拼 URL。

### C. 只放一首

```html
<audio controls
  src="https://meting.example.com/meting/api?server=netease&type=url&id=29107447"></audio>
```

---

## 2. 接口速查

| 用途 | 请求 | 返回 |
| --- | --- | --- |
| 播放地址 | `/api?server=netease&type=url&id=<歌曲ID>` | `302` 跳转到 mp3（直接给 `<audio src>` 用即可） |
| 歌词 | `/api?server=netease&type=lrc&id=<歌曲ID>` | `text/plain`，LRC 文本 |
| 歌单 | `/api?server=netease&type=playlist&id=<歌单ID>` | JSON 数组，元素含 `title/author/pic/url/lrc` |
| 封面 | `/api?server=netease&type=pic&id=<歌曲ID>` | `302` 跳转到封面图 |

- `server` 可选 `netease / tencent / kugou / baidu`，默认 `netease`。
- 所有响应都带 `access-control-allow-origin: *`，**可以跨域直接调**，不需要自己再开代理。
- 接口是 GET，没有鉴权，谁都能用——所以别把它当成私有服务来依赖。

---

## 3. 在 Astro 博客模板里怎么接

模板已经把接口前缀做成配置项了，**不用改代码**：

```bash
# .env
PUBLIC_METING_BASE=https://meting.example.com/meting
```

没配时默认是 `/meting`（= 自己反代到本机 Meting，原来的用法完全不受影响）。

然后：

1. 想用现成歌单 → 用本目录 `playlist.ts` 覆盖 `src/lib/playlist.ts`
2. 想保持自己那 12 首 → 什么都不用动
3. `npm run dev` 起来，点播放器，能出声就成了

> 用别的框架（Hexo / Hugo / Next / 纯静态）也一样：把播放器里拼 URL 的那一处 `/meting` 换成 `https://meting.example.com/meting`，其余不变。

---

## 4. 三条命令验证「到底能不能播」

```bash
# 1) 看有没有 302 和跳转地址
curl -s -o /dev/null -D - \
  'https://meting.example.com/meting/api?server=netease&type=url&id=29107447' | grep -i location

# 2) 跟着跳转，读文件长度
curl -s -o /dev/null -D - -L -r 0-0 \
  'https://meting.example.com/meting/api?server=netease&type=url&id=29107447' \
  | grep -iE 'content-type|content-range'
```

判断标准：

- `content-type: audio/mpeg` ✔
- `content-range: bytes 0-0/3320311` —— 斜杠后面是总字节数，**几 MB 正常**
- 如果是 `bytes 0-0/481115`，说明这首是 **30 秒试听**（VIP/版权受限，或接口那边的 cookie 过期了）

歌单级自检（59 首一次跑完）：

```bash
curl -s 'https://meting.example.com/meting/api?server=netease&type=playlist&id=你的歌单ID' \
| python -c "import sys,json;[print(s['title'],s['url']) for s in json.load(sys.stdin)]"
```

---

## 5. 用别人的服务，请守住这几条

1. **别存音频文件**。接口只给地址，音频在网易云 CDN 上，自己转存就是另一回事了（版权 + 带宽都归你）。
2. **别高频轮询**。每播一首、每开一次歌词都会打到对方服务器一次，正常访问完全没问题；写脚本循环刷就会被日志记下来，严重的会被拉黑 IP。
3. **歌词缓存一下**。同一首歌的 LRC 不会变，`localStorage` 存一份，省一半请求。
4. **HTTPS 页面必须用 HTTPS 接口**。`http://` 的地址在 https 页面里会被浏览器当混合内容拦掉，表现为「点了没反应」。
5. **它会坏，而且不会提前通知你**。接口依赖对方账号的网易云 cookie，cookie 失效后：普通歌照常，VIP 歌悄悄变 30 秒。发现歌变短了，先按第 4 节验一下，再去告诉服务的主人。
6. **做好降级**。`audio` 的 `error` 事件里把播放器藏掉或静音，别让访客看到一个转圈不动的按钮。

---

## 6. 常见问题

| 现象 | 原因 | 怎么办 |
| --- | --- | --- |
| 控制台 `CORS` 报错 | 用的是自己拼的代理地址且没加头 | 直接用 `https://meting.example.com/meting`，它带 `*` |
| `Mixed Content` 被拦 | 页面 https，接口写的 http | 改成 https |
| 播放 0 秒就停 | 歌曲 ID 失效/下架 | 换歌，`type=url` 返回 302 到 `music.163.com` 的就是不可用 |
| 只有 30 秒 | VIP 曲 + cookie 失效 | 找服务主人换 cookie，或从歌单里剔掉这首 |
| `playlist` 返回空数组 | 歌单 ID 错，或歌单被设为私密 | 用分享链接里的 `id`，并确认歌单公开 |

---

## 7. 这份歌单本身

- 来源：`https://music.163.com/m/playlist?id=你的歌单ID`（59 首）
- 生成时间：2026-11-20
- 逐首验证结果：**59/59 全部完整**，文件大小 2.0–5.7 MB，无一命中 30 秒试听
- `playlist.ts` / `playlist.json` 里的 `pic` 已加 `?param=120y120`，单张约 3 KB；别用原图（单张 70 KB，59 首就是 4 MB）
- `id` 是网易云歌曲 ID，换歌去 `https://music.163.com/song?id=<id>` 查

---

## 附：最小可用示例（复制即跑）

```html
<!doctype html>
<meta charset="utf-8" />
<title>BGM 测试</title>
<audio id="a" controls></audio>
<select id="s"></select>

<script>
const API = 'https://meting.example.com/meting';
const list = await fetch(`${API}/api?server=netease&type=playlist&id=你的歌单ID`).then(r => r.json());
const a = document.getElementById('a');
const s = document.getElementById('s');
for (const [i, t] of list.entries()) {
  s.append(new Option(`${t.title} — ${t.author}`, String(i)));
}
const play = i => { a.src = list[i].url; a.play(); };
s.onchange = () => play(Number(s.value));
play(0);
</script>
```
