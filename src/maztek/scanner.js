import { listenForCode, scannerSupport } from './scanner-input.js';

const scanDuration = 4000;
const root = document.getElementById('scanner');
const modes = document.getElementById('labScannerModes');
const connectButton = document.getElementById('labScannerConnect');
const startButton = document.getElementById('labScannerStart');
const receiverStatus = document.getElementById('labScannerReceiver');
const scanStatus = document.getElementById('labScannerStatus');
const display = document.getElementById('labScannerDisplay');
const resultOutput = document.getElementById('labScannerCode');

const sources = {
  nfc: {
    connect: 'Включить приём NFC',
    connecting: 'Запуск приёма NFC…',
    disconnect: 'Остановить приём NFC',
    idle: 'Включите приём, затем поднесите метку к телефону.',
    listening: 'Приём включён. Поднесите NFC-метку к телефону.',
    failed: 'Не удалось включить приём NFC. Проверьте, включён ли NFC на телефоне.'
  },
  bluetooth: {
    connect: 'Подключить Bluetooth',
    connecting: 'Подключение по Bluetooth…',
    disconnect: 'Отключить Bluetooth',
    idle: 'Подключите устройство, которое передаёт код.',
    listening: 'Устройство подключено. Ожидание данных…',
    failed: 'Не удалось подключиться. Проверьте, включены ли Bluetooth и устройство.'
  }
};

const mobileDevice = /Android|iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
let mode = navigator.userAgentData?.mobile || mobileDevice ? 'nfc' : 'bluetooth';
let unavailable = '';
let receiverMessage = '';
let receiver = null;
let listening = false;
let pendingCode = null;
let scanningCode = null;
let result = null;
let scanTimer = null;

function render() {
  const scanning = scanTimer !== null;
  const ready = pendingCode !== null;
  const complete = result !== null;
  const connecting = receiver !== null && !listening;
  const source = sources[mode];

  root.dataset.scanState = scanning ? 'scanning' : ready ? 'ready' : complete ? 'complete' : 'waiting';
  modes.disabled = scanning;
  connectButton.disabled = Boolean(unavailable) || connecting || scanning;
  connectButton.textContent = connecting ? source.connecting : listening ? source.disconnect : source.connect;
  startButton.disabled = !ready || scanning;

  const receiverText = unavailable || receiverMessage;
  if (receiverStatus.textContent !== receiverText) receiverStatus.textContent = receiverText;

  let phase = 'Ожидание кода';
  if (scanning) phase = 'Выполняется сканирование…';
  else if (ready) phase = complete ? 'Получен следующий код' : 'Код получен. Можно сканировать';
  else if (complete) phase = 'Сканирование завершено';
  if (scanStatus.textContent !== phase) scanStatus.textContent = phase;

  if (resultOutput.textContent !== (result ?? '')) resultOutput.textContent = result ?? '';
}

function stopReceiver() {
  const previous = receiver;
  receiver = null;
  listening = false;
  previous?.abort();
}

function resetScanner() {
  stopReceiver();
  clearTimeout(scanTimer);
  scanTimer = null;
  scanningCode = null;
  pendingCode = null;
  result = null;
  unavailable = scannerSupport(mode);
  receiverMessage = sources[mode].idle;
  render();
}

function startupError(error, source) {
  if (error.name === 'ScannerInputError') return error.message;
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return 'Разрешите доступ к устройству в браузере.';
  if (mode === 'bluetooth' && error.name === 'NotFoundError') return 'Устройство не выбрано. Подключение можно повторить.';
  return source.failed;
}

connectButton.addEventListener('click', async () => {
  const source = sources[mode];
  if (receiver) {
    stopReceiver();
    receiverMessage = source.idle;
    render();
    return;
  }

  const attempt = new AbortController();
  receiver = attempt;
  receiverMessage = source.connecting;
  render();

  try {
    await listenForCode(mode, {
      signal: attempt.signal,
      service: root.dataset.bluetoothService,
      characteristic: root.dataset.bluetoothCharacteristic,
      onCode(code) {
        if (receiver !== attempt) return;
        receiverMessage = source.listening;
        if (code !== scanningCode) pendingCode = code;
        render();
      },
      onError(message) {
        if (receiver !== attempt) return;
        receiverMessage = message;
        render();
      },
      onDisconnect() {
        if (receiver !== attempt) return;
        stopReceiver();
        receiverMessage = 'Связь с устройством потеряна. Подключите его снова.';
        render();
      }
    });
    if (receiver !== attempt) return;
    listening = true;
    receiverMessage = source.listening;
    render();
  } catch (error) {
    if (receiver !== attempt) return;
    stopReceiver();
    receiverMessage = startupError(error, source);
    render();
  }
});

startButton.addEventListener('click', () => {
  if (scanTimer !== null || pendingCode === null) return;

  scanningCode = pendingCode;
  pendingCode = null;
  result = null;
  scanTimer = setTimeout(() => {
    result = scanningCode;
    scanningCode = null;
    scanTimer = null;
    render();
  }, scanDuration);
  render();
  display.scrollIntoView({ block: 'nearest' });
});

modes.addEventListener('change', event => {
  mode = event.target.value;
  resetScanner();
});

window.addEventListener('hashchange', () => {
  if (location.hash !== '#scanner') resetScanner();
});
window.addEventListener('pagehide', resetScanner);

root.style.setProperty('--lab-scan-duration', `${scanDuration}ms`);
modes.querySelector(`[value="${mode}"]`).checked = true;
resetScanner();
