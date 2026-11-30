import { getNetworkSession } from './network-session.js';
import { requestData } from './supabase-api.js';

const errorMessages = {
  hack_target_not_found: 'Персонаж не найден.',
  hack_target_ambiguous: 'Найдено несколько персонажей. Укажите позывной или номер документа.',
  hack_self_target: 'Нельзя взломать профиль своего персонажа.',
  hack_invalid_guess: 'Выберите слово из текущего дампа.',
  hack_hint_unavailable: 'На этой сложности такой подсказки нет.',
  hack_hint_no_candidates: 'В дампе не осталось вариантов, которые можно исключить.',
  character_unassigned: 'Для взлома нужен подтверждённый персонаж.',
  character_inactive: 'Этот персонаж сейчас неактивен.',
  session_expired: 'Сессия истекла. Войдите снова.',
  service_unavailable: 'Служба взлома недоступна.'
};

const dateFormat = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' });
const dumpRows = 16;
const rowWidth = 22;
const dumpSymbols = '!@#$%^&*()-_=+[]{};:,.<>?/|';

function dumpNoise(row, start, length) {
  return Array.from({ length }, (_, index) => {
    const position = start + index;
    return dumpSymbols[(row * 11 + position * 7 + position * position) % dumpSymbols.length];
  }).join('');
}

async function requestHack(command, parameters) {
  const response = await requestData(`rpc/object6_${command}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(parameters),
    timeout: 10000
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result?.code === 'PGRST202' ? 'service_unavailable' : result?.message);
  }
  return result;
}

const stylesheet = document.createElement('link');
stylesheet.rel = 'stylesheet';
stylesheet.href = new URL('./character-hack.css', import.meta.url).href;
document.head.append(stylesheet);

function createCharacterHack() {
  const dialog = document.createElement('dialog');
  dialog.className = 'character-hack-dialog';
  dialog.setAttribute('aria-labelledby', 'characterHackTitle');
  dialog.innerHTML = `
    <header>
      <h2 id="characterHackTitle">Взлом персонажа</h2>
      <button type="button" data-hack-close aria-label="Закрыть взлом">×</button>
    </header>
    <form class="character-hack-target">
      <label>Имя, позывной или номер документа
        <input name="character" type="text" autocomplete="off" maxlength="120" required>
      </label>
      <button type="submit">Взломать</button>
    </form>
    <p class="character-hack-summary" data-hack-count></p>
    <div data-hack-panel hidden>
      <div class="character-hack-intro">
        <p data-hack-lives><span data-hack-life-count></span><span data-hack-blocks aria-hidden="true"></span></p>
        <p>Совпадение — число букв на правильных позициях.</p>
        <p data-hack-hint-guide hidden></p>
      </div>
      <div class="character-hack-grid">
        <section class="character-hack-memory" aria-label="Дамп памяти"></section>
        <aside class="character-hack-log" aria-label="Журнал сеанса">
          <h3>Журнал сеанса</h3>
          <ol data-hack-history aria-label="Ответы"></ol>
          <p role="status" tabindex="-1"></p>
        </aside>
      </div>
    </div>
  `;
  document.body.append(dialog);

  const form = dialog.querySelector('form');
  const input = form.elements.namedItem('character');
  const submit = form.querySelector('button[type="submit"]');
  const count = dialog.querySelector('[data-hack-count]');
  const panel = dialog.querySelector('[data-hack-panel]');
  const lifeCount = dialog.querySelector('[data-hack-life-count]');
  const blocks = dialog.querySelector('[data-hack-blocks]');
  const status = dialog.querySelector('[role="status"]');
  const memory = dialog.querySelector('.character-hack-memory');
  const history = dialog.querySelector('[data-hack-history]');
  const hintGuide = dialog.querySelector('[data-hack-hint-guide]');
  let currentRequest = null;
  let opener;

  function showStatus(message = '', isError = false) {
    status.textContent = message;
    status.toggleAttribute('data-error', isError);
  }

  function updateAttempts(state) {
    const deadline = state.resets_at && dateFormat.format(new Date(state.resets_at));
    count.textContent = `Уровень хакера: ${state.hacker_level}. Запусков взлома осталось: ${state.remaining} из ${state.attempts}.`
      + (deadline ? ` Обновление в ${deadline}.` : '');
    lifeCount.textContent = state.lives
      ? `Жизни: ${state.lives_remaining} из ${state.lives}. Длина слова: ${state.word_length}.`
      : '';
    blocks.textContent = Array.from({ length: state.lives || 0 }, (_, index) =>
      index < state.lives_remaining ? '■' : '□').join(' ');
  }

  function setBusy(busy) {
    submit.disabled = busy;
    for (const button of memory.querySelectorAll('button:not([data-used])')) button.disabled = busy;
  }

  async function execute(command, parameters, render) {
    if (currentRequest) return;
    const token = getNetworkSession();
    if (!token) {
      showStatus(errorMessages.session_expired, true);
      return;
    }
    const request = {};
    currentRequest = request;
    setBusy(true);
    dialog.setAttribute('aria-busy', 'true');
    try {
      const result = await requestHack(command, { p_token: token, ...parameters });
      if (currentRequest === request && token === getNetworkSession() && dialog.open) {
        updateAttempts(result);
        render(result);
      }
    } catch (error) {
      if (currentRequest === request && token === getNetworkSession() && dialog.open) {
        showStatus(errorMessages[error.message] || 'Не удалось связаться с сервером. Попробуйте ещё раз.', true);
      }
    } finally {
      if (currentRequest === request) {
        currentRequest = null;
        setBusy(false);
        dialog.removeAttribute('aria-busy');
      }
    }
  }

  function renderDump(state = {}) {
    const locked = state.status !== 'challenge';
    memory.toggleAttribute('data-locked', locked);
    const guesses = new Map((state.guesses || []).map(({ word, likeness }) => [word, likeness]));
    const words = new Map((state.candidates || []).map((word, index) => [(index * 5 + 3) % dumpRows, word]));
    const hints = state.hints;
    const excluded = new Set(hints?.excluded || []);
    const tokens = [];
    if (hints?.reveal_available) {
      tokens.push({ text: '(+)', kind: 'reveal', label: 'Открыть одну букву', used: Boolean(hints.revealed) });
    }
    if (hints?.elimination_limit) {
      const label = hints.elimination_limit === 1 ? 'Исключить одно слово' : 'Исключить до двух слов';
      tokens.push({ text: '[-]', kind: 'exclude', label, used: excluded.size > 0 });
    }
    const emptyRows = Array.from({ length: dumpRows }, (_, index) => index).filter(index => !words.has(index));
    const hintSlots = new Map(tokens.map((token, index) => [emptyRows[index], token]));
    hintGuide.hidden = !hints || locked;
    hintGuide.textContent = tokens.length
      ? tokens.map(token => `${token.text} ${token.label}`).join(' · ')
      : 'На этой сложности подсказок нет.';

    const rows = Array.from({ length: dumpRows }, (_, index) => {
      const row = document.createElement('div');
      row.className = 'character-hack-row';
      const address = document.createElement('span');
      address.className = 'character-hack-address';
      address.textContent = `0x${(0xF400 + index * rowWidth).toString(16).toUpperCase()}`;
      address.setAttribute('aria-hidden', 'true');
      row.append(address);
      const stream = document.createElement('span');
      const noise = (start, length) => {
        const fragment = document.createElement('span');
        fragment.textContent = dumpNoise(index, start, length);
        fragment.setAttribute('aria-hidden', 'true');
        stream.append(fragment);
      };
      const word = words.get(index);
      const hint = hintSlots.get(index);
      const text = word || hint?.text;
      if (text) {
        const offset = (index * 7) % (Math.max(0, rowWidth - text.length) + 1);
        const used = guesses.has(word) || excluded.has(word) || hint?.used;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.toggleAttribute('data-used', used || locked);
        button.disabled = true;
        if (hint) button.setAttribute('aria-label', hint.label);
        else if (guesses.has(word)) button.setAttribute('aria-label', `${word}, совпадение ${guesses.get(word)} из ${word.length}`);
        else if (excluded.has(word)) button.setAttribute('aria-label', `${word}, исключено подсказкой`);
        button.addEventListener('click', () => {
          button.setAttribute('data-pending', '');
          const parameters = { p_challenge: state.challenge_id };
          const request = hint
            ? execute('hack_hint', { ...parameters, p_kind: hint.kind }, result => renderChallenge(result, hint.kind))
            : execute('hack_guess', { ...parameters, p_guess: word }, renderChallenge);
          request.finally(() => button.removeAttribute('data-pending'));
        });
        noise(0, offset);
        stream.append(button);
        noise(offset + text.length, Math.max(0, rowWidth - offset - text.length));
      } else noise(0, rowWidth);
      row.append(stream);
      return row;
    });
    memory.replaceChildren(...rows);
    const entries = Array.from(guesses, ([word, likeness]) => `${word} · совпадение ${likeness}/${word.length}`);
    if (hints?.revealed) entries.push(`Буква ${hints.revealed.letter} на позиции ${hints.revealed.position}`);
    if (excluded.size) entries.push(`Исключены: ${[...excluded].join(', ')}`);
    history.replaceChildren(...entries.map(entry => {
      const item = document.createElement('li');
      item.textContent = entry;
      return item;
    }));
  }

  function renderChallenge(state, usedHint) {
    renderDump(state);
    if (state.status === 'success') {
      const { name, faction } = state.dossier;
      showStatus(`Взлом выполнен. Персонаж: ${name}. Фракция: ${faction || 'не указана'}.`);
    } else if (state.status === 'impossible') {
      showStatus('Этот профиль невозможно взломать.', true);
    } else if (state.status === 'exhausted') {
      showStatus('Запуски взлома закончились. Дождитесь их обновления.', true);
    } else if (state.status === 'failed') {
      showStatus(state.remaining > 0
        ? 'Жизни закончились. Нажмите «Взломать», чтобы начать новый сеанс.'
        : 'Жизни и запуски взлома закончились. Дождитесь их обновления.', true);
    } else if (state.status === 'stale') {
      showStatus('Дамп устарел. Запросите новый.', true);
    } else if (usedHint === 'reveal' && state.hints?.revealed) {
      const { position, letter } = state.hints.revealed;
      showStatus(`Открыта буква ${letter} на позиции ${position}.`);
    } else if (usedHint === 'exclude' && state.hints?.excluded?.length) {
      showStatus(`Исключены из дампа: ${state.hints.excluded.join(', ')}.`);
    } else {
      const lastGuess = state.guesses?.at(-1);
      showStatus(lastGuess
        ? `${lastGuess.word}: совпадение ${lastGuess.likeness}/${lastGuess.word.length}.`
        : `Сложность: ${state.difficulty}. Найдите кодовое слово в дампе.`);
    }
    status.focus();
  }

  dialog.querySelector('[data-hack-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    currentRequest = null;
    setBusy(false);
    dialog.removeAttribute('aria-busy');
    if (opener?.isConnected) opener.focus();
    opener = null;
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!input.value.trim()) {
      showStatus('Введите имя, позывной или номер документа.', true);
      return;
    }
    panel.hidden = false;
    lifeCount.textContent = blocks.textContent = '';
    showStatus('Запрашиваем дамп…');
    renderDump();
    execute('hack_start', { p_target: input.value.trim() }, renderChallenge);
  });

  return button => {
    if (dialog.open) return;
    opener = button;
    form.reset();
    input.value = button.dataset.hackTarget ?? '';
    panel.hidden = true;
    count.textContent = '';
    dialog.showModal();
    input.focus();
    execute('hack_status', {}, () => {});
  };
}

let openCharacterHack;
document.addEventListener('click', event => {
  const button = event.target instanceof Element && event.target.closest('button[data-character-hack]');
  if (!button) return;
  event.preventDefault();
  openCharacterHack ??= createCharacterHack();
  openCharacterHack(button);
});
