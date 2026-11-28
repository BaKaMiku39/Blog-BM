/*
 * 写作后台交互。
 * 依赖 admin.astro 里的 DOM id（#title / #body / #save-post …），改结构时请同步。
 *
 * 设计约定，别在后续改动里破坏：
 *   1. 动作只有两种后果：存草稿（不公开）与发布（公开）。已发布文章的“保存”＝更新线上内容。
 *   2. 保存中不靠“变灰”表达禁用，用顶部进度条 + 按钮内 spinner + 只读，文字对比度不降。
 *   3. 报错必须落到具体字段，不允许只在顶部飘一行字。
 */

(() => {
  const shell = document.getElementById('shell');
  if (!shell) return;

  const $ = id => document.getElementById(id);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const BACKUP_KEY = 'bakamiku-editor-backup';
  const FIELDS = ['title', 'description', 'category', 'tags', 'date', 'cover', 'badge'];
  const SPINNER = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';

  const state = {
    posts: [],
    slug: '',
    draft: true,
    dirty: false,
    busy: false,
    filter: 'all',
    query: '',
  };

  const el = {
    list: $('post-list'),
    listPanel: $('list-panel'),
    settings: $('settings-panel'),
    editorScroll: $('editor-scroll'),
    search: $('post-search'),
    title: $('title'),
    description: $('description'),
    editor: $('editor'),
    category: $('category'),
    tags: $('tags'),
    date: $('date'),
    cover: $('cover'),
    badge: $('badge'),
    preview: $('preview'),
    publish: $('publish'),
    savePost: $('save-post'),
    saveStatus: $('save-status'),
    statePill: $('state-pill'),
    topbarTitle: $('topbar-title'),
    publicLink: $('public-link'),
    publicLink2: $('public-link-2'),
    publicRow: $('public-row'),
    saveHelp: $('save-help'),
    menu: $('more-menu'),
    menuButton: $('more-btn'),
    banner: $('backup-banner'),
    dialog: $('confirm-dialog'),
  };

  const errors = {
    title: { input: el.title, slot: $('title-error') },
    body: { input: el.editor, slot: $('body-error') },
    date: { input: el.date, slot: $('date-error') },
    cover: { input: el.cover, slot: $('cover-error') },
    category: { input: el.category, slot: $('category-error') },
  };

  /* ------------------------------------------------------------------
   * 富文本编辑区
   * 屏幕上是 Word 那种所见即所得，落到 data/posts/*.md 里仍然是 Markdown，
   * 所以接口、RSS、前台渲染一行都不用改。
   * ------------------------------------------------------------------ */

  const root = el.editor;

  const rich = (() => {
    let loadToken = 0;

    const escapeText = value => String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

    const escapeMd = value => escapeText(value).replace(/([\\`*_[\]])/g, '\\$1');

    // 段落开头如果是 # > - * + 1. 这类符号，Markdown 会当成语法。
    // 只在「真正位于行首的文本节点」上做这件事：否则会把生成出来的 ** 标记也转义掉，
    // 整段加粗就会变成「\** … **」这种反斜杠加斜体的坏结果。
    // 数字列表要转义点号本身（1\.），转义数字没用。
    const escapeLineStart = text => escapeMd(text)
      .replace(/^([ \t]*)([#>+*-])/, '$1\\$2')
      .replace(/^([ \t]*)(\d+)([.)])/, '$1$2\\$3');

    const INLINE_TAGS = new Set(['STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL', 'STRIKE', 'CODE', 'A', 'IMG', 'MARK', 'SPAN', 'FONT', 'SMALL', 'SUB', 'SUP', 'BR']);

    const isBlank = node => !node.textContent.trim() && !node.querySelector('img');

    // 浏览器有时会把列表/引用塞进段落里（<p><ul>…</ul></p>），这种要当块级容器拆开
    const BLOCK_CHILD = /^(P|DIV|UL|OL|BLOCKQUOTE|PRE|FIGURE|HR|H[1-6]|SECTION|ARTICLE|TABLE)$/;

    const hasBlockChild = node => [...node.children].some(child => BLOCK_CHILD.test(child.tagName));

    function inlineOf(node) {
      let out = '';
      let atLineStart = true;

      node.childNodes.forEach(child => {
        if (child.nodeType === 3) {
          const raw = child.nodeValue.replace(/\s+/g, ' ');
          out += atLineStart ? escapeLineStart(raw) : escapeMd(raw);
          atLineStart = false;
          return;
        }
        if (child.nodeType !== 1) return;
        const tag = child.tagName;
        if (tag === 'BR') { out += '  \n'; atLineStart = true; return; }
        atLineStart = false;
        if (tag === 'STRONG' || tag === 'B') { out += `**${inlineOf(child)}**`; return; }
        if (tag === 'EM' || tag === 'I') { out += `*${inlineOf(child)}*`; return; }
        if (tag === 'U') { out += `<u>${inlineOf(child)}</u>`; return; }
        // 删除线写成 ~~…~~ 而不是 <s>：交给 Markdown 解析，别再依赖原始 HTML 过白名单
        if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') { out += `~~${inlineOf(child)}~~`; return; }
        if (tag === 'MARK') { out += `<mark>${inlineOf(child)}</mark>`; return; }
        if (tag === 'CODE') { out += '`' + child.textContent.replace(/`/g, '') + '`'; return; }
        if (tag === 'A') {
          const href = child.getAttribute('href') || '';
          const label = inlineOf(child).trim();
          out += href ? `[${label || escapeMd(href)}](${href})` : label;
          return;
        }
        if (tag === 'IMG') {
          const src = child.getAttribute('src') || '';
          const alt = child.getAttribute('alt') || '';
          if (src) out += `![${escapeMd(alt)}](${src})`;
          return;
        }
        out += inlineOf(child);
      });
      return out;
    }

    function listOf(list, depth) {
      const ordered = list.tagName === 'OL';
      const lines = [];
      let index = 1;
      [...list.children].forEach(item => {
        if (item.tagName !== 'LI') return;
        const nested = [];
        const clone = item.cloneNode(true);
        [...clone.children].forEach(child => {
          if (child.tagName === 'UL' || child.tagName === 'OL') { nested.push(child); child.remove(); }
        });
        const marker = ordered ? `${index++}. ` : '- ';
        const text = inlineOf(clone).replace(/[ ]{2}\n/g, ' ').trim();
        lines.push(`${'  '.repeat(depth)}${marker}${text}`);
        nested.forEach(child => lines.push(listOf(child, depth + 1)));
      });
      return lines.join('\n');
    }

    function blockOf(node) {
      const tag = node.tagName;

      if (/^H[1-6]$/.test(tag)) {
        const text = inlineOf(node).trim();
        return text ? `${'#'.repeat(Number(tag[1]))} ${text}\n\n` : '';
      }

      if (tag === 'UL' || tag === 'OL') return `${listOf(node, 0)}\n\n`;

      if (tag === 'BLOCKQUOTE') {
        const inner = [...node.children].map(blockOf).join('').trim();
        if (!inner) return '';
        return inner.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n') + '\n\n';
      }

      if (tag === 'PRE') {
        const code = node.querySelector('code') || node;
        const language = (code.className.match(/language-([\w-]+)/) || [])[1] || '';
        const text = code.textContent.replace(/\n+$/, '');
        return '```' + language + '\n' + text + '\n```\n\n';
      }

      if (tag === 'FIGURE') {
        const img = node.querySelector('img');
        if (!img) return `${inlineOf(node).trim()}\n\n`;
        const caption = (node.querySelector('figcaption')?.textContent || '').trim().replace(/"/g, "'");
        const title = caption ? ` "${caption}"` : '';
        return `![${escapeMd(img.getAttribute('alt') || '')}](${img.getAttribute('src') || ''}${title})\n\n`;
      }

      if (tag === 'HR') return '---\n\n';

      // 容器里还套着段落：拆开逐段处理，别把多段压成一段
      if (hasBlockChild(node)) {
        return [...node.childNodes].map(child => {
          if (child.nodeType === 1) return blockOf(child);
          const text = child.nodeValue.trim();
          return text ? `${escapeMd(text)}\n\n` : '';
        }).join('');
      }

      // 段落 / div / 其他叶子容器
      if (tag === 'P' || tag === 'DIV' || !INLINE_TAGS.has(tag)) {
        if (isBlank(node)) return '';
        const onlyImage = node.children.length === 1
          && node.children[0].tagName === 'IMG'
          && !node.textContent.trim();
        if (onlyImage) {
          const img = node.children[0];
          return `![${escapeMd(img.getAttribute('alt') || '')}](${img.getAttribute('src') || ''})\n\n`;
        }
        const text = inlineOf(node).trim();
        return text ? `${text}\n\n` : '';
      }

      // 其余（section / article / table 等）递归铺平
      return [...node.childNodes].map(child => {
        if (child.nodeType === 1) return blockOf(child);
        const text = child.nodeValue.trim();
        return text ? `${escapeMd(text)}\n\n` : '';
      }).join('');
    }

    function toMarkdown() {
      const parts = [];
      root.childNodes.forEach(node => {
        if (node.nodeType === 1) parts.push(blockOf(node));
        else if (node.nodeType === 3) {
          const text = node.nodeValue.trim();
          if (text) parts.push(`${escapeMd(text)}\n\n`);
        }
      });
      return parts.join('').replace(/\n{3,}/g, '\n\n').trim();
    }

    function syncEmpty() {
      const empty = !root.textContent.trim() && !root.querySelector('img');
      root.dataset.empty = empty ? 'true' : 'false';
    }

    async function renderMarkdown(md) {
      const res = await fetch('/api/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: md }),
      });
      if (!res.ok) throw new Error('渲染失败');
      const data = await res.json();
      return data.html || '';
    }

    async function setMarkdown(md) {
      const token = ++loadToken;
      root.innerHTML = '';
      syncEmpty();
      if (!md.trim()) return;
      root.setAttribute('contenteditable', 'false');
      try {
        const html = await renderMarkdown(md);
        if (token !== loadToken) return;
        root.innerHTML = html;
      } catch {
        if (token !== loadToken) return;
        // 渲染不出来时退回纯文本，宁可难看也别丢内容
        root.textContent = md;
      } finally {
        if (token === loadToken) {
          root.setAttribute('contenteditable', 'true');
          syncEmpty();
        }
      }
    }

    function exec(command, value = null) {
      // 选区已经在编辑区里就别再 focus，否则光标会跳到末尾
      const selection = window.getSelection();
      const inside = selection && selection.rangeCount
        && root.contains(selection.getRangeAt(0).startContainer);
      if (!inside) root.focus();
      document.execCommand(command, false, value);
    }

    function insertHtml(html) {
      root.focus();
      document.execCommand('insertHTML', false, html);
    }

    function insertCodeBlock() {
      const selection = window.getSelection();
      const picked = selection ? selection.toString() : '';

      // 找到光标所在的块级祖先，代码块插在它后面，避免 <pre> 嵌在 <p> 里
      let block = selection?.anchorNode;
      while (block && block !== root && !(block.nodeType === 1 && /^(P|DIV|H[1-6]|LI|BLOCKQUOTE|PRE)$/.test(block.tagName))) {
        block = block.parentNode;
      }
      if (!block || block === root) block = null;

      if (picked && selection.rangeCount) selection.getRangeAt(0).deleteContents();

      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = picked || '在这里写代码';
      pre.appendChild(code);
      const after = document.createElement('p');
      after.appendChild(document.createElement('br'));

      if (block?.parentNode) block.after(pre, after);
      else root.append(pre, after);

      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(code);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }

    function currentBlock() {
      return (document.queryCommandValue('formatBlock') || '').toLowerCase() || 'p';
    }

    /* ---------- 插入 / 编辑链接 ---------- */

    let linkRange = null;
    let linkTarget = null;
    let linkPicked = '';
    let linkResolve = null;

    function closestAnchor(node) {
      let element = node?.nodeType === 1 ? node : node?.parentNode || null;
      while (element && element !== root) {
        if (element.tagName === 'A') return element;
        element = element.parentNode;
      }
      return null;
    }

    function normalizeUrl(raw) {
      const value = String(raw || '').trim();
      if (!value || value === 'https://' || value === 'http://') return '';
      if (/^(https?:|mailto:|\/|#)/i.test(value)) return value;
      return `https://${value}`;
    }

    function insertLink() {
      const selection = window.getSelection();
      linkRange = selection && selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
      linkPicked = selection ? selection.toString().trim() : '';
      linkTarget = closestAnchor(linkRange?.startContainer);

      const editing = Boolean(linkTarget);
      $('insert-link-title').textContent = editing ? '编辑链接' : '插入链接';
      $('insert-link-confirm').textContent = editing ? '保存' : '插入';
      $('insert-link-text').value = editing ? linkTarget.textContent : linkPicked;
      $('insert-link-url').value = editing ? (linkTarget.getAttribute('href') || '') : 'https://';
      $('insert-link-error').textContent = '';

      const dialog = $('insert-link-dialog');
      dialog.returnValue = '';
      dialog.showModal();
      // 有文字就让人直接填地址，没有就先填文字
      requestAnimationFrame(() => {
        const textInput = $('insert-link-text');
        const urlInput = $('insert-link-url');
        (textInput.value ? urlInput : textInput).select();
      });

      return new Promise(resolve => { linkResolve = resolve; });
    }

    function applyLink() {
      const href = normalizeUrl($('insert-link-url').value);
      if (!href) return false;
      const text = $('insert-link-text').value.trim();

      if (linkTarget) {
        linkTarget.setAttribute('href', href);
        if (text && linkTarget.textContent !== text) linkTarget.textContent = text;
        linkTarget = null;
        return true;
      }

      if (linkRange) {
        root.focus();
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(linkRange);
      }

      // 选中了文字且没改文字：交给浏览器建链接，原有的加粗、斜体都保留
      if (linkPicked && text === linkPicked && linkRange && !linkRange.collapsed) {
        document.execCommand('createLink', false, href);
        return true;
      }

      const label = text || href.replace(/^(https?:\/\/|mailto:)/i, '');
      insertHtml(`<a href="${escapeText(href)}">${escapeText(label)}</a>`);
      return true;
    }

    const linkDialog = $('insert-link-dialog');
    linkDialog?.addEventListener('close', () => {
      const resolve = linkResolve;
      linkResolve = null;
      const changed = linkDialog.returnValue === 'ok' ? applyLink() : false;
      resolve?.(changed);
    });
    $('insert-link-confirm')?.addEventListener('click', () => {
      if (!normalizeUrl($('insert-link-url').value)) {
        $('insert-link-error').textContent = '请填写一个链接地址';
        $('insert-link-url').focus();
        return;
      }
      linkDialog.close('ok');
    });
    $('insert-link-cancel')?.addEventListener('click', () => linkDialog.close('cancel'));
    linkDialog?.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        $('insert-link-confirm').click();
      }
    });

    return {
      element: root,
      getMarkdown: toMarkdown,
      setMarkdown,
      syncEmpty,
      exec,
      insertHtml,
      insertCodeBlock,
      currentBlock,
      insertLink,
      getText: () => root.innerText || '',
      isEmpty: () => !toMarkdown(),
      focus: () => root.focus(),
      insertImage: (url, alt) => insertHtml(`<img src="${escapeText(url)}" alt="${escapeText(alt)}">`),
    };
  })();


  const today = () => new Date().toLocaleDateString('en-CA');
  const clock = () => new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

  /* ---------- 状态与提示 ---------- */

  function setStatus(text, kind = 'idle') {
    el.saveStatus.textContent = text;
    el.saveStatus.dataset.state = kind;
  }

  function setFieldError(name, message) {
    const entry = errors[name];
    if (!entry) return;
    entry.slot.textContent = message;
    entry.slot.dataset.state = 'error';
    entry.input?.classList.add('is-invalid');
    entry.input?.setAttribute('aria-invalid', 'true');
  }

  function clearErrors() {
    Object.values(errors).forEach(entry => {
      entry.slot.textContent = '';
      entry.slot.dataset.state = '';
      entry.input?.classList.remove('is-invalid');
      entry.input?.removeAttribute('aria-invalid');
    });
    $('category-status').textContent = '';
    $('category-status').dataset.state = '';
  }

  function focusField(name) {
    const entry = errors[name];
    if (!entry?.input) return;
    entry.input.focus({ preventScroll: false });
    entry.input.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  /* ---------- 确认对话框 ---------- */

  let confirmResolve = null;

  function askConfirm({ title, text, ok = '确定', danger = false }) {
    $('confirm-title').textContent = title;
    $('confirm-text').textContent = text;
    const okButton = $('confirm-ok');
    okButton.textContent = ok;
    okButton.className = `adm-btn ${danger ? 'adm-btn--danger' : 'adm-btn--primary'}`;
    el.dialog.returnValue = '';
    el.dialog.showModal();
    return new Promise(resolve => { confirmResolve = resolve; });
  }

  $('confirm-ok').addEventListener('click', () => el.dialog.close('ok'));
  $('confirm-cancel').addEventListener('click', () => el.dialog.close('cancel'));
  el.dialog.addEventListener('close', () => {
    const resolve = confirmResolve;
    confirmResolve = null;
    resolve?.(el.dialog.returnValue === 'ok');
  });

  /* ---------- 表单读写 ---------- */

  function readForm(action = 'save') {
    return {
      slug: state.slug,
      title: el.title.value,
      description: el.description.value,
      body: rich.getMarkdown(),
      category: el.category.value,
      tags: [...new Set(el.tags.value.split(/[,，]/).map(tag => tag.trim()).filter(Boolean))],
      date: el.date.value,
      cover: el.cover.value.trim(),
      badge: el.badge.value,
      action,
      draft: state.draft,
    };
  }

  function applyForm(post) {
    el.title.value = post?.title || '';
    el.description.value = post?.description || '';
    // 正文是异步渲染回来的，渲染完再刷字数，否则切文章后字数会停在上篇
    rich.setMarkdown(post?.body || '').then(() => updateWordCount());
    el.category.value = post?.category || '技术笔记';
    el.tags.value = post?.tags?.join(', ') || '';
    el.date.value = post?.date || today();
    el.cover.value = post?.cover || '';
    el.badge.value = post?.badge || '';
    renderCover();
    setCoverError('');
    el.topbarTitle.textContent = post?.title || '新文章';
  }

  /* ---------- 封面 ---------- */

  const cover = {
    box: $('cover-box'),
    img: $('cover-img'),
    bar: $('cover-bar'),
    pick: $('cover-pick'),
    file: $('cover-file'),
    busy: $('cover-busy'),
    address: $('cover-address'),
    toggle: $('cover-address-toggle'),
    error: $('cover-error'),
  };
  const coverEmpty = cover.box?.querySelector('.adm-cover__empty');
  const coverEmptyTitle = cover.box?.querySelector('.adm-cover__title');
  const coverEmptySub = cover.box?.querySelector('.adm-cover__sub');
  const COVER_MAX = 8 * 1024 * 1024;
  let coverBusy = false;

  function setCoverError(message) {
    if (!cover.error) return;
    cover.error.textContent = message || '';
    cover.error.dataset.state = message ? 'error' : '';
    if (message) cover.box.setAttribute('data-invalid', 'true');
    else cover.box.removeAttribute('data-invalid');
  }

  /** 把 #cover 的值同步成预览（上传、粘贴地址、切换文章都走这里） */
  function renderCover() {
    if (!cover.box) return;
    const url = el.cover.value.trim();
    cover.img.hidden = !url;
    cover.busy.hidden = !coverBusy;
    cover.bar.hidden = !url || coverBusy;
    cover.pick.disabled = coverBusy;
    cover.box.dataset.state = coverBusy ? 'busy' : url ? 'image' : 'empty';
    if (coverEmptyTitle) coverEmptyTitle.textContent = '上传封面';
    if (coverEmptySub) coverEmptySub.textContent = '拖入图片，或点击选择';
    if (url) {
      if (cover.img.getAttribute('src') !== url) cover.img.src = url;
    } else {
      cover.img.removeAttribute('src');
    }
  }

  function openCoverAddress(open = true) {
    if (!cover.address) return;
    cover.address.hidden = !open;
    cover.toggle.setAttribute('aria-expanded', String(open));
    cover.toggle.textContent = open ? '收起地址' : '图片地址';
    if (open) {
      el.cover.focus({ preventScroll: false });
      el.cover.select();
    }
  }

  /** 大图先缩到 2000px 内再传：手机直出的 5MB 照片没必要占服务器 */
  async function shrinkCover(file) {
    if (file.type === 'image/gif' || file.size <= 1.2 * 1024 * 1024) return file;
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.86));
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.webp`, { type: 'image/webp' });
    } catch {
      return file;
    }
  }

  async function uploadCover(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
      setCoverError('只支持 JPG、PNG、WebP、GIF 图片');
      return;
    }
    if (file.size > COVER_MAX) {
      setCoverError('图片不能超过 8MB');
      return;
    }
    setCoverError('');
    coverBusy = true;
    renderCover();
    setStatus('正在上传封面…', 'busy');
    try {
      const prepared = await shrinkCover(file);
      const form = new FormData();
      form.append('file', prepared);
      const res = await fetch('/api/upload', { method: 'POST', body: form });
      if (res.status === 401) { location.reload(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '上传失败');
      el.cover.value = data.url;
      markDirty();
      setStatus(`封面已上传 · ${clock()}`, 'saved');
    } catch (error) {
      setCoverError(error.message || '上传失败');
      setStatus(error.message || '上传失败', 'error');
    } finally {
      coverBusy = false;
      cover.file.value = '';
      renderCover();
    }
  }

  if (cover.box) {
    cover.img.addEventListener('error', () => {
      if (!el.cover.value.trim() || coverBusy) return;
      cover.box.dataset.state = 'error';
      cover.img.hidden = true;
      if (coverEmptyTitle) coverEmptyTitle.textContent = '封面加载失败';
      if (coverEmptySub) coverEmptySub.textContent = '点击重新上传，或粘贴地址';
      setCoverError('这个地址打不开，保存后前台会显示破图');
    });

    cover.img.addEventListener('load', () => {
      if (coverBusy) return;
      cover.box.dataset.state = el.cover.value.trim() ? 'image' : 'empty';
    });

    cover.pick.addEventListener('click', () => cover.file.click());
    $('cover-replace').addEventListener('click', () => cover.file.click());
    $('cover-library')?.addEventListener('click', () => {
      if (!window.AdminMedia) {
        setStatus('媒体库没加载出来，刷新页面再试', 'error');
        return;
      }
      window.AdminMedia.open({
        current: el.cover.value.trim(),
        hint: '点一张图作为文章封面。上传过的都在这里，不用重复传。',
        onPick(url) {
          el.cover.value = url;
          markDirty();
          setCoverError('');
          renderCover();
          setStatus(`封面已选择 · ${clock()}`, 'saved');
        }
      });
    });
    $('cover-remove').addEventListener('click', () => {
      el.cover.value = '';
      setCoverError('');
      renderCover();
      markDirty();
    });

    cover.file.addEventListener('change', event => {
      uploadCover(event.target.files?.[0]);
    });

    cover.toggle.addEventListener('click', () => {
      openCoverAddress(cover.address.hidden);
    });

    let coverPreviewTimer;
    el.cover.addEventListener('input', () => {
      setCoverError('');
      clearTimeout(coverPreviewTimer);
      coverPreviewTimer = setTimeout(renderCover, 350);
    });

    ['dragenter', 'dragover'].forEach(type => {
      cover.box.addEventListener(type, event => {
        event.preventDefault();
        if (!coverBusy) cover.box.classList.add('is-drag');
      });
    });
    ['dragleave', 'dragend'].forEach(type => {
      cover.box.addEventListener(type, event => {
        if (event.target === cover.box || !cover.box.contains(event.relatedTarget)) {
          cover.box.classList.remove('is-drag');
        }
      });
    });
    cover.box.addEventListener('drop', event => {
      event.preventDefault();
      cover.box.classList.remove('is-drag');
      if (coverBusy) return;
      const file = event.dataTransfer?.files?.[0];
      if (file) uploadCover(file);
    });

    renderCover();
  }

  /* ---------- 动作区同步（草稿 / 已发布 两套形态） ---------- */

  function syncActions() {
    const published = !state.draft && Boolean(state.slug);

    el.statePill.dataset.state = published ? 'published' : 'draft';
    el.statePill.textContent = published ? '已发布' : '草稿';

    if (published) {
      el.publish.hidden = true;
      el.savePost.className = 'adm-btn adm-btn--primary';
      el.savePost.textContent = '更新文章';
      el.savePost.title = '直接更新线上内容，发布时间与排序不变';
      el.publicLink.hidden = false;
      el.publicLink.href = `/posts/${state.slug}`;
      el.publicLink2.href = `/posts/${state.slug}`;
      el.publicRow.hidden = false;
      el.saveHelp.textContent = '这是已发布文章：保存会直接更新线上内容，发布时间和排序不变。';
    } else {
      el.publish.hidden = false;
      el.publish.className = 'adm-btn adm-btn--primary';
      el.publish.textContent = '发布';
      el.publish.title = '公开这篇文章';
      el.savePost.className = 'adm-btn adm-btn--ghost';
      el.savePost.textContent = '存草稿';
      el.savePost.title = '只保存在草稿里，不公开';
      el.publicLink.hidden = true;
      el.publicRow.hidden = true;
      el.saveHelp.textContent = '存草稿不会公开；点发布后文章才会出现在前台。';
    }

    const hasPost = Boolean(state.slug);
    ['delete-post', 'delete-post-2'].forEach(id => { $(id).disabled = !hasPost || state.busy; });
  }

  /* ---------- 列表 ---------- */

  function visiblePosts() {
    const query = state.query.trim().toLowerCase();
    return state.posts.filter(post => {
      if (state.filter === 'draft' && !post.draft) return false;
      if (state.filter === 'published' && post.draft) return false;
      if (!query) return true;
      return `${post.title} ${post.category} ${post.tags.join(' ')}`.toLowerCase().includes(query);
    });
  }

  function renderList() {
    const draftCount = state.posts.filter(post => post.draft).length;
    $('count-all').textContent = state.posts.length;
    $('count-draft').textContent = draftCount;
    $('count-published').textContent = state.posts.length - draftCount;
    $('post-count').textContent = state.posts.length;

    const items = visiblePosts();
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'adm-list-empty';
      empty.textContent = state.posts.length
        ? '没有匹配的文章，换个关键词或筛选试试'
        : '还没有文章。点右上角的 + 写第一篇。';
      el.list.replaceChildren(empty);
      return;
    }

    el.list.replaceChildren(...items.map(post => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `adm-item${post.slug === state.slug ? ' is-active' : ''}${post.draft ? ' is-draft' : ''}`;

      const title = document.createElement('span');
      title.className = 'adm-item-title';
      title.textContent = post.title || '（无标题）';

      const meta = document.createElement('span');
      meta.className = 'adm-item-meta';
      const dot = document.createElement('i');
      dot.className = 'adm-dot';
      dot.dataset.state = post.draft ? 'draft' : 'published';
      const label = document.createElement('span');
      label.textContent = post.draft ? '草稿' : '已发布';
      const rest = document.createElement('span');
      rest.textContent = `· ${post.category} · ${post.date}`;
      meta.append(dot, label, rest);

      button.append(title, meta);
      button.addEventListener('click', () => switchPost(post));
      return button;
    }));
  }

  async function refresh() {
    const res = await fetch('/api/posts');
    if (res.status === 401) { location.reload(); return; }
    if (!res.ok) { setStatus('列表加载失败，请刷新页面', 'error'); return; }
    const data = await res.json();
    state.posts = data.posts || [];
    renderList();
  }

  /* ---------- 载入一篇文章 ---------- */

  function loadPost(post, keepDirty = false) {
    clearTimeout(autosaveTimer);
    state.slug = post?.slug || '';
    state.draft = post ? post.draft !== false : true;
    if (revisionsButton) revisionsButton.disabled = !state.slug;
    applyForm(post);
    clearErrors();
    el.editorScroll.scrollTop = 0;

    if (!keepDirty) {
      state.dirty = false;
      // 右侧状态只表达「和服务器是否一致」，文章生命周期由左侧胶囊负责，不要重复写「已发布」
      setStatus(post ? '已同步' : '准备就绪', post ? 'saved' : 'idle');
      try { localStorage.removeItem(BACKUP_KEY); } catch {}
    }

    syncActions();
    renderList();
    setDrawer('settings', false);
    setDrawer('list', false);
    setView('write');
  }

  async function switchPost(post) {
    if (post.slug === state.slug) { setView('write'); return; }
    if (state.dirty) {
      const ok = await askConfirm({
        title: '切换文章？',
        text: '当前修改还没保存，切换后会丢失。',
        ok: '仍然切换',
        danger: true,
      });
      if (!ok) return;
    }
    loadPost(post);
  }

  /* ---------- 保存 / 发布 ---------- */

  let autosaveTimer;

  function markDirty() {
    if (state.busy) return;
    state.dirty = true;
    el.topbarTitle.textContent = el.title.value || '新文章';
    setStatus('未保存', 'pending');
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      if (!state.dirty) return;
      try {
        localStorage.setItem(BACKUP_KEY, JSON.stringify(readForm('save')));
        if (!state.busy) setStatus('已在本机暂存', 'pending');
      } catch {}
    }, 700);
  }

  function setBusy(on) {
    state.busy = on;
    shell.classList.toggle('is-busy', on);
    [el.editorScroll, el.settings, el.listPanel].forEach(node => { if (node) node.inert = on; });
    syncActions();
  }

  function validate() {
    clearErrors();
    if (!el.title.value.trim()) {
      setFieldError('title', '标题不能为空');
      focusField('title');
      return false;
    }
    if (rich.isEmpty()) {
      setFieldError('body', '正文不能为空');
      focusField('body');
      return false;
    }    const date = el.date.value.trim();
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setFieldError('date', '日期格式应为 YYYY-MM-DD');
      focusField('date');
      return false;
    }
    const cover = el.cover.value.trim();
    if (cover && !/^\/(uploads|images)\/\S*$/.test(cover)) {
      setFieldError('cover', '封面地址需以 /uploads/ 或 /images/ 开头，否则不会保存');
      openCoverAddress(true);
      focusField('cover');
      return false;
    }
    return true;
  }

  /** 把后端返回的整句错误拆回具体字段，避免只在顶部飘一行字 */
  function handleServerError(message) {
    if (/标题和正文不能为空/.test(message)) {
      if (!el.title.value.trim()) { setFieldError('title', '标题不能为空'); focusField('title'); return; }
      if (rich.isEmpty()) { setFieldError('body', '正文不能为空'); focusField('body'); return; }
    }
    if (/日期格式/.test(message)) { setFieldError('date', message); focusField('date'); return; }
    if (/大类/.test(message)) { setFieldError('category', message); focusField('category'); return; }
    setStatus(message, 'error');
  }

  async function save(action) {
    if (state.busy) return;
    if (!validate()) { setStatus('请先补全标红的字段', 'error'); return; }

    const button = action === 'publish' ? el.publish : el.savePost;
    setBusy(true);
    button.dataset.busy = 'true';
    button.innerHTML = `<span class="adm-spin">${SPINNER}</span>${action === 'publish' ? '发布中…' : '保存中…'}`;
    setStatus(action === 'publish' ? '正在发布…' : '正在保存…', 'busy');
    clearTimeout(autosaveTimer);

    try {
      const res = await fetch('/api/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(readForm(action)),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '保存失败');
      state.dirty = false;
      try { localStorage.removeItem(BACKUP_KEY); } catch {}
      await refresh();
      loadPost(data.post);
      setStatus(`${action === 'publish' ? '已发布' : '已保存'} · ${clock()}`, 'saved');
      setView('write');
    } catch (error) {
      handleServerError(error.message || '保存失败');
      setStatus('保存失败 · 未写入', 'error');
    } finally {
      button.innerHTML = '';
      delete button.dataset.busy;
      setBusy(false);
    }
  }

  /* ---------- 删除 ---------- */

  async function removePost() {
    if (!state.slug) return;
    const ok = await askConfirm({
      title: '删除这篇文章？',
      text: `《${el.title.value || '无标题'}》会被永久删除，无法撤销。`,
      ok: '永久删除',
      danger: true,
    });
    if (!ok) return;
    setStatus('删除中…', 'busy');
    const res = await fetch(`/api/posts/${state.slug}`, { method: 'DELETE' });
    if (!res.ok) { setStatus('删除失败', 'error'); return; }
    await refresh();
    loadPost(null);
    setStatus('文章已删除', 'saved');
  }

  /* ---------- 新建 ---------- */

  async function newPost() {
    if (state.dirty) {
      const ok = await askConfirm({
        title: '新建文章？',
        text: '当前修改还没保存，新建后会丢失。',
        ok: '仍然新建',
        danger: true,
      });
      if (!ok) return;
    }
    loadPost(null);
    el.title.focus();
  }

  /* ---------- 格式工具条 ---------- */

  const ribbonButtons = $$('.adm-ribbon .adm-tool-btn');
  const styleSelect = $('block-style');

  function afterEdit() {
    rich.syncEmpty();
    markDirty();
    updateWordCount();
    syncRibbon();
  }

  // 光标落在加粗/列表里时把按钮点亮，跟 Word 一致
  function syncRibbon() {
    ribbonButtons.forEach(button => {
      const cmd = button.dataset.cmd;
      let active = false;
      try {
        if (cmd === 'bold') active = document.queryCommandState('bold');
        else if (cmd === 'italic') active = document.queryCommandState('italic');
        else if (cmd === 'underline') active = document.queryCommandState('underline');
        else if (cmd === 'strike') active = document.queryCommandState('strikeThrough');
        else if (cmd === 'ul') active = document.queryCommandState('insertUnorderedList');
        else if (cmd === 'ol') active = document.queryCommandState('insertOrderedList');
        else if (cmd === 'quote') active = rich.currentBlock() === 'blockquote';
      } catch { active = false; }
      button.classList.toggle('is-active', Boolean(active));
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const block = rich.currentBlock();
    if (styleSelect) styleSelect.value = block === 'h2' || block === 'h3' ? block : 'p';
  }

  function runCommand(cmd) {
    if (cmd === 'bold') rich.exec('bold');
    else if (cmd === 'italic') rich.exec('italic');
    else if (cmd === 'underline') rich.exec('underline');
    else if (cmd === 'strike') rich.exec('strikeThrough');
    else if (cmd === 'ul') rich.exec('insertUnorderedList');
    else if (cmd === 'ol') rich.exec('insertOrderedList');
    else if (cmd === 'quote') rich.exec('formatBlock', rich.currentBlock() === 'blockquote' ? '<p>' : '<blockquote>');
    else if (cmd === 'code') rich.insertCodeBlock();
    else if (cmd === 'hr') rich.exec('insertHorizontalRule');
    else if (cmd === 'link') {
      // 链接要用户先填文字和地址，确认后再统一收尾
      rich.insertLink().then(changed => { if (changed) afterEdit(); });
      return;
    }
    afterEdit();
  }

  ribbonButtons.forEach(button => {
    // 按下时不让工具栏抢走选区，否则格式会应用到错误的位置
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => runCommand(button.dataset.cmd));
  });

  let savedRange = null;
  document.addEventListener('selectionchange', () => {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    const start = selection.getRangeAt(0).startContainer;
    const host = start.nodeType === 1 ? start : start.parentNode;
    if (!rich.element.contains(host)) return;
    savedRange = selection.getRangeAt(0).cloneRange();
    syncRibbon();
  });

  // 点下拉的那一刻先把选区存下来：原生 select 一拿到焦点，编辑区的选区就没了
  styleSelect?.addEventListener('mousedown', () => {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    const host = selection.getRangeAt(0).startContainer;
    if (root.contains(host)) savedRange = selection.getRangeAt(0).cloneRange();
  });

  // 左边的段落图标不在 select 的盒子里，点它也要能打开下拉
  styleSelect?.closest('.adm-style')?.addEventListener('pointerdown', event => {
    if (!styleSelect || event.target === styleSelect) return;
    event.preventDefault();
    const selection = window.getSelection();
    if (selection?.rangeCount) {
      const host = selection.getRangeAt(0).startContainer;
      if (root.contains(host)) savedRange = selection.getRangeAt(0).cloneRange();
    }
    styleSelect.focus();
    try {
      styleSelect.showPicker?.();
    } catch {
      /* 旧浏览器没有 showPicker，聚焦后按方向键也能选 */
    }
  });

  styleSelect?.addEventListener('change', () => {
    if (savedRange) {
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(savedRange);
    }
    rich.exec('formatBlock', `<${styleSelect.value}>`);
    afterEdit();
  });

  $('insert-image').addEventListener('click', () => $('image-file').click());

  $('image-file').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    setStatus('正在上传图片…', 'busy');
    const form = new FormData();
    form.append('file', file);
    try {
      const res = await fetch('/api/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '上传失败');
      rich.insertImage(data.url, file.name);
      afterEdit();
      setStatus(`图片已插入 · ${clock()}`, 'saved');
    } catch (error) {
      setStatus(error.message || '上传失败', 'error');
    } finally {
      event.target.value = '';
    }
  });

  // 从别处粘贴时统一成纯文本段落，避免带进一堆 Word 的样式标签
  rich.element.addEventListener('paste', event => {
    const text = event.clipboardData?.getData('text/plain') || '';
    event.preventDefault();
    if (!text.trim()) return;
    const html = text
      .split(/\n{2,}/)
      .map(part => {
        const lines = part.split('\n').map(line => line.trim()).filter(Boolean);
        if (!lines.length) return '';
        const safe = lines.map(line => line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
        return `<p>${safe.join('<br>')}</p>`;
      })
      .join('');
    rich.insertHtml(html);
    afterEdit();
  });

  rich.element.addEventListener('input', afterEdit);
  rich.element.addEventListener('keyup', syncRibbon);
  rich.element.addEventListener('mouseup', syncRibbon);
  rich.element.addEventListener('blur', () => {
    if (rich.isEmpty()) rich.syncEmpty();
  });

  /* ---------- 预览 ---------- */

  async function switchTab(view) {
    const preview = view === 'preview';
    $$('.adm-tab').forEach(tab => {
      const active = tab.dataset.view === view;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', String(active));
    });
    el.editor.hidden = preview;
    el.preview.hidden = !preview;
    shell.classList.toggle('is-preview', preview);
    if (!preview) return;

    el.preview.innerHTML = '<p class="adm-hint">正在渲染…</p>';
    try {
      const res = await fetch('/api/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: rich.getMarkdown() }),
      });
      const data = await res.json();
      el.preview.innerHTML = data.html || '<p class="adm-hint">预览暂不可用</p>';
    } catch {
      el.preview.innerHTML = '<p class="adm-hint">预览渲染失败，请稍后重试</p>';
    }
  }

  $$('.adm-tab').forEach(tab => tab.addEventListener('click', () => switchTab(tab.dataset.view)));

  /* ---------- 抽屉与视图 ---------- */

  const isMobile = () => window.matchMedia('(max-width: 767px)').matches;
  const isNarrow = () => window.matchMedia('(max-width: 1279px)').matches;

  function setDrawer(name, open) {
    shell.dataset[name] = open ? 'open' : 'closed';
    if (name === 'settings') $('settings-toggle').setAttribute('aria-expanded', String(open));
  }

  function setView(view) {
    shell.dataset.view = view;
    $$('.adm-tabbar button').forEach(button => button.classList.toggle('is-active', button.dataset.view === view));
    // 离开写作视图时退出预览态，否则设置/列表会被 is-preview 一起隐藏
    if (view !== 'write' && shell.classList.contains('is-preview')) {
      shell.classList.remove('is-preview');
      el.editor.hidden = false;
      el.preview.hidden = true;
      $$('.adm-tab').forEach(tab => {
        const active = tab.dataset.view === 'edit';
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
      });
    }
  }

  $('list-toggle').addEventListener('click', () => {
    if (isMobile()) { setView('list'); return; }
    setDrawer('list', shell.dataset.list !== 'open');
  });

  $('settings-toggle').addEventListener('click', () => {
    if (isMobile()) { setView('settings'); return; }
    setDrawer('settings', shell.dataset.settings !== 'open');
  });

  $('settings-close').addEventListener('click', () => {
    if (isMobile()) { setView('write'); return; }
    setDrawer('settings', false);
  });
  $('scrim').addEventListener('click', () => { setDrawer('settings', false); setDrawer('list', false); });

  $$('.adm-tabbar button').forEach(button => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });

  window.addEventListener('resize', () => {
    if (!isNarrow()) setDrawer('settings', false);
    setDrawer('list', false);
  });

  /* ---------- 更多菜单 ---------- */

  function closeMenu() {
    el.menu.hidden = true;
    el.menuButton.setAttribute('aria-expanded', 'false');
  }

  el.menuButton.addEventListener('click', event => {
    event.stopPropagation();
    const open = el.menu.hidden;
    el.menu.hidden = !open;
    el.menuButton.setAttribute('aria-expanded', String(open));
  });

  document.addEventListener('click', event => {
    if (!el.menu.hidden && !el.menu.contains(event.target)) closeMenu();
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMenu();
  });

  /* ---------- 大类 ---------- */

  async function addCategory() {
    const input = $('new-category');
    const button = $('create-category');
    const status = $('category-status');
    if (button.disabled) return;
    status.dataset.state = '';
    if (!input.value.trim()) {
      status.textContent = '请输入大类名称';
      status.dataset.state = 'error';
      input.focus();
      return;
    }
    button.disabled = true;
    status.textContent = '添加中…';
    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: input.value }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '添加失败');
      if (![...el.category.options].some(option => option.value === data.category)) {
        el.category.add(new Option(data.category, data.category));
      }
      el.category.value = data.category;
      el.category.dispatchEvent(new Event('input', { bubbles: true }));
      input.value = '';
      status.textContent = `已添加并选中「${data.category}」`;
      status.dataset.state = 'ok';
      markDirty();
    } catch (error) {
      status.textContent = error.message || '添加失败';
      status.dataset.state = 'error';
    } finally {
      button.disabled = false;
    }
  }

  $('create-category').addEventListener('click', addCategory);
  $('new-category').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); addCategory(); }
  });

  /* ---------- 绑定 ---------- */

  FIELDS.forEach(id => $(id).addEventListener('input', markDirty));

  // 字数统计：正文 + 摘要实时统计，估算阅读时长
  const wordCountEl = $('word-count');
  const readTimeEl = $('read-time');
  const countWords = (text) => {
    const stripped = text.replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_~`\-\[\]()!]/g, ' ');
    const cjk = (stripped.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
    const latin = (stripped.match(/[a-zA-Z0-9]+/g) || []).length;
    return cjk + latin;
  };
  const updateWordCount = () => {
    if (!wordCountEl || !readTimeEl) return;
    const words = countWords(rich.getText());
    wordCountEl.textContent = `${words.toLocaleString('zh-CN')} 字`;
    const minutes = Math.max(1, Math.ceil(words / 400));
    readTimeEl.textContent = `约 ${minutes} 分钟阅读`;
  };
  updateWordCount();

  $('save-post').addEventListener('click', () => save('save'));
  el.publish.addEventListener('click', () => save('publish'));
  $('new-post').addEventListener('click', () => { closeMenu(); newPost(); });
  $('new-post-2').addEventListener('click', newPost);
  $('delete-post').addEventListener('click', () => { closeMenu(); removePost(); });
  $('delete-post-2').addEventListener('click', removePost);

  const logout = async () => {
    await fetch('/api/logout', { method: 'POST' });
    location.reload();
  };
  $('logout').addEventListener('click', logout);
  $('logout-2').addEventListener('click', () => { closeMenu(); logout(); });

  el.search.addEventListener('input', () => {
    state.query = el.search.value;
    renderList();
  });

  $$('.adm-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      state.filter = chip.dataset.filter;
      $$('.adm-chip').forEach(other => other.classList.toggle('is-active', other === chip));
      renderList();
    });
  });

  document.addEventListener('keydown', event => {
    // 加粗 / 斜体 / 下划线由浏览器在可编辑区里原生处理，这里只管保存
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key.toLowerCase() === 's') {
      event.preventDefault();
      save('save');
    }
  });

  window.addEventListener('beforeunload', event => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });

  /* ---------- 历史版本 ---------- */

  const revisionDialog = $('revision-dialog');
  const revisionList = $('revision-list');
  const revisionEmpty = $('revision-empty');
  const revisionsButton = $('revisions-open');
  let revisionSlug = '';

  function revisionTime(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function renderRevisions(items) {
    revisionList.innerHTML = items.map(item => `<div class="adm-revision-row" data-name="${item.name}">
      <div class="adm-revision-when"><b>${revisionTime(item.at)}</b><span>${(item.size / 1024).toFixed(1)} KB</span></div>
      ${item.deleted ? '<span class="adm-revision-tag">删除前</span>' : ''}
      <button class="adm-btn adm-btn--sm" type="button" data-restore>恢复</button>
    </div>`).join('');
    revisionEmpty.hidden = items.length > 0;
  }

  async function openRevisions() {
    if (!state.slug) {
      setStatus('先保存一次文章，才会有历史版本', 'error');
      return;
    }
    revisionSlug = state.slug;
    revisionList.innerHTML = '<p class="adm-revision-empty">正在加载…</p>';
    revisionEmpty.hidden = true;
    revisionDialog.showModal();
    try {
      const res = await fetch(`/api/revisions?slug=${encodeURIComponent(revisionSlug)}`);
      if (res.status === 401) { location.reload(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '读取失败');
      renderRevisions(Array.isArray(data.revisions) ? data.revisions : []);
    } catch (error) {
      revisionList.innerHTML = '';
      revisionEmpty.hidden = false;
      revisionEmpty.textContent = error.message || '读取历史版本失败';
    }
  }

  revisionsButton?.addEventListener('click', openRevisions);
  $('revision-close')?.addEventListener('click', () => revisionDialog.close());
  revisionDialog?.addEventListener('click', event => {
    if (event.target === revisionDialog) revisionDialog.close();
  });

  revisionList?.addEventListener('click', async event => {
    const button = event.target.closest('[data-restore]');
    if (!button) return;
    const row = button.closest('.adm-revision-row');
    const name = row?.dataset.name || '';
    if (!name) return;
    const ok = await askConfirm({
      title: '恢复这个版本？',
      text: '当前内容会先存成一份新的历史版本，然后被这个版本替换。',
      ok: '恢复',
    });
    if (!ok) return;
    button.disabled = true;
    try {
      const res = await fetch('/api/revisions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: revisionSlug, name }),
      });
      if (res.status === 401) { location.reload(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '恢复失败');
      revisionDialog.close();
      await refresh();
      loadPost(state.posts.find(post => post.slug === revisionSlug) || null);
      setStatus('已恢复历史版本 · 记得检查一遍', 'saved');
    } catch (error) {
      button.disabled = false;
      setStatus(error.message || '恢复失败', 'error');
    }
  });

  /* ---------- 本机暂存恢复 ---------- */

  function checkBackup() {
    let raw = null;
    try { raw = localStorage.getItem(BACKUP_KEY); } catch {}
    if (!raw) return;
    el.banner.hidden = false;

    $('backup-restore').addEventListener('click', () => {
      try {
        const post = JSON.parse(raw);
        state.slug = post.slug || '';
        state.draft = post.draft !== false;
        applyForm(post);
        state.dirty = true;
        syncActions();
        renderList();
        setStatus('已恢复本机暂存 · 未保存', 'pending');
      } catch {
        try { localStorage.removeItem(BACKUP_KEY); } catch {}
        setStatus('暂存内容已损坏，已清除', 'error');
      }
      el.banner.hidden = true;
    });

    $('backup-discard').addEventListener('click', () => {
      try { localStorage.removeItem(BACKUP_KEY); } catch {}
      el.banner.hidden = true;
      setStatus('已丢弃暂存内容', 'idle');
    });
  }

  /* ---------- 启动 ---------- */

  (async function init() {
    loadPost(null);
    await refresh();
    renderList();
    checkBackup();
  })();
})();
