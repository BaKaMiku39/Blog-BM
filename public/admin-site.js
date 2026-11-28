/*
 * 站点资料（换友链时给对方抄的信息）。
 * 依赖 admin.astro 的 #shell[data-module="site"] 与 site-* DOM id；读写 /api/site-info。
 */

(() => {
  const shell = document.getElementById('shell');
  if (!shell || shell.dataset.module !== 'site') return;

  const $ = id => document.getElementById(id);
  const SPINNER = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
  const IMAGE = /^(?:\/(?:uploads|images)\/[^\s]*|https:\/\/[^\s]+)$/;

  const el = {
    status: $('site-status'),
    save: $('site-save'),
    name: $('site-name'),
    url: $('site-url'),
    avatar: $('site-avatar'),
    preview: $('site-preview'),
    description: $('site-description'),
    tags: $('site-tags'),
    previewBox: $('site-preview-box'),
    avatarUpload: $('site-avatar-upload'),
    previewUpload: $('site-preview-upload'),
    previewLibrary: $('site-preview-library'),
    previewClear: $('site-preview-clear'),
    avatarFile: $('site-avatar-file'),
    previewFile: $('site-preview-file')
  };

  const fields = {
    name: { input: el.name, slot: $('site-name-error') },
    url: { input: el.url, slot: $('site-url-error') },
    avatar: { input: el.avatar, slot: $('site-avatar-error') },
    preview: { input: el.preview, slot: $('site-preview-error') }
  };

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
  }

  function renderPreview(url) {
    const img = el.previewBox?.querySelector('img');
    if (!el.previewBox || !img) return;
    const value = String(url || '').trim();
    if (!value || !IMAGE.test(value)) {
      el.previewBox.hidden = true;
      img.removeAttribute('src');
      return;
    }
    img.src = value;
    el.previewBox.hidden = false;
  }

  function fill(profile) {
    clearErrors();
    el.name.value = profile?.name || '';
    el.url.value = profile?.url || '';
    el.avatar.value = profile?.avatar || '';
    el.preview.value = profile?.preview || '';
    el.description.value = profile?.description || '';
    el.tags.value = (profile?.tags || []).join(', ');
    renderPreview(el.preview.value);
  }

  function read() {
    return {
      name: el.name.value.trim(),
      url: el.url.value.trim(),
      avatar: el.avatar.value.trim(),
      preview: el.preview.value.trim(),
      description: el.description.value.trim(),
      tags: el.tags.value.split(/[,，、]/).map(tag => tag.trim()).filter(Boolean).slice(0, 6)
    };
  }

  function validate() {
    clearErrors();
    if (!el.name.value.trim()) {
      setError('name', '站点名称不能为空');
      el.name.focus();
      return false;
    }
    const url = el.url.value.trim();
    if (url && !/^https?:\/\//i.test(url)) {
      setError('url', '地址需以 http:// 或 https:// 开头');
      el.url.focus();
      return false;
    }
    for (const key of ['avatar', 'preview']) {
      const value = el[key].value.trim();
      if (value && !IMAGE.test(value)) {
        setError(key, key === 'avatar' ? '头像需以 /uploads/、/images/ 或 https:// 开头' : '首图需以 /uploads/、/images/ 或 https:// 开头');
        el[key].focus();
        return false;
      }
    }
    return true;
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

  async function save() {
    if (el.save.disabled) return;
    if (!validate()) {
      setStatus('请先补全标红的字段', 'error');
      return;
    }
    el.save.disabled = true;
    const original = el.save.textContent;
    el.save.innerHTML = `<span class="adm-spin">${SPINNER}</span>保存中…`;
    setStatus('正在保存…', 'busy');
    try {
      const data = await requestJson('/api/site-info', { method: 'POST', body: JSON.stringify(read()) });
      if (!data?.profile) throw new Error('保存失败');
      fill(data.profile);
      setStatus(`已保存 · ${clock()}`, 'saved');
    } catch (error) {
      setStatus(error.message || '保存失败', 'error');
    } finally {
      el.save.textContent = original;
      el.save.disabled = false;
    }
  }

  function wireUpload(button, fileInput, input, onDone) {
    if (!button || !fileInput || !input) return;
    button.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        setStatus('图片不能超过 2MB', 'error');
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
        setError(input === el.avatar ? 'avatar' : 'preview', '');
        onDone(data.url);
        setStatus(`已上传 · ${clock()}`, 'saved');
      } catch (error) {
        setStatus(error.message || '上传失败', 'error');
      } finally {
        fileInput.value = '';
      }
    });
  }

  wireUpload(el.avatarUpload, el.avatarFile, el.avatar, () => {});
  wireUpload(el.previewUpload, el.previewFile, el.preview, renderPreview);

  /* ---------- 首页图：点预览换一张 / 复用媒体库 / 清空 ---------- */
  const pickPreview = () => el.previewFile?.click();
  el.previewBox?.addEventListener('click', pickPreview);
  el.previewBox?.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pickPreview();
    }
  });

  el.previewLibrary?.addEventListener('click', () => {
    if (!window.AdminMedia) {
      setStatus('媒体库没加载出来，刷新页面再试', 'error');
      return;
    }
    window.AdminMedia.open({
      current: el.preview.value.trim(),
      hint: '点一张图填到「首页图片」。上传过的截图都在这里，不用重复传。',
      onPick(url) {
        el.preview.value = url;
        setError('preview', '');
        renderPreview(url);
        setStatus(`已从媒体库选择 · ${clock()}`, 'saved');
      }
    });
  });

  el.previewClear?.addEventListener('click', () => {
    el.preview.value = '';
    setError('preview', '');
    renderPreview('');
    setStatus('已清空首页图，记得保存', 'idle');
  });

  el.save.addEventListener('click', save);
  el.preview.addEventListener('change', () => renderPreview(el.preview.value));
  el.avatar.addEventListener('change', () => setError('avatar', ''));

  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      save();
    }
  });

  (async function init() {
    setStatus('正在加载…', 'busy');
    try {
      const data = await requestJson('/api/site-info');
      fill(data?.profile || {});
      setStatus('已同步', 'saved');
    } catch (error) {
      setStatus(error.message || '资料加载失败', 'error');
    }
  })();
})();
