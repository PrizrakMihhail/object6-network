import { getNetworkSession } from './network-session.js';
import { requestData } from './supabase-api.js';

const errorMessages = {
  hack_target_not_found: 'Персонаж не найден.',
  hack_target_ambiguous: 'Найдено несколько персонажей. Укажите позывной или номер документа.',
  hack_self_target: 'Нельзя взломать профиль своего персонажа.',
  hack_invalid_guess: 'Выберите слово из текущего дампа.',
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
      <button type="submit">Получить дамп</button>
    </form>
    <div class="character-hack-intro">
      <p>Совпадение — число букв на правильных позициях.</p>
      <p data-hack-attempts><span data-hack-count></span><span data-hack-blocks aria-hidden="true"></span></p>
    </div>
    <div class="character-hack-grid">
      <section class="character-hack-memory" aria-label="Дамп памяти"></section>
      <aside class="character-hack-log" aria-label="Журнал сеанса">
        <h3>Журнал сеанса</h3>
        <ol data-hack-history aria-label="Попытки"></ol>
        <p role="status" tabindex="-1"></p>
      </aside>
    </div>
  `;
  document.body.append(dialog);

  const form = dialog.querySelector('form');
  const input = form.elements.namedItem('character');
  const submit = form.querySelector('button[type="submit"]');
  const count = dialog.querySelector('[data-hack-count]');
  const blocks = dialog.querySelector('[data-hack-blocks]');
  const status = dialog.querySelector('[role="status"]');
  const memory = dialog.querySelector('.character-hack-memory');
  const history = dialog.querySelector('[data-hack-history]');
  let currentRequest = null;
  let opener;

  function showStatus(message = '', isError = false) {
    status.textContent = message;
    status.toggleAttribute('data-error', isError);
  }

  function updateAttempts(state) {
    const deadline = state.resets_at && dateFormat.format(new Date(state.resets_at));
    count.textContent = `Уровень хакера: ${state.hacker_level}. Попытки: ${state.remaining} из ${state.attempts}.`
      + (deadline ? ` Обновление в ${deadline}.` : '');
    blocks.textContent = Array.from({ length: state.attempts }, (_, index) => index < state.remaining ? '■' : '□').join(' ');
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
      if (word) {
        const offset = (index * 7) % (Math.max(0, rowWidth - word.length) + 1);
        const used = guesses.has(word);
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = word;
        button.toggleAttribute('data-used', used || locked);
        button.disabled = true;
        if (used) button.setAttribute('aria-label', `${word}, совпадение ${guesses.get(word)} из ${word.length}`);
        button.addEventListener('click', () => {
          button.setAttribute('data-pending', '');
          execute('hack_guess', { p_challenge: state.challenge_id, p_guess: word }, renderChallenge)
            .finally(() => button.removeAttribute('data-pending'));
        });
        noise(0, offset);
        stream.append(button);
        noise(offset + word.length, Math.max(0, rowWidth - offset - word.length));
      } else noise(0, rowWidth);
      row.append(stream);
      return row;
    });
    memory.replaceChildren(...rows);
    history.replaceChildren(...Array.from(guesses, ([word, likeness]) => {
      const item = document.createElement('li');
      item.textContent = `${word} · совпадение ${likeness}/${word.length}`;
      return item;
    }));
  }

  function renderChallenge(state) {
    renderDump(state);
    if (state.status === 'success') {
      const { name, faction } = state.dossier;
      showStatus(`Взлом выполнен. Персонаж: ${name}. Фракция: ${faction || 'не указана'}.`);
    } else if (state.status === 'impossible') {
      showStatus('Этот профиль невозможно взломать.', true);
    } else if (state.status === 'exhausted') {
      showStatus('Попытки закончились. Дождитесь их обновления.', true);
    } else if (state.status === 'stale') {
      showStatus('Дамп устарел. Запросите новый.', true);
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
    showStatus('Запрашиваем дамп…');
    renderDump();
    execute('hack_start', { p_target: input.value.trim() }, renderChallenge);
  });

  return button => {
    if (dialog.open) return;
    opener = button;
    form.reset();
    input.value = button.dataset.hackTarget ?? '';
    renderDump();
    count.textContent = blocks.textContent = '';
    showStatus('Укажите персонажа и запросите дамп.');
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
