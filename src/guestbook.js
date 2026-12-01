import { getLanguage, onLanguageChange, t } from './i18n.js';

import config from './guestbook-config.json' with { type: 'json' };
const repository = 'Wenshuishi0528/StarOrbit';
const draftKey = 'starorbit-guestbook-draft-v1';
const pageSize = 15;

export function installGuestbook() {
  const byId = (id) => document.getElementById('guestbook' + id);
  const dialog = byId(''),
    draft = byId('Draft'),
    form = byId('Form');
  const list = byId('Messages'),
    more = byId('More'),
    status = byId('Status');
  let entries = [],
    page = 0,
    pending,
    message = '';
  const nick = byId('Nick'),
    postStatus = byId('PostStatus');
  const endpoint = config.endpoint;
  let posting = false;
  try {
    draft.value = localStorage.getItem(draftKey) || '';
    nick.value = localStorage.getItem(draftKey + '-nickname') || '';
  } catch {}
  const submit = form.querySelector('[type=submit]');
  const updateDraft = () => {
    submit.disabled = posting || !endpoint || !nick.value.trim() || !draft.value.trim();
  };
  updateDraft();
  form.addEventListener('input', () => {
    updateDraft();
    try {
      localStorage.setItem(draftKey, draft.value);
      localStorage.setItem(draftKey + '-nickname', nick.value);
    } catch {}
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const text = draft.value;
    posting = true;
    updateDraft();
    postStatus.textContent = t('正在发表…');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: nick.value.trim(), message: text.trim() }),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw Error(String(response.status));
      const result = await response.json();
      if (!Number.isSafeInteger(result.number)) throw Error('receipt');
      if (draft.value === text) {
        draft.value = '';
        try {
          localStorage.removeItem(draftKey);
        } catch {}
      }
      postStatus.textContent = t('留言已发表。');
      await load(1);
    } catch (err) {
      postStatus.textContent = t(
        err.message === '429'
          ? '发表过于频繁，请稍后再试。'
          : '尚未确认发表，请刷新留言列表后再试。'
      );
    } finally {
      posting = false;
      updateDraft();
    }
  });
  function render() {
    status.textContent = message ? t(message) : '';
    list.replaceChildren();
    for (const issue of entries) {
      const article = document.createElement('article');
      const link = document.createElement('a');
      link.href = 'https://github.com/' + repository + '/issues/' + issue.number;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const [nickname, ...lines] = (issue.body || '')
        .split('\n')
        .map((line) => line.replace(/^ {4}/, ''));
      link.textContent =
        (nickname || issue.user.login) +
        ' · ' +
        new Date(issue.created_at).toLocaleDateString(getLanguage());
      const body = document.createElement('p');
      body.textContent = lines.join('\n').trim();
      article.append(link, body);
      list.append(article);
    }
  }
  async function load(next) {
    pending?.abort();
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    more.disabled = true;
    message = '正在读取留言…';
    render();
    try {
      const query = new URLSearchParams({
        labels: 'starorbit-guestbook',
        state: 'all',
        sort: 'created',
        direction: 'desc',
        page: String(next),
        per_page: String(pageSize),
      });
      const response = await fetch(
        'https://api.github.com/repos/' + repository + '/issues?' + query,
        { signal: controller.signal, credentials: 'omit' }
      );
      if (!response.ok) throw Error(String(response.status));
      const data = await response.json();
      if (controller !== pending || !dialog.open) return;
      const rows = data.filter((i) => !i.pull_request && Number.isSafeInteger(i.number));
      const seen = new Set(next === 1 ? [] : entries.map((i) => i.number));
      entries = [...(next === 1 ? [] : entries), ...rows.filter((i) => !seen.has(i.number))];
      page = next;
      more.hidden = !response.headers.get('Link')?.includes('rel="next"');
      message = entries.length ? '' : '还没有留言。';
    } catch {
      if (controller !== pending || !dialog.open) return;
      message = '暂时无法读取留言，可刷新或在 GitHub 查看。';
    } finally {
      clearTimeout(timeout);
      if (pending === controller) {
        pending = null;
        more.disabled = false;
        render();
      }
    }
  }
  byId('Open').onclick = () => {
    dialog.showModal();
    load(1);
    updateDraft();
    postStatus.textContent = endpoint ? '' : t('留言接收服务尚未启用，草稿会保存在本机。');
  };
  byId('Close').onclick = () => dialog.close();
  byId('Refresh').onclick = () => load(1);
  more.onclick = () => load(page + 1);
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    const active = pending;
    pending = null;
    active?.abort();
  });
  onLanguageChange(() => {
    if (dialog.open) render();
  });
}
