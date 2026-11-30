import { requestData } from '../shared/supabase-api.js';
import { getNetworkSession } from '../shared/network-session.js';
import { portalElement, portalRoles, portalRpc } from './portal-access.js?v=press-images-1';
import { makePressPrintSheet, pressSignature, printPressSheet } from './press-print.js?v=press-caption-1';

const byId = id => document.getElementById(id);
const page = byId('press');
const feed = byId('pressFeed');
const status = byId('pressStatus');
const more = byId('pressMore');
const create = byId('pressCreate');
const edit = byId('pressEdit');
const print = byId('pressPrint');
const printStatus = byId('pressPrintStatus');
const deletePost = byId('pressDelete');
const compose = byId('pressComposeDialog');
const reader = byId('pressReadDialog');
const deleteDialog = byId('pressDeleteDialog');
const deleteForm = byId('pressDeleteForm');
const deleteSubmit = deleteForm.querySelector('[type="submit"]');
const deleteStatus = byId('pressDeleteStatus');
const form = byId('pressForm');
const feedback = byId('pressComposeStatus');
const submit = form.querySelector('[type="submit"]');
const fileInput = form.elements.namedItem('image_file');
const imageLink = byId('pressImageLink');
const imageRef = form.elements.namedItem('image_ref');
const clearImage = byId('pressClearImage');
const clearUploaded = form.elements.namedItem('clear_image');
const photoCaption = form.elements.namedItem('photo_caption');
const anonymousField = byId('pressAnonymousField');
const preview = byId('pressImagePreview');
const previewImage = preview.querySelector('img');
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxImageBytes = 2 * 1024 * 1024;
const createLabel = { article: 'Новая статья', announcement: 'Новое объявление' };
const editLabel = { article: 'Редактирование статьи', announcement: 'Редактирование объявления' };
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
let viewedPost;
let editingPost;
let deletingPost;
let previewUrl;
let readerRequest = 0;
const imageRequests = new WeakMap();
const thumbnails = new WeakMap();
const thumbnailObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    thumbnailObserver.unobserve(entry.target);
    loadThumbnail(entry.target, thumbnails.get(entry.target));
  }
}, { rootMargin: '160px' }) : null;

function syncPermission() {
  create.textContent = createLabel[kind];
  create.hidden = !allowed[kind].some(role => roles.includes(role));
  const canManage = Boolean(viewedPost && allowed[viewedPost.kind].some(role => roles.includes(role)));
  edit.hidden = deletePost.hidden = !canManage;
  print.hidden = viewedPost?.kind !== 'article' || !roles.includes('PRESS');
}

async function refreshPermission() {
  const request = ++permissionRequest;
  let currentRoles = [];
  try { currentRoles = await portalRoles(); } catch { /* Keep publishing disabled. */ }
  if (request !== permissionRequest) return;
  roles = currentRoles;
  syncPermission();
}

function publicationDate(post) {
  return dateFormat.format(new Date(post.published_at));
}

function byline(post) {
  return [post.author_name, publicationDate(post)].filter(Boolean).join(' · ');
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

function syncCaptionField() {
  const hasPhoto = fileInput.files.length || imageRef.value.trim() || (editingPost?.image_mime && !clearUploaded.checked);
  photoCaption.disabled = !hasPhoto;
}

function syncPreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  previewImage.removeAttribute('src');
  previewImage.hidden = true;
  preview.hidden = true;

  const file = fileInput.files[0];
  imageLink.hidden = imageRef.disabled = Boolean(file);
  clearImage.hidden = !editingPost?.image_mime || Boolean(file);
  syncCaptionField();
  fileInput.setCustomValidity('');
  if (!file) return;
  preview.hidden = false;
  if (!imageTypes.has(file.type) || !file.size || file.size > maxImageBytes) {
    fileInput.setCustomValidity('Выберите изображение JPEG, PNG или WebP до 2 МБ.');
    fileInput.reportValidity();
    return;
  }

  previewUrl = URL.createObjectURL(file);
  previewImage.src = previewUrl;
  previewImage.hidden = false;
}

function encodeImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(reader.result.split(',')[1]));
    reader.addEventListener('error', reject);
    reader.readAsDataURL(file);
  });
}

function showImage(illustration, post, src, thumbnail = false) {
  const image = portalElement('img');
  image.alt = thumbnail ? '' : `Иллюстрация к публикации «${post.title}»`;
  image.referrerPolicy = 'no-referrer';
  image.addEventListener('error', () => {
    if (!illustration.contains(image)) return;
    if (thumbnail) illustration.hidden = true;
    else illustration.replaceChildren(portalElement('p', 'Изображение недоступно.', 'portal-meta'));
  }, { once: true });
  if (!thumbnail && post.kind === 'article') image.addEventListener('load', () => {
    if (!illustration.contains(image) || !image.naturalHeight) return;
    const width = Math.min(image.naturalWidth, 440 * image.naturalWidth / image.naturalHeight);
    illustration.style.setProperty('--press-image-width', `${Math.max(1, width)}px`);
  }, { once: true });
  if (thumbnail) {
    illustration.replaceChildren(image);
  } else {
    const figure = portalElement('figure');
    figure.append(image);
    if (post.photo_caption) figure.append(portalElement('figcaption', post.photo_caption));
    illustration.replaceChildren(figure);
  }
  image.src = src;
}

function uploadedImage(post) {
  let request = imageRequests.get(post);
  if (!request) {
    request = (async () => {
      const response = await requestData('rpc/object6_press_read_image', { query: { p_id: post.id }, timeout: 15000 });
      if (!response.ok) throw new Error('press_image_missing');
      const picture = await response.json();
      if (!imageTypes.has(picture?.mime) || !picture?.data) throw new Error('press_image_missing');
      return `data:${picture.mime};base64,${picture.data}`;
    })().catch(error => {
      imageRequests.delete(post);
      throw error;
    });
    imageRequests.set(post, request);
  }
  return request;
}

async function loadThumbnail(slot, post) {
  try {
    const src = imageUrl(post.image_ref)?.href || (post.image_mime ? await uploadedImage(post) : '');
    if (src) showImage(slot, post, src, true);
    else slot.hidden = true;
  } catch {
    slot.hidden = true;
  }
}

print.addEventListener('click', async () => {
  const post = viewedPost;
  const token = getNetworkSession();
  if (post?.kind !== 'article' || print.hidden || print.disabled || !token || !reader.open) return;
  const request = readerRequest;
  print.disabled = true;
  printStatus.textContent = 'Подготовка к печати…';
  try {
    const currentRoles = await portalRoles();
    if (request !== readerRequest || !reader.open || getNetworkSession() !== token) return;
    if (!currentRoles.includes('PRESS')) {
      printStatus.textContent = 'Печать доступна только пользователям с ролью PRESS.';
      refreshPermission();
      return;
    }
    const photoSource = post.image_mime ? uploadedImage(post) : Promise.resolve(imageUrl(post.image_ref)?.href);
    const sheet = await makePressPrintSheet(post, photoSource);
    if (request === readerRequest && reader.open && !print.hidden && getNetworkSession() === token) {
      printPressSheet(sheet, post.title);
    }
    if (request === readerRequest) printStatus.textContent = '';
  } catch {
    if (request === readerRequest) printStatus.textContent = 'Не удалось подготовить статью к печати.';
  } finally {
    print.disabled = false;
  }
});

async function readPost(post) {
  const request = ++readerRequest;
  viewedPost = post;
  syncPermission();
  printStatus.textContent = '';
  reader.dataset.kind = post.kind;
  byId('pressReadTitle').textContent = post.title;
  byId('pressReadKind').textContent = kindLabel[post.kind];
  byId('pressReadByline').textContent = post.kind === 'article' ? publicationDate(post) : byline(post);
  const signature = byId('pressReadSignature');
  signature.hidden = post.kind !== 'article';
  signature.textContent = signature.hidden ? '' : pressSignature(post);
  byId('pressReadBody').textContent = post.body;
  const reward = byId('pressReadReward');
  reward.textContent = post.reward ? `Вознаграждение · ${post.reward}` : '';
  reward.hidden = !post.reward;
  const illustration = byId('pressReadImage');
  illustration.style.removeProperty('--press-image-width');
  illustration.replaceChildren();
  const url = imageUrl(post.image_ref);
  if (url) showImage(illustration, post, url.href);
  if (!reader.open) reader.showModal();
  if (!post.image_mime) return;
  illustration.append(portalElement('p', 'Загрузка изображения…', 'portal-meta'));
  try {
    const src = await uploadedImage(post);
    if (request !== readerRequest || !reader.open) return;
    showImage(illustration, post, src);
  } catch {
    if (request === readerRequest && reader.open) {
      illustration.replaceChildren(portalElement('p', 'Изображение недоступно.', 'portal-meta'));
    }
  }
}

function makePost(post) {
  const article = portalElement('article', null, 'press-post');
  const content = portalElement('div');
  article.classList.toggle('is-announcement', post.kind === 'announcement');
  const button = portalElement('button', post.title, 'press-title');
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', () => readPost(post));
  const title = portalElement('h2');
  title.append(button);
  const excerpt = post.body.replace(/\s+/g, ' ').slice(0, 240);
  content.append(portalElement('p', byline(post), 'portal-meta'), title,
    portalElement('p', excerpt + (post.body.length > 240 ? '…' : ''), 'press-excerpt'));
  if (post.reward) content.append(portalElement('p', `Вознаграждение · ${post.reward}`, 'press-reward'));
  article.append(content);
  if (post.kind === 'article' && (post.image_mime || post.image_ref)) {
    const slot = portalElement('div', null, 'press-thumbnail');
    article.classList.add('has-photo');
    article.append(slot);
    if (thumbnailObserver) {
      thumbnails.set(slot, post);
      thumbnailObserver.observe(slot);
    } else loadThumbnail(slot, post);
  }
  return article;
}

async function loadPosts(append = false) {
  const request = ++loadRequest;
  if (!append) {
    thumbnailObserver?.disconnect();
    feed.dataset.kind = kind;
    feed.replaceChildren();
    offset = 0;
    more.hidden = true;
  }
  more.disabled = true;
  status.textContent = 'Загрузка публикаций…';
  try {
    const response = await requestData('object6_press', {
      query: {
        select: 'id,kind,title,body,image_ref,image_mime,photo_caption,author_name,reward,published_at,revision',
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
reader.addEventListener('close', () => {
  if (reader.open) return;
  readerRequest++;
  viewedPost = undefined;
  syncPermission();
  byId('pressReadImage').replaceChildren();
});
fileInput.addEventListener('change', syncPreview);
imageRef.addEventListener('input', syncCaptionField);
clearUploaded.addEventListener('change', syncCaptionField);
previewImage.addEventListener('error', () => {
  if (!previewUrl) return;
  previewImage.hidden = true;
  fileInput.setCustomValidity('Файл не удалось открыть как изображение.');
  fileInput.reportValidity();
});
byId('pressRemoveImage').addEventListener('click', () => {
  fileInput.value = '';
  syncPreview();
  fileInput.focus();
});
compose.addEventListener('close', () => {
  if (compose.open) return;
  fileInput.value = '';
  syncPreview();
});
function openComposer(post) {
  if (compose.open || submit.disabled) return;
  composing = post?.kind || kind;
  editingPost = post;
  form.reset();
  if (post) {
    form.elements.namedItem('title').value = post.title;
    form.elements.namedItem('body').value = post.body;
    imageRef.value = post.image_ref || '';
    form.elements.namedItem('reward').value = post.reward || '';
    photoCaption.value = post.photo_caption || '';
  }
  anonymousField.hidden = Boolean(post);
  syncPreview();
  feedback.textContent = '';
  byId('pressComposeTitle').textContent = post ? editLabel[composing] : createLabel[composing];
  submit.textContent = post ? 'Сохранить изменения' : 'Опубликовать';
  const reward = byId('pressRewardField');
  reward.hidden = reward.querySelector('input').disabled = composing === 'article';
  compose.showModal();
}

create.addEventListener('click', () => {
  if (!create.hidden) openComposer();
});
edit.addEventListener('click', () => {
  if (!edit.hidden && reader.open) openComposer(viewedPost);
});
deletePost.addEventListener('click', () => {
  if (deletePost.hidden || !reader.open || deleteDialog.open || deleteSubmit.disabled) return;
  deletingPost = viewedPost;
  const noun = deletingPost.kind === 'article' ? 'статью' : 'объявление';
  byId('pressDeleteTitle').textContent = `Удалить ${noun}?`;
  byId('pressDeleteMessage').textContent = `«${deletingPost.title}» будет удалено из ленты без возможности восстановления.`;
  deleteStatus.textContent = '';
  deleteDialog.showModal();
});
byId('pressCancelDelete').addEventListener('click', () => deleteDialog.close());
deleteDialog.addEventListener('cancel', event => {
  if (deleteSubmit.disabled) event.preventDefault();
});
deleteForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (deleteSubmit.disabled || !deleteDialog.open || deletePost.hidden) return;
  const post = deletingPost;
  const buttons = deleteDialog.querySelectorAll('button');
  buttons.forEach(button => { button.disabled = true; });
  deleteStatus.textContent = 'Удаление…';
  try {
    await portalRpc('press_delete_post', { p_id: post.id, p_kind: post.kind, p_revision: post.revision });
    deleteDialog.close();
    if (reader.open && viewedPost?.id === post.id) reader.close();
    await loadPosts();
  } catch (error) {
    deleteStatus.textContent = {
      press_forbidden: 'У вашей роли нет права удалить эту публикацию.',
      press_edit_conflict: 'Публикация уже изменена. Откройте актуальную версию из ленты.',
      press_post_missing: 'Публикация уже недоступна.',
      session_expired: 'Сессия истекла. Войдите в Сеть снова.'
    }[error.message] || 'Удалить публикацию не удалось. Повторите попытку.';
    if (error.message === 'press_edit_conflict' || error.message === 'press_post_missing') loadPosts();
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled) return;
  const values = new FormData(form);
  const file = fileInput.files[0];
  const token = getNetworkSession();
  const post = editingPost;
  const picture = values.get('image_ref')?.trim() || '';
  if (picture && !imageUrl(picture)) {
    feedback.textContent = 'Укажите ссылку HTTPS или ID файла Google Диска.';
    return;
  }
  submit.disabled = true;
  feedback.textContent = post ? 'Сохранение…' : 'Публикация…';
  try {
    const data = file ? await encodeImage(file) : null;
    if (!compose.open || getNetworkSession() !== token) return;
    const publication = {
      p_kind: composing,
      p_title: values.get('title'),
      p_body: values.get('body'),
      p_image_ref: picture,
      p_reward: values.get('reward'),
      p_photo_caption: values.get('photo_caption'),
      p_mime: file?.type ?? null,
      p_data: data
    };
    if (post) {
      const updated = await portalRpc('press_update_with_caption', {
        ...publication,
        p_id: post.id,
        p_revision: post.revision,
        p_clear_image: !file && !picture && (values.has('clear_image') || Boolean(post.image_ref))
      }, token, file ? 30000 : 10000);
      if (reader.open && viewedPost?.id === post.id) readPost(updated);
    } else {
      await portalRpc('press_publish_with_caption', { ...publication, p_anonymous: values.has('anonymous') }, token, file ? 30000 : 10000);
    }
    compose.close();
    await loadPosts();
  } catch (error) {
    feedback.textContent = {
      press_forbidden: 'У вашей роли нет права на эту публикацию.',
      press_invalid_post: 'Проверьте заголовок, текст и остальные поля.',
      press_invalid_image: 'Проверьте формат и размер изображения. Допустимы JPEG, PNG и WebP до 2 МБ.',
      press_invalid_caption: 'Подпись к фото должна быть не длиннее 240 символов.',
      press_edit_conflict: 'Публикация уже изменена. Скопируйте свой текст, закройте форму и откройте актуальную версию из ленты.',
      press_post_missing: 'Публикация больше недоступна.',
      session_expired: 'Сессия истекла. Войдите в Сеть снова.'
    }[error.message] || (post ? 'Сохранить изменения не удалось. Повторите попытку.' : 'Опубликовать запись не удалось. Повторите попытку.');
    if (error.message === 'press_edit_conflict' || error.message === 'press_post_missing') loadPosts();
  } finally {
    submit.disabled = false;
  }
});

window.addEventListener('network-session-change', () => {
  permissionRequest++;
  roles = [];
  printStatus.textContent = '';
  syncPermission();
  if (compose.open && !getNetworkSession()) compose.close();
  if (deleteDialog.open && !getNetworkSession()) deleteDialog.close();
  if (!page.hidden) refreshPermission();
});
function openPress() {
  refreshPermission();
  loadPosts();
}
window.addEventListener('network-tab-change', event => { if (event.detail === 'press') openPress(); });
window.addEventListener('focus', () => { if (!page.hidden) refreshPermission(); });
if (!page.hidden) openPress();
