/*
 * 本站设计：站点标志、名字、名片、社交链接、句签、音乐、插画、页脚备案。
 * 依赖 admin.astro 的 #shell[data-module="design"] 与 d-* DOM id；读写 /api/design。
 */

(() => {
  const shell = document.getElementById('shell');
  if (!shell || shell.dataset.module !== 'design') return;

  const $ = id => document.getElementById(id);
  const SPINNER = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
  const IMAGE = /^(?:\/(?:uploads|images)\/[^\s]*|https:\/\/[^\s]+)$/;
  const LINK = /^(?:https?:\/\/|mailto:)\S+$/i;

  const el = {
    status: $('design-status'),
    save: $('design-save'),
    notice: $('design-notice'),
    logo: $('d-logo'),
    logoPreview: $('d-logo-preview'),
    logoUpload: $('d-logo-upload'),
    logoFile: $('d-logo-file'),
    logoLibrary: $('d-logo-library'),
    siteName: $('d-site-name'),
    tagline: $('d-tagline'),
    description: $('d-description'),
    avatar: $('d-avatar'),
    avatarPreview: $('d-avatar-preview'),
    avatarUpload: $('d-avatar-upload'),
    avatarFile: $('d-avatar-file'),
    avatarLibrary: $('d-avatar-library'),
    authorName: $('d-author-name'),
    cardText: $('d-card-text'),
    amapKey: $('d-amap-key'),
    weatherCity: $('d-weather-city'),
    weatherAdcode: $('d-weather-adcode'),
    amapState: $('d-amap-state'),
    heroKicker: $('d-hero-kicker'),
    heroTitle: $('d-hero-title'),
    heroAccent: $('d-hero-accent'),
    heroLede: $('d-hero-lede'),
    welcomeTitle: $('d-welcome-title'),
    welcomeText: $('d-welcome-text'),
    bgmBase: $('d-bgm-base'),
    bgmServer: $('d-bgm-server'),
    bgmType: $('d-bgm-type'),
    bgmUrl: $('d-bgm-url'),
    quotesText: $('d-quotes-text'),
    fortunesText: $('d-fortunes-text')
  };

  const fields = {
    logo: { input: el.logo, slot: $('d-logo-error') },
    siteName: { input: el.siteName, slot: $('d-site-name-error') },
    avatar: { input: el.avatar, slot: $('d-avatar-error') },
    authorName: { input: el.authorName, slot: $('d-author-name-error') }
  };

  /* ---------------- 列表：图标表与行模板 ---------------- */

  // 键名必须和 SocialIcon.astro 的 ICONS 对齐，认不出来会退化成通用链接图标
  const SOCIAL_ICONS = [
    ['github', 'GitHub'],
    ['bilibili', 'Bilibili'],
    ['mail', '邮箱'],
    ['at', '@ 提及'],
    ['link', '通用链接'],
    ['rss', 'RSS'],
    ['telegram', 'Telegram'],
    ['music', '音乐'],
    ['globe', '个人网站'],
    ['book', '书影音'],
    ['heart', '喜欢'],
    ['message', '留言']
  ];

  // 备案图标：与前台的 /beian/*.png、design.ts 的校验保持一致
  const FILING_ICONS = [
    ['', '无图标'],
    ['icp', '工信部'],
    ['mps', '公安备案'],
    ['moe', '萌ICP']
  ];

  const EMPTY_TEXT = {
    socials: '还没加链接，点下面加一条',
    filings: '还没填备案号',
    songs: '留空就用内置的 12 首歌单',
    dayArt: '留空就用内置的八张插画'
  };

  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const delButton = '<button class="adm-design-row-del" type="button" data-remove aria-label="删除这条" title="删除这条">×</button>';

  function rowHtml(kind, item = {}) {
    if (kind === 'socials') {
      const selected = item.icon || 'link';
      return `<div class="adm-design-row adm-design-row--social" data-row>
        <select data-field="icon" aria-label="图标">${SOCIAL_ICONS.map(([value, label]) => `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`).join('')}</select>
        <input data-field="label" maxlength="20" placeholder="名称，比如 GitHub" value="${esc(item.label)}" aria-label="名称" />
        <input data-field="href" placeholder="https://… 或 mailto:…" value="${esc(item.href)}" aria-label="链接" />
        ${delButton}
      </div>`;
    }
    if (kind === 'filings') {
      const selected = FILING_ICONS.some(([value]) => value === item.icon) ? (item.icon || '') : '';
      return `<div class="adm-design-row adm-design-row--filing" data-row>
        <select data-field="icon" aria-label="图标">${FILING_ICONS.map(([value, label]) => `<option value="${value}"${value === selected ? ' selected' : ''}>${label}</option>`).join('')}</select>
        <input data-field="label" maxlength="60" placeholder="浙ICP备2026095584号-1" value="${esc(item.label)}" aria-label="备案号" />
        <input data-field="href" placeholder="留空就只显示文字" value="${esc(item.href)}" aria-label="备案链接" />
        ${delButton}
      </div>`;
    }
    if (kind === 'songs') {
      return `<div class="adm-design-row adm-design-row--song" data-row>
        <input data-field="id" placeholder="歌曲 ID" value="${esc(item.id)}" aria-label="歌曲 ID" />
        <input data-field="title" placeholder="歌曲名" value="${esc(item.title)}" aria-label="歌曲名" />
        <input data-field="artist" placeholder="歌手" value="${esc(item.artist)}" aria-label="歌手" />
        <input data-field="pic" placeholder="封面地址，可留空" value="${esc(item.pic)}" aria-label="封面地址" />
        ${delButton}
      </div>`;
    }
    // dayArt：一行只有一张图
    return `<div class="adm-design-row adm-design-row--art" data-row>
      <span class="adm-design-row-thumb"><img alt="" ${item.src ? `src="${esc(item.src)}"` : ''} loading="lazy" /></span>
      <input data-field="src" placeholder="/uploads/… 或 https://…" value="${esc(item.src)}" aria-label="插画地址" />
      <button class="adm-btn adm-btn--sm adm-upload" type="button" data-upload>上传</button>
      ${delButton}
    </div>`;
  }

  const rowsHost = name => document.querySelector(`[data-rows="${name}"]`);

  function renderRows(name, items = []) {
    const host = rowsHost(name);
    if (!host) return;
    host.innerHTML = items.length
      ? items.map(item => rowHtml(name, item)).join('')
      : `<p class="adm-design-rows-empty">${EMPTY_TEXT[name] || '还没有内容'}</p>`;
  }

  function readRows(name) {
    const host = rowsHost(name);
    if (!host) return [];
    return [...host.querySelectorAll('[data-row]')].map(row => {
      const item = {};
      row.querySelectorAll('[data-field]').forEach(field => {
        item[field.dataset.field] = field.value.trim();
      });
      return item;
    });
  }

  /* ---- 今日一句 / 今日一签：一行一条，竖线分两列 ---- */

  const splitEntries = text => String(text || '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));

  // 半角竖线、全角竖线、Tab 都当分隔符
  const CUT = /\s*[|｜\t]\s*/;

  function readQuotesText() {
    return splitEntries(el.quotesText?.value).map(line => {
      const [text, ...rest] = line.split(CUT);
      return { text: text.slice(0, 120), from: rest.join(' | ').slice(0, 40) };
    }).filter(item => item.text);
  }

  function readFortunesText() {
    return splitEntries(el.fortunesText?.value).map(line => {
      const parts = line.split(CUT);
      // 没写分隔符，或者第一段长得不像签级（超过 8 个字），整行都算签文
      if (parts.length === 1 || parts[0].length > 8) return { rank: '小吉', line: line.slice(0, 80) };
      return { rank: parts[0] || '小吉', line: parts.slice(1).join(' | ').slice(0, 80) };
    }).filter(item => item.line);
  }

  function writeQuotesText(list = []) {
    if (el.quotesText) el.quotesText.value = list.map(item => (item.from ? `${item.text} | ${item.from}` : item.text)).join('\n');
  }

  function writeFortunesText(list = []) {
    if (el.fortunesText) el.fortunesText.value = list.map(item => `${item.rank} | ${item.line}`).join('\n');
  }

  function appendRow(name, item = {}) {
    const host = rowsHost(name);
    if (!host) return;
    host.querySelector('.adm-design-rows-empty')?.remove();
    host.insertAdjacentHTML('beforeend', rowHtml(name, item));
    host.lastElementChild?.querySelector('input, select')?.focus();
  }

  /* ---------------- 预览 ---------------- */

  const pv = {
    main: document.querySelector('.adm-design-main'),
    nav: $('design-nav'),
    stage: document.querySelector('.adm-pv-stage'),
    logo: $('d-logo-live'),
    avatar: $('d-avatar-live'),
    welcome: $('design-pv-welcome'),
    quote: $('design-pv-quote'),
    socials: $('design-pv-socials'),
    hero: $('design-pv-hero'),
    filings: $('design-pv-filings'),
    dayArt: $('design-pv-day-art'),
    artImg: $('d-art-live'),
    toggle: $('design-preview-toggle'),
    reset: $('design-reset'),
    scrim: $('design-scrim'),
    frame: $('design-pv-frame'),
    real: $('design-pv-real'),
    refresh: $('design-pv-refresh')
  };

  let snapshot = null;
  let lastSaved = null;
  let savedAt = '';
  /** 编辑器打开时服务器上那一版的 updatedAt；保存时带回去做冲突检测 */
  let baseVersion = '';
  /** data/design.json 是否已经存在；首次进来要提示「用的是默认配置」 */
  let everSaved = true;
  // 面板宽度跟预览模式走：桌面模式要宽，手机模式收窄（见 admin.css 的 @media 1360）
  const designBody = document.querySelector('.adm-design-body');
  let amapKeySet = false;

  const clock = () => new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

  function setStatus(text, kind = 'idle') {
    el.status.textContent = text;
    el.status.dataset.state = kind;
  }

  function setError(name, message) {
    const field = fields[name];
    if (!field) return;
    field.slot.textContent = message;
    field.slot.dataset.state = message ? 'error' : '';
    field.input.classList.toggle('is-invalid', Boolean(message));
    field.input.setAttribute('aria-invalid', message ? 'true' : 'false');
  }

  function clearErrors() {
    Object.keys(fields).forEach(name => setError(name, ''));
    document.querySelectorAll('.adm-design-row .is-invalid').forEach(node => node.classList.remove('is-invalid'));
  }

  function renderThumb(img, value) {
    if (!img) return;
    const url = String(value || '').trim();
    if (url && IMAGE.test(url)) img.src = url;
    else img.removeAttribute('src');
  }

  function setPreviewText(name, text) {
    document.querySelectorAll(`[data-pv="${name}"]`).forEach(node => {
      node.textContent = text;
      node.hidden = !text;
    });
  }

  function syncPreview() {
    const value = read();

    setPreviewText('siteName', value.siteName || '站点名字');
    setPreviewText('authorName', value.authorName || '昵称');
    setPreviewText('role', value.role);
    setPreviewText('motto', value.motto);
    // 把最终会请求的地址写出来，省得猜后台这两个下拉到底是干嘛的
    if (el.bgmUrl) {
      const base = (el.bgmBase.value.trim() || '/meting').replace(/\/+$/, '');
      el.bgmUrl.textContent = `实际请求：${base}/api?server=${el.bgmServer.value}&type=${el.bgmType.value}&id=<歌曲 ID>`;
    }

    setPreviewText('heroKicker', value.heroKicker);
    setPreviewText('heroTitle', value.heroTitle || '在这里，');
    setPreviewText('heroAccent', value.heroAccent);
    setPreviewText('heroLede', value.heroLede);
    if (pv.hero) pv.hero.hidden = !value.heroKicker && !value.heroTitle && !value.heroAccent && !value.heroLede;

    setPreviewText('welcomeTitle', value.welcomeTitle);
    setPreviewText('welcomeText', value.welcomeText);

    if (pv.welcome) pv.welcome.hidden = !value.welcomeTitle && !value.welcomeText;

    const quotes = readQuotesText();
    setPreviewText('quoteText', quotes.length ? `「${quotes[0].text}」` : '（按日期从内置句库轮换）');
    setPreviewText('quoteFrom', quotes.length ? quotes[0].from : '');

    if (pv.socials) {
      const socials = readRows('socials').filter(item => item.href);
      pv.socials.innerHTML = socials.slice(0, 4).map(item => `<span>${esc(item.label || '链接')}</span>`).join('');
      pv.socials.hidden = socials.length === 0;
    }

    if (pv.filings) {
      const filings = readRows('filings').filter(item => item.label);
      pv.filings.innerHTML = filings.map(item => `<span>${esc(item.label)}</span>`).join('');
      pv.filings.hidden = filings.length === 0;
    }

    // 日程卡：用插画池里的第一张做缩略，没填就显示「内置插画」占位
    // 没填自定义插画时保留服务端渲染的内置图，别把预览挖空
    const art = readRows('dayArt').map(item => item.src).filter(Boolean)[0];
    if (pv.artImg && art) pv.artImg.src = art;

    refreshCounts();

    renderThumb(pv.logo, value.logo);
    renderThumb(pv.avatar, value.avatar);
  }

  /** 左栏分组徽标：显示每个列表「自定义了几条」，0 条就不显示 */
  function refreshCounts() {
    const counts = {
      social: readRows('socials').filter(item => item.href).length,
      filings: readRows('filings').filter(item => item.label).length,
      quotes: readQuotesText().length,
      fortunes: readFortunesText().length,
      songs: readRows('songs').filter(item => item.id).length,
      art: readRows('dayArt').filter(item => item.src).length
    };
    document.querySelectorAll('[data-badge]').forEach(node => {
      const count = counts[node.dataset.badge] ?? 0;
      node.textContent = count ? String(count) : '';
      node.hidden = count === 0;
      if (count) node.title = `已自定义 ${count} 条`;
      else node.removeAttribute('title');
    });
  }

  /** 首次进来（data/design.json 还不存在）时的「用的是默认配置」提示 */
  function showNotice() {
    if (el.notice) el.notice.hidden = false;
  }

  function hideNotice() {
    if (el.notice) el.notice.hidden = true;
  }

  function refreshDirty() {
    const dirty = snapshot !== null && JSON.stringify(read()) !== snapshot;
    el.save.dataset.dirty = dirty ? 'true' : 'false';
    if (pv.reset) pv.reset.hidden = !dirty;
    if (dirty) {
      setStatus('有未保存的改动', 'pending');
    } else if (el.status.dataset.state === 'pending') {
      setStatus(
        savedAt ? `已保存 · ${savedAt}` : everSaved ? '已同步' : '尚未保存过 · 用的是默认配置',
        savedAt || everSaved ? 'saved' : 'idle'
      );
    }
    return dirty;
  }

  function touch() {
    syncPreview();
    refreshDirty();
  }

  /* ---------------- 读写表单 ---------------- */

  function fill(design, hasAmapKey) {
    amapKeySet = Boolean(hasAmapKey);
    baseVersion = typeof design?.updatedAt === 'string' ? design.updatedAt : '';
    clearErrors();
    el.logo.value = design?.logo || '';
    el.siteName.value = design?.siteName || '';
    el.tagline.value = design?.tagline || '';
    el.description.value = design?.description || '';
    el.avatar.value = design?.avatar || '';
    el.authorName.value = design?.authorName || '';
    // 名片文案合成一个两行输入：第一行身份行，第二行签名
    el.cardText.value = [design?.role, design?.motto].filter(Boolean).join('\n');
    // key 不会从接口回来：留空表示不改，输入即覆盖
    el.amapKey.value = '';
    el.weatherCity.value = design?.weatherCity || '';
    el.weatherAdcode.value = design?.weatherAdcode || '';
    if (el.amapState) {
      el.amapState.textContent = hasAmapKey
        ? '已保存一个 key。输入框留空保存不会改它，想换直接贴新的覆盖。'
        : '还没配 key：横幅只会显示默认城市的天气。';
    }
    el.heroKicker.value = design?.heroKicker || '';
    el.heroTitle.value = design?.heroTitle || '';
    el.heroAccent.value = design?.heroAccent || '';
    el.heroLede.value = design?.heroLede || '';
    el.welcomeTitle.value = design?.welcomeTitle || '';
    el.welcomeText.value = design?.welcomeText || '';
    el.bgmBase.value = design?.bgm?.base || '/meting';
    el.bgmServer.value = design?.bgm?.server || 'netease';
    el.bgmType.value = design?.bgm?.type || 'url';

    renderRows('socials', editSocials(design));
    renderRows('filings', editFilings(design));
    writeQuotesText(Array.isArray(design?.quotes) ? design.quotes : []);
    writeFortunesText(Array.isArray(design?.fortunes) ? design.fortunes : []);
    renderRows('songs', Array.isArray(design?.bgm?.songs) ? design.bgm.songs : []);
    renderRows('dayArt', (Array.isArray(design?.dayArt) ? design.dayArt : []).map(src => ({ src })));

    renderThumb(el.logoPreview, el.logo.value);
    renderThumb(el.avatarPreview, el.avatar.value);
  }

  /** 老数据没写过 socials：把旧的三个链接补进编辑器，打开就能看到，不用重填 */
  function editSocials(design) {
    if (Array.isArray(design?.socials) && design.socials.length) return design.socials;
    const legacy = [];
    if (design?.github) legacy.push({ icon: 'github', label: 'GitHub', href: design.github });
    if (design?.bilibili) legacy.push({ icon: 'bilibili', label: 'Bilibili', href: design.bilibili });
    if (design?.email) legacy.push({ icon: 'mail', label: '邮箱', href: `mailto:${design.email}` });
    return legacy;
  }

  function editFilings(design) {
    if (Array.isArray(design?.filings) && design.filings.length) return design.filings;
    const legacy = [];
    if (design?.icp) legacy.push({ icon: 'icp', label: design.icp, href: 'https://beian.miit.gov.cn' });
    if (design?.policeIcp) legacy.push({ icon: 'mps', label: design.policeIcp, href: 'https://beian.mps.gov.cn' });
    if (design?.moeIcpLabel) legacy.push({ icon: 'moe', label: design.moeIcpLabel, href: design.moeIcpHref || 'https://icp.gov.moe' });
    return legacy;
  }

  function read() {
    const lines = el.cardText.value.split('\n').map(item => item.trim());
    return {
      logo: el.logo.value.trim(),
      siteName: el.siteName.value.trim(),
      tagline: el.tagline.value.trim(),
      description: el.description.value.trim(),
      avatar: el.avatar.value.trim(),
      authorName: el.authorName.value.trim(),
      role: lines[0] || '',
      motto: lines.slice(1).join(' ').trim(),
      amapKey: el.amapKey.value.trim(),
      weatherCity: el.weatherCity.value.trim(),
      weatherAdcode: el.weatherAdcode.value.trim(),
      heroKicker: el.heroKicker.value.trim(),
      heroTitle: el.heroTitle.value.trim(),
      heroAccent: el.heroAccent.value.trim(),
      heroLede: el.heroLede.value.trim(),
      welcomeTitle: el.welcomeTitle.value.trim(),
      welcomeText: el.welcomeText.value.trim(),
      socials: readRows('socials').filter(item => item.href),
      filings: readRows('filings').filter(item => item.label),
      quotes: readQuotesText(),
      fortunes: readFortunesText(),
      dayArt: readRows('dayArt').map(item => item.src).filter(Boolean),
      bgm: {
        base: el.bgmBase.value.trim(),
        server: el.bgmServer.value,
        type: el.bgmType.value,
        songs: readRows('songs').filter(item => item.id)
      },
      // 旧的单值字段已经不在这里编辑，保存时清空，改由上面的列表承担
      github: '',
      bilibili: '',
      email: '',
      icp: '',
      policeIcp: '',
      moeIcpLabel: '',
      moeIcpHref: ''
    };
  }

  /** 返回第一条错误文案，空串表示通过；逐条点出问题比一句「请检查」有用 */
  function validate() {
    clearErrors();

    if (!el.siteName.value.trim()) {
      setError('siteName', '站点名字不能为空');
      el.siteName.focus();
      return '站点名字不能为空';
    }
    if (!el.authorName.value.trim()) {
      setError('authorName', '昵称不能为空');
      el.authorName.focus();
      return '昵称不能为空';
    }

    for (const key of ['logo', 'avatar']) {
      const value = el[key].value.trim();
      if (value && !IMAGE.test(value)) {
        const message = key === 'logo' ? '标志要填 /uploads/…、/images/… 或 https:// 开头的图片地址' : '头像要填 /uploads/…、/images/… 或 https:// 开头的图片地址';
        setError(key, message);
        el[key].focus();
        return message;
      }
    }

    const rowsOf = name => [...(rowsHost(name)?.querySelectorAll('[data-row]') || [])];
    const flagBad = (node, message) => {
      node.classList.add('is-invalid');
      node.focus();
      return message;
    };

    for (const [index, row] of rowsOf('socials').entries()) {
      const input = row.querySelector('[data-field="href"]');
      const value = input.value.trim();
      if (value && !LINK.test(value)) return flagBad(input, `社交链接第 ${index + 1} 条的地址不合法，要带 https:// 或 mailto:`);
    }

    for (const [index, row] of rowsOf('filings').entries()) {
      const input = row.querySelector('[data-field="href"]');
      const value = input.value.trim();
      if (value && !/^https?:\/\/\S+$/i.test(value)) return flagBad(input, `页脚备案第 ${index + 1} 条的链接要留空或以 https:// 开头`);
    }

    for (const [index, row] of rowsOf('dayArt').entries()) {
      const input = row.querySelector('[data-field="src"]');
      const value = input.value.trim();
      if (value && !IMAGE.test(value)) return flagBad(input, `插画第 ${index + 1} 张要填 /uploads/… 或 https:// 开头的图片地址`);
    }

    if (!el.bgmServer.value || !el.bgmType.value) return '背景音乐的取流设置不完整';

    return '';
  }

  async function requestJson(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    if (res.status === 401) { location.reload(); return null; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      // 把状态码和响应体挂到 error 上：409 要拿来问「覆盖还是放弃」
      const error = new Error(data.error || '请求失败');
      error.status = res.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  async function save() {
    if (el.save.disabled) return;
    const problem = validate();
    if (problem) {
      setStatus(problem, 'error');
      return;
    }
    el.save.disabled = true;
    const original = el.save.textContent;
    el.save.innerHTML = `<span class="adm-spin">${SPINNER}</span>保存中…`;
    setStatus('正在保存…', 'busy');
    try {
      let force = false;
      for (;;) {
        try {
          const payload = { ...read(), baseUpdatedAt: baseVersion };
          if (force) payload.force = true;
          const data = await requestJson('/api/design', { method: 'POST', body: JSON.stringify(payload) });
          if (!data?.design) throw new Error('保存失败');
          fill(data.design, data.amapKeySet);
          lastSaved = data.design;
          snapshot = JSON.stringify(read());
          savedAt = clock();
          everSaved = true;
          hideNotice();
          refreshDirty();
          refreshCounts();
          setStatus(`已保存 · ${savedAt}`, 'saved');
          if (realMode) loadFrame();
          break;
        } catch (error) {
          if (error.status === 409 && !force) {
            // 另一个标签页/手机先存过：问一句，覆盖还是先留着
            const overwrite = window.confirm(
              '另一个页面已经保存过这份设计。\n\n确定：用你当前的编辑覆盖线上版本\n取消：先不保存，留着你的改动'
            );
            if (overwrite) {
              force = true;
              setStatus('正在覆盖线上版本…', 'busy');
              continue;
            }
            setStatus('线上已被另一个页面更新，本次没有保存', 'error');
            break;
          }
          setStatus(error.message || '保存失败', 'error');
          break;
        }
      }
    } finally {
      el.save.textContent = original;
      el.save.disabled = false;
    }
  }

  function wireUpload(button, fileInput, input, preview, fieldName) {
    if (!button || !fileInput || !input) return;
    button.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) {
        setStatus('图片不能超过 8MB', 'error');
        fileInput.value = '';
        return;
      }
      if (!file.type.startsWith('image/')) {
        setStatus('请选择图片文件', 'error');
        fileInput.value = '';
        return;
      }
      setStatus('正在上传…', 'busy');
      const form = new FormData();
      form.append('file', file);
      try {
        const res = await fetch('/api/upload', { method: 'POST', body: form });
        if (res.status === 401) { location.reload(); return; }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || '上传失败');
        input.value = data.url;
        setError(fieldName, '');
        renderThumb(preview, data.url);
        touch();
        setStatus(`已上传 · ${clock()}`, 'saved');
      } catch (error) {
        setStatus(error.message || '上传失败', 'error');
      } finally {
        fileInput.value = '';
      }
    });
  }

  wireUpload(el.logoUpload, el.logoFile, el.logo, el.logoPreview, 'logo');
  wireUpload(el.avatarUpload, el.avatarFile, el.avatar, el.avatarPreview, 'avatar');

  /** 媒体库：复用已经传过的图，不用为同一个头像反复上传 */
  function wireLibrary(button, input, preview, fieldName, label) {
    if (!button) return;
    button.addEventListener('click', () => {
      if (!window.AdminMedia) {
        setStatus('媒体库没加载出来，刷新页面再试', 'error');
        return;
      }
      window.AdminMedia.open({
        current: input.value.trim(),
        hint: `点一张图，填到「${label}」。上传过的都在这里，不用重复传。`,
        onPick(url) {
          input.value = url;
          setError(fieldName, '');
          renderThumb(preview, url);
          touch();
          setStatus(`已从媒体库选择 · ${clock()}`, 'saved');
        }
      });
    });
  }

  wireLibrary(el.logoLibrary, el.logo, el.logoPreview, 'logo', '站点标志');
  wireLibrary(el.avatarLibrary, el.avatar, el.avatarPreview, 'avatar', '头像');

  el.save.addEventListener('click', save);

  // 普通输入：刷新预览 + 重算未保存状态
  Object.values(el).forEach(node => {
    if (!(node instanceof HTMLElement)) return;
    if (!['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName)) return;
    node.addEventListener('input', touch);
    node.addEventListener('change', touch);
  });

  el.logo.addEventListener('input', () => renderThumb(el.logoPreview, el.logo.value));
  el.avatar.addEventListener('input', () => renderThumb(el.avatarPreview, el.avatar.value));

  /* ---------------- 列表的增删与上传 ---------------- */

  const main = document.querySelector('.adm-design-main');

  const filePicker = document.createElement('input');
  filePicker.type = 'file';
  filePicker.accept = 'image/*';
  filePicker.hidden = true;
  document.body.append(filePicker);
  let uploadRow = null;

  main?.addEventListener('click', event => {
    const add = event.target.closest('[data-add]');
    if (add) {
      appendRow(add.dataset.add);
      touch();
      return;
    }

    const remove = event.target.closest('[data-remove]');
    if (remove) {
      const host = remove.closest('[data-rows]');
      remove.closest('[data-row]')?.remove();
      if (host && !host.querySelector('[data-row]')) {
        const name = host.dataset.rows;
        host.innerHTML = `<p class="adm-design-rows-empty">${EMPTY_TEXT[name] || '还没有内容'}</p>`;
      }
      touch();
      return;
    }

    const upload = event.target.closest('[data-upload]');
    if (upload) {
      uploadRow = upload.closest('[data-row]');
      filePicker.click();
    }
  });

  // 行内的输入与选择同样要刷新预览
  main?.addEventListener('input', event => {
    if (event.target.closest('[data-row]')) touch();
  });

  filePicker.addEventListener('change', async () => {
    const file = filePicker.files?.[0];
    const row = uploadRow;
    filePicker.value = '';
    uploadRow = null;
    if (!file || !row) return;
    if (!file.type.startsWith('image/')) {
      setStatus('请选择图片文件', 'error');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setStatus('图片不能超过 2MB', 'error');
      return;
    }
    setStatus('正在上传…', 'busy');
    const form = new FormData();
    form.append('file', file);
    try {
      const res = await fetch('/api/upload', { method: 'POST', body: form });
      if (res.status === 401) { location.reload(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '上传失败');
      const input = row.querySelector('[data-field="src"]');
      const thumb = row.querySelector('.adm-design-row-thumb img');
      if (input) input.value = data.url;
      if (thumb) thumb.src = data.url;
      touch();
      setStatus(`已上传 · ${clock()}`, 'saved');
    } catch (error) {
      setStatus(error.message || '上传失败', 'error');
    }
  });

  /* ---------------- 分组导航与预览抽屉 ---------------- */

  let activeSection = '';
  let lockUntil = 0;

  function spotlight(section, withSpot = true) {
    if (!section) return;
    if (section !== activeSection) {
      activeSection = section;
      pv.nav?.querySelectorAll('a[data-target]').forEach(link => {
        link.classList.toggle('is-active', link.dataset.target === section);
      });
    }
    if (!withSpot) return;
    document.querySelectorAll('[data-pv-region]').forEach(region => {
      region.classList.toggle('is-spot', region.dataset.pvRegion === section);
    });
  }

  pv.nav?.addEventListener('click', event => {
    const link = event.target.closest('a[data-target]');
    if (!link) return;
    event.preventDefault();
    const target = document.getElementById(link.getAttribute('href').slice(1));
    if (!target) return;
    spotlight(link.dataset.target);
    lockUntil = Date.now() + 700;
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  const sections = [...document.querySelectorAll('[data-section]')];

  // 胶囊导航换行后会变高，把实际高度写进变量，滚动定位和 spy 都用它
  let navHeight = 44;
  function syncNavHeight() {
    if (!pv.nav) return;
    const measured = Math.round(pv.nav.offsetHeight);
    if (!measured || measured === navHeight) return;
    navHeight = measured;
    pv.main?.style.setProperty('--adm-nav-h', `${measured}px`);
  }
  syncNavHeight();
  if (pv.nav && 'ResizeObserver' in window) new ResizeObserver(syncNavHeight).observe(pv.nav);

  function spy(initial = false) {
    if (!pv.main || !sections.length) return;
    if (!initial && Date.now() < lockUntil) return;
    const line = pv.main.getBoundingClientRect().top + navHeight + 24;
    const atBottom = pv.main.scrollTop + pv.main.clientHeight >= pv.main.scrollHeight - 8;
    let current = sections[0].dataset.section;
    if (atBottom) {
      current = sections[sections.length - 1].dataset.section;
    } else {
      sections.forEach(section => {
        if (section.getBoundingClientRect().top <= line) current = section.dataset.section;
      });
    }
    spotlight(current, !initial);
  }

  pv.main?.addEventListener('scroll', () => spy(), { passive: true });

  function closePreview() {
    shell.dataset.preview = 'closed';
    pv.toggle?.setAttribute('aria-expanded', 'false');
  }

  pv.toggle?.addEventListener('click', () => {
    const open = shell.dataset.preview !== 'open';
    shell.dataset.preview = open ? 'open' : 'closed';
    pv.toggle.setAttribute('aria-expanded', String(open));
  });

  pv.scrim?.addEventListener('click', closePreview);
  $('design-preview-close')?.addEventListener('click', closePreview);

  /* ---------- 真页面预览 ---------- */

  let realMode = false;

  /** 重新加载 iframe；带上时间戳避免命中缓存 */
  function loadFrame() {
    if (!pv.frame) return;
    pv.frame.src = `/?from=admin-preview&t=${Date.now()}`;
  }

  function setRealMode(on) {
    realMode = on;
    pv.stage?.classList.toggle('is-real', on);
    pv.real?.classList.toggle('is-active', on);
    pv.real?.setAttribute('aria-pressed', String(on));
    if (pv.refresh) pv.refresh.hidden = !on;
    if (pv.frame) {
      pv.frame.hidden = !on;
      if (on) loadFrame();
    }
  }

  pv.real?.addEventListener('click', () => {
    setRealMode(!realMode);
    setStatus(realMode ? '真页面：显示的是已保存的内容' : '已切回示意图', realMode ? 'idle' : 'saved');
  });

  pv.refresh?.addEventListener('click', () => {
    loadFrame();
    setStatus('已刷新真页面', 'saved');
  });

  document.querySelectorAll('.adm-pv-modes button').forEach(button => {
    button.addEventListener('click', () => {
      if (pv.stage) pv.stage.dataset.pvMode = button.dataset.pvMode;
      if (designBody) designBody.dataset.pvMode = button.dataset.pvMode;
      document.querySelectorAll('.adm-pv-modes button').forEach(item => {
        const active = item === button;
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-pressed', String(active));
      });
    });
  });

  pv.reset?.addEventListener('click', () => {
    if (!lastSaved) return;
    fill(lastSaved, amapKeySet);
    snapshot = JSON.stringify(read());
    touch();
    setStatus('已撤销改动', 'saved');
  });

  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      save();
    }
    if (event.key === 'Escape') closePreview();
  });

  window.addEventListener('beforeunload', event => {
    if (el.save.dataset.dirty !== 'true') return;
    event.preventDefault();
    event.returnValue = '';
  });

  (async function init() {
    setStatus('正在加载…', 'busy');
    try {
      // 首屏默认桌面模式，让 CSS 立刻按「宽面板」排版（不然抽屉模式下会先窄一下）；
      // 手机屏上桌面预览没意义，直接切手机模式
      const startMode = window.innerWidth <= 767 ? 'mobile' : 'desktop';
      if (pv.stage) pv.stage.dataset.pvMode = startMode;
      if (designBody) designBody.dataset.pvMode = startMode;
      if (startMode === 'mobile') {
        document.querySelectorAll('.adm-pv-modes button').forEach(button => {
          const active = button.dataset.pvMode === 'mobile';
          button.classList.toggle('is-active', active);
          button.setAttribute('aria-pressed', String(active));
        });
      }
      const data = await requestJson('/api/design');
      fill(data?.design || {}, data?.amapKeySet);
      lastSaved = data?.design || null;
      snapshot = JSON.stringify(read());
      everSaved = data?.saved !== false;
      if (!everSaved) showNotice();
      // 预览里的时间跟真实时间对齐，不用秒级刷新
      document.querySelectorAll('[data-pv-clock]').forEach(node => {
        node.textContent = clock();
      });
      syncPreview();
      spy(true);
      setStatus(everSaved ? '已同步' : '尚未保存过 · 用的是默认配置', everSaved ? 'saved' : 'idle');
    } catch (error) {
      setStatus(error.message || '设计加载失败', 'error');
    }
  })();
})();
