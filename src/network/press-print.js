const logoUrl = new URL('../assets/press/glas-frisiti.png', import.meta.url);
const printDate = new Intl.DateTimeFormat('ru', { dateStyle: 'long' });

async function loadImage(image, src) {
  image.referrerPolicy = 'no-referrer';
  image.src = src;
  let timer;
  try {
    await Promise.race([
      image.decode(),
      new Promise((_, reject) => { timer = setTimeout(reject, 5000); })
    ]);
    return true;
  } catch {
    image.removeAttribute('src');
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function pressSignature(post) {
  return ['Глас Фрисити', post.author_name].filter(Boolean).join(' — ');
}

async function fillPhoto(figure, source, caption) {
  const src = await source.catch(() => null);
  const image = figure.querySelector('img');
  if (!src || !(await loadImage(image, src))) return;
  const width = Math.min(75, 90 * image.naturalWidth / image.naturalHeight);
  figure.style.setProperty('--photo-width', `${width}mm`);
  const label = figure.querySelector('figcaption');
  label.textContent = caption || '';
  label.hidden = !caption;
  figure.hidden = false;
}

export async function makePressPrintSheet(post, photoSource) {
  const template = document.getElementById('pressPrintTemplate');
  const sheet = document.importNode(template.content.firstElementChild, true);
  sheet.querySelector('[data-print-title]').textContent = post.title;
  sheet.querySelector('[data-print-signature]').textContent = pressSignature(post);
  sheet.querySelector('[data-print-date]').textContent = `Фрисити, ${printDate.format(new Date(post.published_at))}`;

  const copy = sheet.querySelector('[data-print-copy]');
  const paragraphs = post.body.trim().split(/\r?\n(?:[^\S\r\n]*\r?\n)+/);
  for (const [index, text] of paragraphs.entries()) {
    const paragraph = document.createElement('p');
    if (index === 0) paragraph.className = 'press-print-lead';
    paragraph.textContent = text;
    copy.append(paragraph);
  }

  const logo = sheet.querySelector('[data-print-logo]');
  await Promise.all([
    loadImage(logo, logoUrl.href).then(loaded => { logo.hidden = !loaded; }),
    fillPhoto(sheet.querySelector('.press-print-photo'), photoSource, post.photo_caption)
  ]);
  return sheet;
}

export function printPressSheet(sheet, title) {
  const previousTitle = document.title;
  document.title = `${title} — Глас Фрисити`;
  document.body.append(sheet);
  document.body.classList.add('printing-press');
  const cleanup = () => {
    window.removeEventListener('afterprint', cleanup);
    sheet.remove();
    document.body.classList.remove('printing-press');
    document.title = previousTitle;
  };
  window.addEventListener('afterprint', cleanup);
  try {
    window.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
