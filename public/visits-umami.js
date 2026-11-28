/* V1.0.1 访客统计取数脚本
 * 数据全部来自自建 Umami（/stats/ 经 nginx 反代到本机 3010），本文件不计数、不存 IP。
 * 打点由 /stats/script.js 在浏览器端完成；纯 HTTP 扫描器不执行 JS，因此不会被计入。
 * 口径：今日访客/访问 = Umami 今日 stats；本站访客/访问 = Umami 累计 + 切换前的历史基数。
 */
(() => {
  const WEBSITE_ID = '6fccc55c-bf0d-48e7-a21f-78fae2c524a5';
  const API = `/stats/api/websites/${WEBSITE_ID}/stats`;
  // 切换到 Umami 之前 visits.json 的累计读数，作为历史基数保留，之后不再增长。
  // 含旧口径下的扫描器数据，仅用于保持数字连续；改这里即可调整。
  const HISTORICAL = { visitors: 320, pageviews: 452 };
  const CACHE_KEY = 'bakamiku:umami:stats:v1';
  const CACHE_TTL = 60_000;
  const KEYS = ['todayVisitors', 'todayPageviews', 'visitors', 'pageviews'];

  const fields = {};
  let found = false;
  for (const key of KEYS) {
    fields[key] = [...document.querySelectorAll(`[data-umami-stat="${key}"]`)];
    if (fields[key].length) found = true;
  }
  if (!found) return;

  const fmt = (value) => Math.max(0, Math.round(Number(value) || 0)).toLocaleString('zh-CN');

  const readCache = () => {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (cached && typeof cached.timestamp === 'number' && Date.now() - cached.timestamp < CACHE_TTL) {
        return cached.value;
      }
    } catch {}
    return null;
  };

  const writeCache = (value) => {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ timestamp: Date.now(), value }));
    } catch {}
  };

  const render = (key, value) => {
    for (const el of fields[key]) el.textContent = fmt(value);
  };

  const renderAll = (data) => {
    if (!data) return;
    render('todayVisitors', data.today?.visitors);
    render('todayPageviews', data.today?.pageviews);
    render('visitors', (Number(data.all?.visitors) || 0) + HISTORICAL.visitors);
    render('pageviews', (Number(data.all?.pageviews) || 0) + HISTORICAL.pageviews);
  };

  // 有缓存先秒显，避免首屏一直是占位符；网络失败时也能保留上一次的数字。
  const cached = readCache();
  if (cached) renderAll(cached);

  // 「今日」固定按北京时间 00:00 翻牌，不依赖访客本地时区。
  const dayStart = (() => {
    const d = new Date(Date.now() + 8 * 3600 * 1000);
    d.setUTCHours(0, 0, 0, 0);
    return d.getTime() - 8 * 3600 * 1000;
  })();

  const getStats = (startAt, endAt) =>
    fetch(`${API}?startAt=${startAt}&endAt=${endAt}`, { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error(`stats ${r.status}`);
      return r.json();
    });

  const refresh = async () => {
    const now = Date.now();
    try {
      const [today, all] = await Promise.all([
        getStats(dayStart, now),
        getStats(0, now),
      ]);
      const data = { today, all };
      renderAll(data);
      writeCache(data);
    } catch {
      // 失败时保留缓存值或占位符，不伪造数字。
    }
  };

  // 稍等打点脚本把本次浏览写入，避免「今日」漏掉当前这一次。
  const start = () => setTimeout(refresh, 900);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
