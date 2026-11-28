/*
 * 友链管理交互。
 * 依赖 admin.astro 的 #shell[data-module="links"] 与一组 link-* DOM id。
 * 列表、筛选与批量操作全部在客户端完成；保存、删除、排序和检测走 /api/links/*。
 */

(() => {
  const shell = document.getElementById('shell');
  if (!shell || shell.dataset.module !== 'links') return;

  const $ = id => document.getElementById(id);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const SPINNER = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';

  const state = {
    links: [],
    selected: new Set(),
    selectedId: '',
    query: '',
    status: 'all',
    group: 'all',
    busy: false,
    dirty: false,
    dragOverId: ''
  };

  const el = {
    status: $('links-status'),
    count: $('links-count'),
    search: $('link-search'),
    statusFilter: $('link-status-filter'),
    groupFilter: $('link-group-filter'),
    checkAll: $('link-check-all'),
    checkError: $('link-check-error'),
    checkEvery: $('link-check-every'),
    exportBtn: $('link-export'),
    importBtn: $('link-import'),
    importFile: $('link-import-file'),
    searchClear: $('link-search-clear'),
    bulkbar: $('link-bulkbar'),
    selectedCount: $('link-selected-count'),
    bulkGroup: $('link-bulk-group'),
    selectAll: $('link-select-all'),
    list: $('link-list'),
    tableCount: $('link-table-count'),
    inspector: $('link-inspector'),
    inspectorTitle: $('link-editor-title'),
    inspectorSubtitle: $('link-editor-subtitle'),
    id: $('link-id'),
    name: $('link-name'),
    url: $('link-url'),
    avatar: $('link-avatar'),
    preview: $('link-preview'),
    group: $('link-group'),
    tags: $('link-tags'),
    description: $('link-description'),
    order: $('link-order'),
    active: $('link-active'),
    nofollow: $('link-nofollow'),
    healthText: $('link-health-text'),
    checkOne: $('link-check-one'),
    save: $('link-save'),
    cancel: $('link-cancel'),
    delete: $('link-delete'),
    new: $('link-new'),
    close: $('link-inspector-close'),
    avatarUpload: $('link-avatar-upload'),
    avatarFile: $('link-avatar-file'),
    avatarPreview: $('link-avatar-preview'),
    previewUpload: $('link-preview-upload'),
    previewFile: $('link-preview-file'),
    previewBox: $('link-preview-preview'),
    moveUp: $('link-move-up'),
    moveDown: $('link-move-down')
  };

  const fields = {
    name: { input: el.name, slot: $('link-name-error') },
    url: { input: el.url, slot: $('link-url-error') },
    avatar: { input: el.avatar, slot: $('link-avatar-error') },
    preview: { input: el.preview, slot: $('link-preview-error') }
  };

  const clock = () => new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const healthLabel = link => link.health === 'ok' ? '访问正常' : link.health === 'error' ? '访问异常' : '未检测';

  function setStatus(text, kind = 'idle') {
    el.status.textContent = text;
    el.status.dataset.state = kind;
  }

  function setFieldError(name, message) {
    const field = fields[name];
    if (!field) return;
    field.slot.textContent = message;
    field.slot.dataset.state = message ? 'error' : '';
    field.input.classList.toggle('is-invalid', Boolean(message));
    field.input.setAttribute('aria-invalid', message ? 'true' : 'false');
  }

  function clearErrors() {
    Object.keys(fields).forEach(name => setFieldError(name, ''));
  }

  function focusError(name) {
    const input = fields[name]?.input;
    input?.focus();
    input?.select?.();
  }

  /* ---------- 确认对话框（复用页面级 #confirm-dialog） ---------- */

  let confirmResolve = null;
  const dialog = $('confirm-dialog');

  function askConfirm({ title, text, ok = '确定', danger = false }) {
    if (!dialog) return Promise.resolve(window.confirm(text));
    $('confirm-title').textContent = title;
    $('confirm-text').textContent = text;
    const okButton = $('confirm-ok');
    okButton.textContent = ok;
    okButton.className = `adm-btn ${danger ? 'adm-btn--danger' : 'adm-btn--primary'}`;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise(resolve => { confirmResolve = resolve; });
  }

  $('confirm-ok')?.addEventListener('click', () => dialog?.close('ok'));
  $('confirm-cancel')?.addEventListener('click', () => dialog?.close('cancel'));
  dialog?.addEventListener('close', () => {
    const resolve = confirmResolve;
    confirmResolve = null;
    resolve?.(dialog.returnValue === 'ok');
  });

  /* ---------- 数据与渲染 ---------- */

  function visibleLinks() {
    const query = state.query.trim().toLowerCase();
    return state.links.filter(link => {
      if (state.status === 'live' && !link.active) return false;
      if (state.status === 'hidden' && link.active) return false;
      if (state.status === 'error' && link.health !== 'error') return false;
      if (state.group !== 'all' && link.group !== state.group) return false;
      if (!query) return true;
      return `${link.name} ${link.url} ${link.group} ${link.description} ${(link.tags || []).join(' ')}`.toLowerCase().includes(query);
    });
  }

  function updateCounts() {
    const all = state.links.length;
    const live = state.links.filter(link => link.active).length;
    const error = state.links.filter(link => link.health === 'error').length;
    $('link-count-all').textContent = all;
    $('link-count-live').textContent = live;
    $('link-count-hidden').textContent = all - live;
    $('link-count-error').textContent = error;
    el.count.textContent = `${all} 条友链`;

    const groups = [...new Set(state.links.map(link => link.group))];
    const current = el.groupFilter.value;
    el.groupFilter.replaceChildren(new Option('全部分组', 'all'), ...groups.map(group => new Option(group, group)));
    el.groupFilter.value = groups.includes(current) ? current : 'all';
    state.group = el.groupFilter.value;
    syncStatActive();
  }

  function syncStatActive() {
    $$('.adm-link-stat').forEach(stat => {
      stat.classList.toggle('is-active', stat.dataset.filter === state.status);
      stat.setAttribute('aria-current', stat.dataset.filter === state.status ? 'true' : 'false');
    });
  }

  function renderBulk() {
    const visible = new Set(visibleLinks().map(link => link.id));
    state.selected.forEach(id => { if (!state.links.some(link => link.id === id)) state.selected.delete(id); });
    const count = state.selected.size;
    el.bulkbar.hidden = count === 0;
    el.selectedCount.textContent = `已选择 ${count} 项`;
    el.selectAll.checked = count > 0 && visible.size > 0 && [...visible].every(id => state.selected.has(id));
    el.selectAll.indeterminate = count > 0 && !el.selectAll.checked;
  }

  function makeCell(className, content) {
    const cell = document.createElement('span');
    cell.className = `adm-link-cell ${className}`;
    cell.setAttribute('role', 'cell');
    if (typeof content === 'string') cell.textContent = content;
    else if (content) cell.append(content);
    return cell;
  }

  function makeEditButton(text, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'adm-link-action';
    button.dataset.action = action;
    button.textContent = text;
    return button;
  }

  function makeLinkRow(link) {
    const row = document.createElement('div');
    row.className = 'adm-link-row';
    row.dataset.id = link.id;
    row.setAttribute('role', 'row');
    row.tabIndex = 0;
    row.draggable = canDragSort();
    row.classList.toggle('is-selected', state.selected.has(link.id));
    row.classList.toggle('is-editing', link.id === state.selectedId);
    row.classList.toggle('is-inactive', !link.active);
    row.classList.toggle('is-drag-over', link.id === state.dragOverId);

    const select = document.createElement('label');
    select.className = 'adm-link-cell adm-link-cell--select adm-link-check';
    select.setAttribute('role', 'cell');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = state.selected.has(link.id);
    checkbox.setAttribute('aria-label', `选择 ${link.name}`);
    select.append(checkbox);

    const site = document.createElement('button');
    site.type = 'button';
    site.className = 'adm-link-cell adm-link-cell--site adm-link-site';
    site.dataset.action = 'edit';
    const name = document.createElement('strong');
    name.textContent = link.name;
    const url = document.createElement('span');
    url.textContent = link.url;
    site.append(name, url);
    if (link.tags?.length) {
      const tags = document.createElement('em');
      tags.className = 'adm-link-tags';
      tags.textContent = link.tags.join(' · ');
      site.append(tags);
    }

    const status = makeCell('adm-link-cell--status');
    const statusText = document.createElement('span');
    statusText.className = 'adm-link-status';
    statusText.dataset.health = link.health;
    statusText.dataset.active = String(link.active);
    statusText.textContent = `${link.active ? '展示中' : '已隐藏'} · ${healthLabel(link)}`;
    status.append(statusText);

    const actions = makeCell('adm-link-cell--actions', null);
    const actionsWrap = document.createElement('span');
    actionsWrap.className = 'adm-link-actions';
    const moveUp = makeEditButton('↑', 'move-up');
    moveUp.setAttribute('aria-label', `上移 ${link.name}`);
    moveUp.title = '上移';
    const moveDown = makeEditButton('↓', 'move-down');
    moveDown.setAttribute('aria-label', `下移 ${link.name}`);
    moveDown.title = '下移';
    const edit = makeEditButton('编辑', 'edit');
    actionsWrap.append(moveUp, moveDown, edit);
    actions.append(actionsWrap);

    row.append(
      select,
      site,
      makeCell('adm-link-cell--group', link.group),
      status,
      makeCell('adm-link-cell--order', String(link.order)),
      actions
    );

    // 拖拽手柄：仅当可拖拽时显示，作为拖动锚点
    if (row.draggable) {
      const handle = document.createElement('span');
      handle.className = 'adm-link-drag-handle';
      handle.setAttribute('aria-hidden', 'true');
      handle.title = '拖拽排序';
      handle.textContent = '⠿';
      row.prepend(handle);
      row.classList.add('is-sortable');
    }
    return row;
  }

  function renderList() {
    const items = visibleLinks();
    el.tableCount.textContent = `共 ${items.length} 条`;
    el.list.replaceChildren();

    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'adm-list-empty';
      empty.textContent = state.links.length ? '没有匹配的友链，换个关键词或筛选试试' : '还没有友链。点右上角的新建按钮添加第一条。';
      el.list.append(empty);
      renderBulk();
      return;
    }

    const fragment = document.createDocumentFragment();
    items.forEach(link => fragment.append(makeLinkRow(link)));
    el.list.append(fragment);
    renderBulk();
  }

  function renderAll() {
    updateCounts();
    renderList();
  }

  function canDragSort() {
    return state.links.length > 1 && !state.query.trim() && state.status === 'all' && state.group === 'all';
  }

  async function loadLinks() {
    const res = await fetch('/api/links');
    if (res.status === 401) { location.reload(); return false; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '友链加载失败');
    state.links = data.links || [];
    renderAll();
    return true;
  }

  /* ---------- 编辑面板 ---------- */

  function selectedLink() {
    return state.links.find(link => link.id === state.selectedId) || null;
  }

  function fillInspector(link) {
    clearErrors();
    el.id.value = link?.id || '';
    el.name.value = link?.name || '';
    el.url.value = link?.url || '';
    el.avatar.value = link?.avatar || '';
    el.preview.value = link?.preview || '';
    el.group.value = link?.group || '朋友';
    el.tags.value = (link?.tags || []).join(', ');
    el.description.value = link?.description || '';
    el.order.value = link ? link.order : (state.links.reduce((max, item) => Math.max(max, item.order), 0) + 10);
    el.active.checked = link ? link.active : true;
    el.nofollow.checked = link ? !link.nofollow : true;
    el.delete.disabled = !link;
    el.inspectorTitle.textContent = link ? '编辑友链' : '新建友链';
    el.inspectorSubtitle.textContent = link ? '修改后立即同步到前台' : '填写站点信息，保存后立即同步';
    el.healthText.textContent = link
      ? link.checkedAt
        ? `${healthLabel(link)} · 上次检测 ${new Date(link.checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`
        : healthLabel(link)
      : '保存后可检测';
    el.healthText.dataset.health = link?.health || 'unknown';
    renderAvatarPreview(link?.avatar || '');
    renderShotPreview(link?.preview || '');
    state.dirty = false;
  }

  function renderImagePreview(box, url) {
    if (!box) return;
    const valid = /^(?:\/(?:uploads|images)\/[^\s]*|https:\/\/[^\s]+)$/.test(String(url || '').trim());
    if (!url || !valid) {
      box.textContent = '';
      box.classList.remove('has-avatar', 'is-error');
      box.hidden = true;
      return;
    }
    const img = document.createElement('img');
    img.src = url;
    img.alt = '预览';
    img.onerror = () => { box.textContent = '加载失败'; box.classList.add('is-error'); };
    img.onload = () => box.classList.remove('is-error');
    box.replaceChildren(img);
    box.classList.add('has-avatar');
    box.hidden = false;
  }

  function renderAvatarPreview(url) {
    renderImagePreview(el.avatarPreview, url);
  }

  function renderShotPreview(url) {
    renderImagePreview(el.previewBox, url);
  }

  function markDirty() {
    if (state.dirty) return;
    state.dirty = true;
    el.inspectorTitle.textContent = (el.id.value ? '编辑友链' : '新建友链') + '（未保存）';
  }

  async function openInspector(link) {
    if (state.dirty && link?.id !== state.selectedId) {
      const ok = await askConfirm({
        title: '放弃未保存的修改？',
        text: '当前编辑的内容尚未保存，切换后这些修改会丢失。',
        ok: '放弃修改'
      });
      if (!ok) return;
    }
    state.selectedId = link?.id || '';
    fillInspector(link);
    renderList();
    el.inspector.dataset.open = 'true';
    setShellView('edit');
  }

  async function closeInspector() {
    if (state.dirty) {
      const ok = await askConfirm({
        title: '放弃未保存的修改？',
        text: '关闭后未保存的内容会丢失。',
        ok: '放弃修改'
      });
      if (!ok) return;
    }
    el.inspector.dataset.open = 'false';
    setShellView('list');
  }

  function setShellView(view) {
    if (!window.matchMedia('(max-width: 900px)').matches) return;
    shell.dataset.view = `links-${view}`;
    $$('.adm-links-tabbar button').forEach(button => {
      button.classList.toggle('is-active', button.dataset.linksView === view);
    });
  }

  /* ---------- 保存、删除、排序与检测 ---------- */

  function validateLink() {
    clearErrors();
    if (!el.name.value.trim()) {
      setFieldError('name', '站点名称不能为空');
      focusError('name');
      return false;
    }
    if (!/^https?:\/\//i.test(el.url.value.trim())) {
      setFieldError('url', '链接地址需以 http:// 或 https:// 开头');
      focusError('url');
      return false;
    }
    const avatar = el.avatar.value.trim();
    if (avatar && !/^(?:\/(?:uploads|images)\/[^\s]*|https:\/\/[^\s]+)$/.test(avatar)) {
      setFieldError('avatar', '头像需以 /uploads/、/images/ 或 https:// 开头');
      focusError('avatar');
      return false;
    }
    const preview = el.preview.value.trim();
    if (preview && !/^(?:\/(?:uploads|images)\/[^\s]*|https:\/\/[^\s]+)$/.test(preview)) {
      setFieldError('preview', '首图需以 /uploads/、/images/ 或 https:// 开头');
      focusError('preview');
      return false;
    }
    return true;
  }

  function readLinkForm() {
    return {
      id: el.id.value || undefined,
      name: el.name.value.trim(),
      url: el.url.value.trim(),
      avatar: el.avatar.value.trim(),
      preview: el.preview.value.trim(),
      group: el.group.value.trim() || '朋友',
      tags: el.tags.value.split(/[,，、]/).map(tag => tag.trim()).filter(Boolean).slice(0, 6),
      description: el.description.value.trim(),
      order: Number(el.order.value || 0),
      active: el.active.checked,
      nofollow: !el.nofollow.checked
    };
  }

  async function requestJson(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    if (res.status === 401) { location.reload(); return null; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '请求失败');
    return data;
  }

  function setBusy(on) {
    state.busy = on;
    shell.classList.toggle('is-busy', on);
    [el.save, el.delete, el.checkOne, el.checkAll, el.checkEvery, el.exportBtn, el.importBtn, el.new, el.cancel, el.avatarUpload].forEach(button => { if (button) button.disabled = on; });
  }

  async function saveLink() {
    if (state.busy) return;
    if (!validateLink()) { setStatus('请先补全标红的字段', 'error'); return; }
    setBusy(true);
    const original = el.save.textContent;
    el.save.innerHTML = `<span class="adm-spin">${SPINNER}</span>保存中…`;
    setStatus('正在保存友链…', 'busy');
    try {
      const data = await requestJson('/api/links', { method: 'POST', body: JSON.stringify(readLinkForm()) });
      if (!data?.link) throw new Error('保存失败');
      await loadLinks();
      state.selectedId = data.link.id;
      fillInspector(data.link);
      renderList();
      setStatus(`已保存 · ${clock()}`, 'saved');
    } catch (error) {
      setStatus(error.message || '保存失败', 'error');
    } finally {
      el.save.textContent = original;
      setBusy(false);
    }
  }

  async function deleteSelectedLink() {
    const link = selectedLink();
    if (!link || state.busy) return;
    const ok = await askConfirm({
      title: '删除这条友链？',
      text: `「${link.name}」会被永久删除，无法撤销。`,
      ok: '永久删除',
      danger: true
    });
    if (!ok) return;
    setBusy(true);
    setStatus('正在删除…', 'busy');
    try {
      await requestJson('/api/links/batch', { method: 'POST', body: JSON.stringify({ action: 'delete', ids: [link.id] }) });
      state.selectedId = '';
      state.selected.delete(link.id);
      await loadLinks();
      fillInspector(null);
      setStatus('友链已删除', 'saved');
    } catch (error) {
      setStatus(error.message || '删除失败', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function runBatch(action) {
    const ids = [...state.selected];
    if (!ids.length || state.busy) return;
    if (action === 'delete') {
      const ok = await askConfirm({
        title: `删除 ${ids.length} 条友链？`,
        text: '选中的友链会被永久删除，无法撤销。',
        ok: '永久删除',
        danger: true
      });
      if (!ok) return;
    }
    if (action === 'group' && !el.bulkGroup.value.trim()) {
      el.bulkGroup.focus();
      setStatus('请输入要调整到的分组名称', 'error');
      return;
    }

    setBusy(true);
    setStatus('正在批量处理…', 'busy');
    try {
      const payload = { action, ids };
      if (action === 'group') payload.group = el.bulkGroup.value.trim();
      const data = await requestJson('/api/links/batch', { method: 'POST', body: JSON.stringify(payload) });
      await loadLinks();
      state.selected.clear();
      el.bulkGroup.value = '';
      setStatus(`已处理 ${data.count || ids.length} 条 · ${clock()}`, 'saved');
    } catch (error) {
      setStatus(error.message || '批量处理失败', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveOrder() {
    if (state.busy) return;
    setBusy(true);
    setStatus('正在保存排序…', 'busy');
    try {
      await requestJson('/api/links/order', { method: 'POST', body: JSON.stringify({ orderedIds: state.links.map(link => link.id) }) });
      setStatus(`排序已保存 · ${clock()}`, 'saved');
    } catch (error) {
      await loadLinks();
      setStatus('排序保存失败，已恢复原顺序', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function moveLink(id, direction) {
    if (state.busy) return;
    if (state.query.trim() || state.status !== 'all' || state.group !== 'all') {
      setStatus('有搜索或筛选时无法调整顺序，请先清空筛选', 'error');
      return;
    }
    const index = state.links.findIndex(link => link.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= state.links.length) return;
    const [moved] = state.links.splice(index, 1);
    state.links.splice(target, 0, moved);
    renderList();
    saveOrder();
  }

  async function checkLinks(ids) {
    if (state.busy) return;
    if (!ids.length) {
      setStatus('没有可检测的友链', 'error');
      return;
    }
    setBusy(true);
    setStatus(`正在检测 ${ids.length} 条链接…`, 'busy');
    try {
      const data = await requestJson('/api/links/check', { method: 'POST', body: JSON.stringify({ ids }) });
      await loadLinks();
      fillInspector(selectedLink());
      setStatus(`已检测 ${data.checked} 条链接 · ${clock()}`, 'saved');
    } catch (error) {
      setStatus(error.message || '链接检测失败', 'error');
    } finally {
      setBusy(false);
    }
  }

  /* ---------- 事件 ---------- */

  el.search.addEventListener('input', () => {
    state.query = el.search.value;
    el.searchClear?.classList.toggle('is-visible', Boolean(el.search.value));
    renderList();
  });

  el.searchClear?.addEventListener('click', () => {
    el.search.value = '';
    state.query = '';
    el.searchClear.classList.remove('is-visible');
    renderList();
    el.search.focus();
  });

  el.statusFilter.addEventListener('change', () => {
    state.status = el.statusFilter.value;
    renderList();
  });

  el.groupFilter.addEventListener('change', () => {
    state.group = el.groupFilter.value;
    renderList();
  });

  // 统计卡片点击联动筛选
  $$('.adm-link-stat').forEach(stat => {
    const filter = stat.dataset.filter;
    if (!filter) return;
    stat.addEventListener('click', () => {
      const next = state.status === filter ? 'all' : filter;
      state.status = next;
      el.statusFilter.value = next;
      renderList();
    });
  });

  el.selectAll.addEventListener('change', () => {
    const ids = visibleLinks().map(link => link.id);
    if (el.selectAll.checked) ids.forEach(id => state.selected.add(id));
    else ids.forEach(id => state.selected.delete(id));
    renderList();
  });

  el.list.addEventListener('change', event => {
    const checkbox = event.target.closest('input[type="checkbox"]');
    const row = event.target.closest('.adm-link-row[data-id]');
    if (!checkbox || !row) return;
    if (checkbox.checked) state.selected.add(row.dataset.id);
    else state.selected.delete(row.dataset.id);
    renderBulk();
    row.classList.toggle('is-selected', checkbox.checked);
  });

  el.list.addEventListener('click', event => {
    const action = event.target.closest('[data-action]');
    const row = event.target.closest('.adm-link-row[data-id]');
    if (!action || !row) return;
    const link = state.links.find(item => item.id === row.dataset.id);
    if (!link) return;
    if (action.dataset.action === 'edit') openInspector(link);
    else if (action.dataset.action === 'move-up') moveLink(link.id, -1);
    else if (action.dataset.action === 'move-down') moveLink(link.id, 1);
  });

  el.list.addEventListener('keydown', event => {
    const row = event.target.closest('.adm-link-row[data-id]');
    if (!row || (event.key !== 'Enter' && event.key !== ' ')) return;
    if (event.target.closest('button, input')) return;
    event.preventDefault();
    const link = state.links.find(item => item.id === row.dataset.id);
    if (link) openInspector(link);
  });

  let dragId = '';

  el.list.addEventListener('dragstart', event => {
    const row = event.target.closest('.adm-link-row[data-id]');
    if (!row || !canDragSort()) {
      event.preventDefault();
      return;
    }
    dragId = row.dataset.id;
    row.classList.add('is-dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragId);
  });

  el.list.addEventListener('dragend', () => {
    $$('.adm-link-row.is-dragging', el.list).forEach(row => row.classList.remove('is-dragging'));
    $$('.adm-link-row.is-drag-over', el.list).forEach(row => row.classList.remove('is-drag-over'));
    dragId = '';
    state.dragOverId = '';
  });

  el.list.addEventListener('dragover', event => {
    if (!dragId || !canDragSort()) return;
    const row = event.target.closest('.adm-link-row[data-id]');
    if (!row || row.dataset.id === dragId) {
      state.dragOverId = '';
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';

    const from = state.links.findIndex(link => link.id === dragId);
    const to = state.links.findIndex(link => link.id === row.dataset.id);
    if (from < 0 || to < 0) return;
    const [moved] = state.links.splice(from, 1);
    state.links.splice(to, 0, moved);
    state.dragOverId = row.dataset.id;
    renderList();
  });

  el.list.addEventListener('drop', event => {
    if (!dragId || !canDragSort()) return;
    event.preventDefault();
    const moved = dragId;
    dragId = '';
    state.dragOverId = '';
    renderList();
    setStatus(`已移动「${state.links.find(link => link.id === moved)?.name || '友链'}」，正在保存排序…`, 'busy');
    saveOrder();
  });

  $$('[data-bulk]').forEach(button => {
    button.addEventListener('click', () => runBatch(button.dataset.bulk));
  });

  el.new.addEventListener('click', () => openInspector(null));
  el.save.addEventListener('click', saveLink);
  el.delete.addEventListener('click', deleteSelectedLink);
  el.cancel.addEventListener('click', () => {
    fillInspector(selectedLink());
    setStatus('已还原未保存的修改', 'idle');
  });
  el.close.addEventListener('click', closeInspector);

  el.checkAll.addEventListener('click', () => {
    const ids = state.selected.size ? [...state.selected] : visibleLinks().map(link => link.id);
    checkLinks(ids);
  });

  el.checkError?.addEventListener('click', () => {
    const errorIds = state.links.filter(link => link.health === 'error').map(link => link.id);
    checkLinks(errorIds);
  });

  el.checkEvery?.addEventListener('click', () => {
    if (!state.links.length) {
      setStatus('还没有可检测的友链', 'error');
      return;
    }
    checkLinks(state.links.map(link => link.id));
  });

  /* ---------- 导入 / 导出 ---------- */

  el.exportBtn?.addEventListener('click', async () => {
    if (state.busy) return;
    setStatus('正在导出…', 'busy');
    try {
      const res = await fetch('/api/links/export');
      if (res.status === 401) { location.reload(); return; }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || '导出失败');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `links-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(`已导出 ${state.links.length} 条友链`, 'saved');
    } catch (error) {
      setStatus(error.message || '导出失败', 'error');
    }
  });

  el.importBtn?.addEventListener('click', () => el.importFile?.click());

  el.importFile?.addEventListener('change', async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setStatus('导入文件不能超过 2MB', 'error');
      return;
    }
    let rows;
    try {
      const parsed = JSON.parse(await file.text());
      rows = Array.isArray(parsed) ? parsed : parsed?.links;
    } catch {
      setStatus('文件不是有效的 JSON', 'error');
      return;
    }
    if (!Array.isArray(rows) || !rows.length) {
      setStatus('文件里没有友链数据', 'error');
      return;
    }
    const ok = await askConfirm({
      title: `导入 ${rows.length} 条友链？`,
      text: '按地址合并：已存在的站点更新信息，新的追加到列表末尾，不会删除现有友链。',
      ok: '合并导入'
    });
    if (!ok) return;
    setBusy(true);
    setStatus('正在导入…', 'busy');
    try {
      const data = await requestJson('/api/links/import', { method: 'POST', body: JSON.stringify({ mode: 'merge', links: rows }) });
      await loadLinks();
      fillInspector(selectedLink());
      setStatus(`导入完成：新增 ${data.added} 条，更新 ${data.updated} 条`, 'saved');
    } catch (error) {
      setStatus(error.message || '导入失败', 'error');
    } finally {
      setBusy(false);
    }
  });

  el.checkOne.addEventListener('click', () => {
    if (!el.id.value) {
      setStatus('请先保存这条友链，再执行检测', 'error');
      return;
    }
    checkLinks([el.id.value]);
  });

  $$('.adm-links-tabbar button').forEach(button => {
    button.addEventListener('click', () => {
      const view = button.dataset.linksView;
      if (view === 'list' && el.inspector.dataset.open === 'true') {
        closeInspector();
        return;
      }
      shell.dataset.view = `links-${view}`;
      el.inspector.dataset.open = String(view === 'edit');
      $$('.adm-links-tabbar button').forEach(item => item.classList.toggle('is-active', item === button));
    });
  });

  function wireImageUpload(button, fileInput, input, box, label) {
    if (!button || !fileInput || !input) return;
    button.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const MAX = 2 * 1024 * 1024;
      if (file.size > MAX) {
        setStatus(`${label}不能超过 2MB`, 'error');
        fileInput.value = '';
        return;
      }
      if (!file.type.startsWith('image/')) {
        setStatus('请选择图片文件', 'error');
        fileInput.value = '';
        return;
      }
      setStatus(`正在上传${label}…`, 'busy');
      const form = new FormData();
      form.append('file', file);
      try {
        const res = await fetch('/api/upload', { method: 'POST', body: form });
        if (res.status === 401) { location.reload(); return; }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || '上传失败');
        input.value = data.url;
        setFieldError(input === el.avatar ? 'avatar' : 'preview', '');
        renderImagePreview(box, data.url);
        markDirty();
        setStatus(`${label}已上传 · ${clock()}`, 'saved');
      } catch (error) {
        setStatus(error.message || '上传失败', 'error');
      } finally {
        fileInput.value = '';
      }
    });
  }

  wireImageUpload(el.avatarUpload, el.avatarFile, el.avatar, el.avatarPreview, '头像');
  wireImageUpload(el.previewUpload, el.previewFile, el.preview, el.previewBox, '首图');

  // 表单字段改动标记为未保存
  [el.name, el.url, el.avatar, el.preview, el.group, el.tags, el.description, el.order, el.active, el.nofollow].forEach(input => {
    if (!input) return;
    input.addEventListener('input', markDirty);
    input.addEventListener('change', () => {
      markDirty();
      if (input === el.avatar) renderAvatarPreview(el.avatar.value);
      if (input === el.preview) renderShotPreview(el.preview.value);
    });
  });

  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      saveLink();
    }
    if (event.key === 'Escape' && el.inspector.dataset.open === 'true' && window.matchMedia('(max-width: 900px)').matches) {
      closeInspector();
    }
  });

  /* ---------- 启动 ---------- */

  (async function init() {
    setStatus('正在加载友链…', 'busy');
    try {
      await loadLinks();
      fillInspector(null);
      setStatus(state.links.length ? '已同步' : '准备就绪', state.links.length ? 'saved' : 'idle');
    } catch (error) {
      setStatus(error.message || '友链加载失败', 'error');
    }
  })();
})();
