import { requestData } from '../shared/supabase-api.js';
import { getNetworkSession } from '../shared/network-session.js';
import { portalElement, portalRoles, portalRpc } from './portal-access.js';

const byId = id => document.getElementById(id);
const page = byId('press');
const feed = byId('pressFeed');
const status = byId('pressStatus');
const more = byId('pressMore');
const create = byId('pressCreate');
const compose = byId('pressComposeDialog');
const reader = byId('pressReadDialog');
const form = byId('pressForm');
const feedback = byId('pressComposeStatus');
const submit = form.querySelector('[type="submit"]');
const createLabel = { article: 'Новая статья', announcement: 'Новое объявление' };
const kindLabel = { article: 'Статья', announcement: 'Объявление' };
const allowed = { article: ['PRESS'], announcement: ['PRESS', 'BAR', 'CHIEF'] };
const dateFormat = new Intl.DateTimeFormat('ru', { dateStyle: 'medium' });
const pageSize = 20;
let kind = 'article';
let roles = [];
let permissionRequest = 0;
let loadRequest = 0;
let offset = 0;
let composing;

function syncPermission() {
  create.textContent = createLabel[kind];
  create.hidden = !allowed[kind].some(role => roles.includes(role));
}

async function refreshPermission() {
  const request = ++permissionRequest;
  let currentRoles = [];
  try { currentRoles = await portalRoles(); } catch { /* Keep publishing disabled. */ }
  if (request !== permissionRequest) return;
  roles = currentRoles;
  syncPermission();
}

function byline(post) {
  return `${post.author_name} · ${dateFormat.format(new Date(post.published_at))}`;
}

function imageUrl(ref) {
  if (!ref) return null;
  if (/^[a-z0-9_-]{10,150}$/i.test(ref)) {
    const url = new URL('https://drive.google.com/thumbnail');
    url.search = new URLSearchParams({ id: ref, sz: 'w1200' });
    return url;
  }
  try {
    const url = new URL(ref);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch { /* Invalid links are not rendered. */ }
  return null;
}

function readPost(post) {
  byId('pressReadTitle').textContent = post.title;
  byId('pressReadKind').textContent = kindLabel[post.kind];
  byId('pressReadByline').textContent = byline(post);
  byId('pressReadBody').textContent = post.body;
  const reward = byId('pressReadReward');
  reward.textContent = post.reward ? `Вознаграждение · ${post.reward}` : '';
  reward.hidden = !post.reward;
  const illustration = byId('pressReadImage');
  illustration.replaceChildren();
  const url = imageUrl(post.image_ref);
  if (url) {
    const image = portalElement('img');
    image.alt = `Иллюстрация к публикации «${post.title}»`;
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => {
      image.replaceWith(portalElement('p', 'Изображение недоступно.', 'portal-meta'));
    }, { once: true });
    illustration.append(image);
    image.src = url.href;
  }
  reader.showModal();
}

function makePost(post) {
  const article = portalElement('article', null, 'press-post');
  const button = portalElement('button', post.title, 'press-title');
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', () => readPost(post));
  const title = portalElement('h2');
  title.append(button);
  const excerpt = post.body.replace(/\s+/g, ' ').slice(0, 240);
  article.append(portalElement('p', byline(post), 'portal-meta'), title,
    portalElement('p', excerpt + (post.body.length > 240 ? '…' : ''), 'press-excerpt'));
  if (post.reward) article.append(portalElement('p', `Вознаграждение · ${post.reward}`, 'press-reward'));
  return article;
}

async function loadPosts(append = false) {
  const request = ++loadRequest;
  if (!append) {
    feed.replaceChildren();
    offset = 0;
    more.hidden = true;
  }
  more.disabled = true;
  status.textContent = 'Загрузка публикаций…';
  try {
    const response = await requestData('object6_press', {
      query: {
        select: 'kind,title,body,image_ref,author_name,reward,published_at',
        kind: 'eq.' + kind, order: 'published_at.desc,id.desc', limit: pageSize + 1, offset
      },
      timeout: 10000
    });
    if (!response.ok) throw new Error('press_unavailable');
    const posts = await response.json();
    if (request !== loadRequest) return;
    feed.append(...posts.slice(0, pageSize).map(makePost));
    offset += Math.min(posts.length, pageSize);
    more.hidden = posts.length <= pageSize;
    status.textContent = offset ? '' : (kind === 'article' ? 'Статей пока нет.' : 'Объявлений пока нет.');
  } catch {
    if (request !== loadRequest) return;
    status.textContent = 'Публикации недоступны. Попробуйте ещё раз.';
    const retry = portalElement('button', 'Повторить загрузку', 'portal-button');
    retry.type = 'button';
    retry.addEventListener('click', () => loadPosts(append));
    status.append(' ', retry);
  } finally {
    if (request === loadRequest) more.disabled = false;
  }
}

const modes = document.querySelectorAll('[data-press-kind]');
for (const mode of modes) mode.addEventListener('click', () => {
  if (kind === mode.dataset.pressKind) return;
  kind = mode.dataset.pressKind;
  for (const item of modes) {
    item.classList.toggle('active', item === mode);
    item.setAttribute('aria-pressed', String(item === mode));
  }
  syncPermission();
  loadPosts();
});

more.addEventListener('click', () => loadPosts(true));
create.addEventListener('click', () => {
  if (create.hidden || compose.open || submit.disabled) return;
  composing = kind;
  form.reset();
  feedback.textContent = '';
  byId('pressComposeTitle').textContent = createLabel[composing];
  const reward = byId('pressRewardField');
  reward.hidden = reward.querySelector('input').disabled = composing === 'article';
  compose.showModal();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled) return;
  const values = new FormData(form);
  const picture = values.get('image_ref').trim();
  if (picture && !imageUrl(picture)) {
    feedback.textContent = 'Укажите ссылку HTTPS или ID файла Google Диска.';
    return;
  }
  submit.disabled = true;
  feedback.textContent = 'Публикация…';
  try {
    await portalRpc('press_publish', {
      p_kind: composing,
      p_title: values.get('title'),
      p_body: values.get('body'),
      p_image_ref: picture,
      p_reward: values.get('reward')
    });
    compose.close();
    await loadPosts();
  } catch (error) {
    feedback.textContent = {
      press_forbidden: 'У вашей роли нет права на эту публикацию.',
      press_invalid_post: 'Проверьте заголовок, текст и остальные поля.',
      session_expired: 'Сессия истекла. Войдите в Сеть снова.'
    }[error.message] || 'Опубликовать запись не удалось. Повторите попытку.';
  } finally {
    submit.disabled = false;
  }
});

window.addEventListener('network-session-change', () => {
  roles = [];
  syncPermission();
  if (compose.open && !getNetworkSession()) compose.close();
  if (!page.hidden) refreshPermission();
});
function openPress() {
  refreshPermission();
  loadPosts();
}
window.addEventListener('network-tab-change', event => { if (event.detail === 'press') openPress(); });
window.addEventListener('focus', () => { if (!page.hidden) refreshPermission(); });
if (!page.hidden) openPress();
