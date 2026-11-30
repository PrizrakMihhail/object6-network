const levels = [
  { needed: 4, errors: 6, cycle: 3400, window: .27 },
  { needed: 5, errors: 5, cycle: 3150, window: .23 },
  { needed: 6, errors: 5, cycle: 2850, window: .19 },
  { needed: 7, errors: 4, cycle: 2530, window: .16 },
  { needed: 8, errors: 4, cycle: 2240, window: .125 },
];

export const interceptGame = {
  id: 'frame-intercept',
  title: 'Перехват кадров',
  category: 'Синхронизация',
  summary: 'Сними фрагменты с бегущей ленты данных.',
  instructions: 'Нажимай «Захватить», когда белый курсор входит в выделенное окно. С каждым удачным захватом окно перемещается. Вне окна теряется одна попытка, но пропуск прохода её не расходует. Кнопка работает и с клавиатуры.',
  start({ mount, level, finish }) {
    const spec = levels[level - 1];
    const game = document.createElement('div');
    game.className = 'hack-intercept';
    game.innerHTML = `
      <div class="hack-intercept-score">
        <span>Кадры <b></b></span>
        <span>Попытки <b></b></span>
      </div>
      <div class="hack-intercept-track" aria-hidden="true">
        <span class="hack-intercept-band"></span>
        <span class="hack-intercept-cursor"></span>
      </div>
      <div class="hack-intercept-frames" aria-hidden="true"></div>
      <div class="hack-actions"><button type="button" class="hack-button hack-primary">Захватить</button></div>
      <p class="hack-game-message" role="status">Канал открыт. Жди входа курсора в окно.</p>
    `;
    const [frameCount, errorCount] = game.querySelectorAll('.hack-intercept-score b');
    const track = game.querySelector('.hack-intercept-track');
    const frameStrip = game.querySelector('.hack-intercept-frames');
    const message = game.querySelector('.hack-game-message');
    const capture = game.querySelector('button');
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const symbols = '⊕ ◇ ⌁ ⊞ ⊙ △ □ ✧'.split(' ');
    const frames = Array.from({ length: spec.needed }, () => {
      const frame = document.createElement('span');
      frame.textContent = '·';
      return frame;
    });
    frameStrip.append(...frames);
    mount.append(game);

    let captured = 0;
    let remaining = spec.errors;
    let bandStart;
    let started;
    let previousCapture = -Infinity;
    let animation;
    let stopped = false;

    function updateCounts() {
      frameCount.textContent = `${captured} / ${spec.needed}`;
      errorCount.textContent = remaining;
    }

    function nextBand(now) {
      bandStart = .08 + Math.random() * (.84 - spec.window);
      started = now;
      track.style.setProperty('--band-start', `${bandStart * 100}%`);
      track.style.setProperty('--band-width', `${spec.window * 100}%`);
    }

    function cursorAt(now) {
      return ((now - started) % spec.cycle) / spec.cycle;
    }

    function inBand(cursor) {
      return cursor >= bandStart && cursor <= bandStart + spec.window;
    }

    function draw(now) {
      const cursor = cursorAt(now);
      const point = reduceMotion ? Math.round(cursor * 40) / 40 : cursor;
      track.style.setProperty('--cursor', `${point * 100}%`);
      track.toggleAttribute('data-ready', inBand(cursor));
      animation = requestAnimationFrame(draw);
    }

    function stop() {
      stopped = true;
      cancelAnimationFrame(animation);
      capture.removeEventListener('click', accept);
    }

    function end(success, text) {
      stop();
      capture.disabled = true;
      track.removeAttribute('data-ready');
      finish(success, text);
    }

    function accept() {
      const now = performance.now();
      if (stopped || now - previousCapture < 200) return;
      previousCapture = now;
      if (inBand(cursorAt(now))) {
        const frame = frames[captured];
        frame.textContent = symbols[Math.floor(Math.random() * symbols.length)];
        frame.dataset.received = 'true';
        captured++;
        updateCounts();
        if (captured === spec.needed) {
          end(true, 'Все кадры захвачены. Поток собран.');
          return;
        }
        message.textContent = 'Кадр принят. Окно сместилось.';
        message.dataset.tone = 'ok';
        nextBand(now);
      } else {
        remaining--;
        updateCounts();
        if (!remaining) {
          end(false, 'Приёмник исчерпал попытки.');
          return;
        }
        message.textContent = 'Курсор вне окна. Попытка потеряна.';
        message.dataset.tone = 'error';
      }
    }

    updateCounts();
    nextBand(performance.now());
    animation = requestAnimationFrame(draw);
    capture.addEventListener('click', accept);
    return stop;
  },
};
