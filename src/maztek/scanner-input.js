// The prototype uses Nordic UART Service and its TX characteristic by default.
const DEFAULT_BLUETOOTH_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const DEFAULT_BLUETOOTH_CHARACTERISTIC = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
const pendingBluetoothSetups = new WeakMap();

class ScannerInputError extends Error {
  name = 'ScannerInputError';
}

export function scannerSupport(mode) {
  if (!globalThis.isSecureContext) return 'Откройте страницу по HTTPS для доступа к считывателю.';

  if (mode === 'nfc') {
    return typeof globalThis.NDEFReader === 'function'
      ? ''
      : 'Для чтения NFC откройте лабораторию в Chrome на Android с включённым NFC.';
  }

  return typeof navigator.bluetooth?.requestDevice === 'function'
    ? ''
    : 'Для подключения Bluetooth откройте лабораторию в Chrome или Edge на компьютере с поддержкой Bluetooth Low Energy.';
}

export async function listenForCode(mode, options) {
  const unavailable = scannerSupport(mode);
  if (unavailable) throw new ScannerInputError(unavailable);

  options.signal.throwIfAborted();
  if (mode === 'nfc') return listenForNfcCode(options);
  return listenForBluetoothCode(options);
}

function decodeCode(data, encoding = 'utf-8') {
  if (!data?.byteLength) return null;

  // An NDEF UTF-16 record without a byte order mark uses big endian.
  let decoderEncoding = encoding;
  if (encoding === 'utf-16' || encoding === 'utf-16be') {
    const littleEndian = data.byteLength >= 2 && data.getUint16(0) === 0xfffe;
    decoderEncoding = littleEndian ? 'utf-16le' : 'utf-16be';
  }

  try {
    const code = new TextDecoder(decoderEncoding, { fatal: true }).decode(data);
    return code.trim() ? code : null;
  } catch {
    return null;
  }
}

async function listenForNfcCode({ signal, onCode, onError }) {
  const reader = new NDEFReader();

  function readTag(event) {
    for (const record of event.message.records) {
      if (record.recordType !== 'text') continue;

      const code = decodeCode(record.data, record.encoding ?? undefined);
      if (code !== null) {
        onCode(code);
        return;
      }
    }

    onError('На метке нет текстовой записи NDEF с кодом.');
  }

  function readError() {
    onError('Не удалось прочитать NFC-метку. Поднесите её ещё раз.');
  }

  reader.addEventListener('reading', readTag, { signal });
  reader.addEventListener('readingerror', readError, { signal });

  try {
    await reader.scan({ signal });
  } catch (error) {
    reader.removeEventListener('reading', readTag);
    reader.removeEventListener('readingerror', readError);
    throw error;
  }
}

async function listenForBluetoothCode({
  signal, onCode, onError, onDisconnect,
  service, characteristic,
}) {
  const serviceUuid = service || DEFAULT_BLUETOOTH_SERVICE;
  const characteristicUuid = characteristic || DEFAULT_BLUETOOTH_CHARACTERISTIC;
  const device = await navigator.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: [serviceUuid],
  });
  signal.throwIfAborted();

  const gatt = device.gatt;
  if (!gatt) throw new ScannerInputError('Устройство не поддерживает подключение по BLE GATT.');

  let codeCharacteristic;

  function receiveCode(event) {
    // The device sends one complete UTF-8 code in each notification.
    const code = decodeCode(event.target.value);
    if (code !== null) onCode(code);
    else onError('Устройство прислало пустой код или данные в другой кодировке.');
  }

  function releaseConnection() {
    codeCharacteristic?.removeEventListener('characteristicvaluechanged', receiveCode);
    device.removeEventListener('gattserverdisconnected', connectionLost);
    signal.removeEventListener('abort', releaseConnection);
    gatt.disconnect();
  }

  function connectionLost() {
    releaseConnection();
    if (onDisconnect) onDisconnect();
    else onError('Bluetooth-устройство отключилось.');
  }

  // Let any canceled setup finish and release the device before reconnecting.
  const previousSetup = pendingBluetoothSetups.get(gatt);
  let finishSetup;
  const setup = new Promise(resolve => { finishSetup = resolve; });
  pendingBluetoothSetups.set(gatt, setup);

  let startedSetup = false;
  try {
    if (previousSetup) await previousSetup;
    signal.throwIfAborted();
    startedSetup = true;
    signal.addEventListener('abort', releaseConnection, { once: true });
    await gatt.connect();
    signal.throwIfAborted();
    const codeService = await gatt.getPrimaryService(serviceUuid);
    signal.throwIfAborted();
    codeCharacteristic = await codeService.getCharacteristic(characteristicUuid);
    signal.throwIfAborted();

    const { notify, indicate } = codeCharacteristic.properties;
    if (!notify && !indicate) {
      throw new ScannerInputError('Характеристика Bluetooth не передаёт уведомления с кодом.');
    }

    codeCharacteristic.addEventListener('characteristicvaluechanged', receiveCode);
    await codeCharacteristic.startNotifications();
    signal.throwIfAborted();
    if (!gatt.connected) throw new ScannerInputError('Bluetooth-устройство отключилось при подключении.');
    device.addEventListener('gattserverdisconnected', connectionLost);
  } catch (error) {
    if (startedSetup && (!signal.aborted || gatt.connected)) releaseConnection();
    if (error.name === 'NotFoundError') {
      throw new ScannerInputError('У устройства нет настроенного сервиса или характеристики Bluetooth.', { cause: error });
    }
    throw error;
  } finally {
    if (pendingBluetoothSetups.get(gatt) === setup) pendingBluetoothSetups.delete(gatt);
    finishSetup();
  }
}
