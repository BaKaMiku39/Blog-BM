/*
 * 媒体库：列出 /uploads 里的图片，点一张回填到调用方的输入框。
 * 各模块通过 window.AdminMedia.open({ current, onPick }) 打开。
 */

(() => {
  const dialog = document.getElementById('media-dialog');
  if (!dialog) return;

  const grid = document.getElementById('media-grid');
  const empty = document.getElementById('media-empty');
  const count = document.getElementById('media-count');
  const hint = document.getElementById('media-hint');
  const closeButton = document.getElementById('media-close');

  let onPick = null;
  let currentUrl = '';
  /** 打开过一次就缓存，删图时局部更新，不重复请求 */
  let cached = null;

  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function sizeText(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  function dateText(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
  }

  function updateCount() {
    if (!cached) return;
    const countText = cached.total > cached.items.length ? `${cached.items.length} / ${cached.total} 张` : `${cached.items.length} 张`;
    const bytes = cached.items.reduce((sum, item) => sum + item.size, 0);
    count.textContent = cached.items.length ? `${countText} · ${sizeText(bytes)}` : '';
  }

  function itemHtml(item) {
    const active = currentUrl && item.url === currentUrl ? ' is-current' : '';
    return `<figure class="adm-media-item${active}" data-url="${esc(item.url)}" data-name="${esc(item.name)}">
      <button class="adm-media-pick" type="button" data-pick aria-label="使用这张图">
        <img src="${esc(item.thumb)}" alt="" loading="lazy" data-fallback="${esc(item.url)}" />
      </button>
      <figcaption class="adm-media-meta">
        <span class="adm-media-size" title="${esc(item.name)}">${dateText(item.at)} · ${sizeText(item.size)}</span>
        <button class="adm-media-del" type="button" data-del>删除</button>
      </figcaption>
    </figure>`;
  }

  function render() {
    if (!cached) return;
    grid.innerHTML = cached.items.map(itemHtml).join('');
    empty.hidden = cached.items.length > 0;
    updateCount();
  }

  async function load() {
    grid.setAttribute('aria-busy', 'true');
    try {
      const res = await fetch('/api/media');
      if (res.status === 401) { location.reload(); return; }
      cached = await res.json().catch(() => ({ items: [], total: 0 }));
      if (!Array.isArray(cached.items)) cached = { items: [], total: 0 };
      render();
    } catch {
      cached = { items: [], total: 0 };
      render();
    } finally {
      grid.setAttribute('aria-busy', 'false');
    }
  }

  async function remove(item) {
    if (!item) return;
    const name = item.dataset.name;
    if (!window.confirm(`删除这张图？\n${name}\n\n删了就找不回来，页面里用到它的地方会变成裂图。`)) return;
    try {
      const res = await fetch('/api/media', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (res.status === 401) { location.reload(); return; }
      if (!res.ok) throw new Error('删除失败');
      const url = item.dataset.url;
      cached.items = cached.items.filter(entry => entry.url !== url);
      cached.total = Math.max(0, cached.total - 1);
      item.remove();
      empty.hidden = cached.items.length > 0;
      updateCount();
      if (currentUrl === url) currentUrl = '';
    } catch (error) {
      window.alert(error.message || '删除失败');
    }
  }

  grid.addEventListener('click', event => {
    const del = event.target.closest('[data-del]');
    if (del) {
      remove(del.closest('.adm-media-item'));
      return;
    }
    const button = event.target.closest('[data-pick]');
    if (!button) return;
    const figure = button.closest('.adm-media-item');
    const url = figure?.dataset.url || '';
    if (!url) return;
    dialog.close();
    if (onPick) onPick(url);
  });

  // 缩略图丢了就退回原图，别在库里显示裂图
  grid.addEventListener('error', event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    const fallback = img.dataset.fallback;
    if (fallback && img.src !== fallback) img.src = fallback;
  }, true);

  closeButton?.addEventListener('click', () => dialog.close());

  function open(options = {}) {
    onPick = typeof options.onPick === 'function' ? options.onPick : null;
    currentUrl = options.current || '';
    if (hint) hint.textContent = options.hint || '点一张图，填到刚才那个图片位。上传过的东西都在这里，不用重复传。';
    if (!dialog.open) dialog.showModal();
    if (cached) render();
    else load();
  }

  window.AdminMedia = { open, close: () => dialog.close(), refresh: load };
})();
