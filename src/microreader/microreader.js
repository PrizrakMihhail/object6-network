(() => {
  const byId = id => document.getElementById(id);
  const slides = JSON.parse(byId('microreaderCatalog')?.textContent || '[]');
  const dialog = byId('microreaderDialog');
  const machine = dialog.querySelector('.microreader-machine');
  const warmup = byId('microreaderWarmup');
  const glass = warmup.parentElement;
  let image = byId('clippingImage');
  const title = byId('clippingTitle');
  const caption = byId('clippingCaption');
  const counter = byId('clippingCounter');
  const dots = byId('clippingDots');
  const lampStatus = byId('lampStatus');
  const openButton = byId('microreaderButton');
  const closeButton = byId('closeMicroreader');
  const previous = byId('previousClipping');
  const next = byId('nextClipping');
  const warmupDuration = 8000;
  machine.style.setProperty('--microreader-warmup-duration', `${warmupDuration}ms`);
  const loads = new Map();
  let current = 0;
  let warming = false;
  let warmupTimer;
  let preloadRun = 0;
  let renderVersion = 0;
  let failureTimer;
  let restoreTimer;

  dots.innerHTML = slides.map((_, i) =>
    `<button type="button" aria-label="Открыть вырезку ${i + 1}" data-slide="${i}"></button>`
  ).join('');

  function loadSlide(index) {
    if (!loads.has(index)) {
      const photo = new Image();
      photo.decoding = 'async';
      photo.src = slides[index].src;
      loads.set(index, photo.decode().then(() => photo).catch(error => {
        loads.delete(index);
        throw error;
      }));
    }
    return loads.get(index);
  }

  async function preloadSlides() {
    // Start with the selected page and use a second queue for later pages.
    const order = slides.map((_, offset) => (current + offset) % slides.length);
    const first = order.shift();
    if (first === undefined) return;
    const run = ++preloadRun;
    const preload = index => loadSlide(index).catch(() => { /* The reader can retry on selection. */ });
    const drain = async () => {
      while (order.length && run === preloadRun && dialog.open) await preload(order.shift());
    };
    await Promise.all([preload(first).then(drain), drain()]);
  }

  function setNavigation(enabled) {
    previous.disabled = next.disabled = !enabled;
    dots.querySelectorAll('button').forEach(dot => { dot.disabled = !enabled; });
  }

  async function show(index) {
    if (warming) return;
    const version = ++renderVersion;
    if (!slides.length) {
      title.textContent = 'АРХИВ ПУСТ';
      caption.textContent = 'НЕТ ГАЗЕТНЫХ ВЫРЕЗОК';
      counter.textContent = '00 / 00';
      setNavigation(false);
      return;
    }

    current = (index + slides.length) % slides.length;
    const slide = slides[current];
    image.hidden = true;
    title.textContent = slide.title;
    counter.textContent = `${String(current + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`;
    dots.querySelectorAll('button').forEach((dot, i) => {
      const active = i === current;
      dot.classList.toggle('active', active);
      dot.setAttribute('aria-current', String(active));
    });
    caption.textContent = 'ЗАГРУЗКА ВЫРЕЗКИ…';
    try {
      const photo = await loadSlide(current);
      if (!dialog.open || version !== renderVersion) return;
      if (photo !== image) image.replaceWith(photo);
      image = photo;
      photo.id = 'clippingImage';
      photo.alt = `${slide.title}. Газетная вырезка ${current + 1} из ${slides.length}`;
      photo.hidden = false;
      caption.textContent = slide.caption;
    } catch {
      if (dialog.open && version === renderVersion) caption.textContent = 'НЕ УДАЛОСЬ ЗАГРУЗИТЬ ВЫРЕЗКУ';
    }
  }

  function setLamp(stable) {
    const recovering = stable && dialog.open && machine.classList.contains('lamp-failure');
    machine.classList.toggle('lamp-failure', !stable);
    machine.classList.toggle('lamp-recovery', recovering);
    lampStatus.innerHTML = `<i></i> ЛАМПА: ${stable ? 'СТАБИЛЬНО' : 'НЕ СТАБИЛЬНО'}`;
  }

  function scheduleFailure() {
    failureTimer = setTimeout(() => {
      if (!dialog.open) return;
      setLamp(false);
      restoreTimer = setTimeout(() => {
        setLamp(true);
        scheduleFailure();
      }, 2000);
    }, 10000 + Math.random() * 10000);
  }

  openButton.addEventListener('click', () => {
    if (dialog.open) return;
    dialog.showModal();
    warming = true;
    warmup.hidden = false;
    machine.classList.add('lamp-warming');
    image.hidden = true;
    setNavigation(false);
    title.textContent = '';
    counter.textContent = '';
    lampStatus.innerHTML = '<i></i> ЛАМПА: РАЗОГРЕВ';
    caption.textContent = 'РАЗОГРЕВ ЛАМПЫ…';
    preloadSlides();
    warmupTimer = setTimeout(() => {
      if (!dialog.open) return;
      warming = false;
      warmup.hidden = true;
      machine.classList.remove('lamp-warming');
      setLamp(true);
      setNavigation(slides.length > 1);
      show(current);
      if (slides.length) scheduleFailure();
    }, warmupDuration);
    closeButton.focus();
  });
  closeButton.addEventListener('click', () => dialog.close());
  previous.addEventListener('click', () => show(current - 1));
  next.addEventListener('click', () => show(current + 1));
  dots.addEventListener('click', event => {
    const dot = event.target.closest('[data-slide]');
    if (dot) show(Number(dot.dataset.slide));
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    clearTimeout(warmupTimer);
    clearTimeout(failureTimer);
    clearTimeout(restoreTimer);
    preloadRun++;
    renderVersion++;
    warming = false;
    warmup.hidden = true;
    machine.classList.remove('lamp-warming');
    setLamp(true);
    openButton.focus();
  });
  glass.addEventListener('animationend', event => {
    if (event.target === image) machine.classList.remove('lamp-recovery');
  });
  dialog.addEventListener('keydown', event => {
    const pageByKey = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: slides.length - 1 };
    if (warming || !slides.length || !Object.hasOwn(pageByKey, event.key)) return;
    event.preventDefault();
    show(pageByKey[event.key]);
  });
})();
