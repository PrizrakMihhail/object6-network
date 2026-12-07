#include <Adafruit_PN532.h>
#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <SPI.h>
#include <U8g2lib.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <esp_random.h>
#include <time.h>

#if __has_include("checkpoint_config.h")
#include "checkpoint_config.h"
#else
#include "checkpoint_config.example.h"
#endif

namespace {

Adafruit_PN532 nfc(checkpoint::pinNfcCs, &SPI);
U8G2_SH1106_128X64_NONAME_F_HW_I2C display(
    U8G2_R0, U8X8_PIN_NONE, checkpoint::pinDisplayScl, checkpoint::pinDisplaySda);

constexpr time_t minimumValidTime = 1704067200; // 2024-01-01 UTC
constexpr char hexUpper[] = "0123456789ABCDEF";
constexpr char hexLower[] = "0123456789abcdef";

bool ready = false;
bool timeSyncStarted = false;
bool cardPresent = false;
uint8_t emptyPolls = 0;
uint32_t shownAt = 0;
bool showingResult = false;

void show(const char *first, const char *second = "") {
  display.clearBuffer();
  display.drawUTF8((128 - display.getUTF8Width(first)) / 2, 24, first);
  display.drawUTF8((128 - display.getUTF8Width(second)) / 2, 47, second);
  display.sendBuffer();
}

void showResult(const char *first, const char *second = "") {
  show(first, second);
  shownAt = millis();
  showingResult = true;
}

bool networkReady() {
  return WiFi.status() == WL_CONNECTED && time(nullptr) >= minimumValidTime;
}

void updateIdleScreen() {
  static int previousStatus = -1;
  const int status = cardPresent ? 3 : checkpoint::scanOnly ? 0 : networkReady() ? 1 : 2;
  if (!showingResult && status == previousStatus) return;
  showingResult = false;
  previousStatus = status;
  if (status == 0) show("Тест NFC", "Приложите карту");
  if (status == 1) show("КПП", "Приложите карту");
  if (status == 2) show("КПП", "Связь или часы");
  if (status == 3) show("Уберите карту");
}

void encodeHex(const uint8_t *bytes, size_t length, const char *alphabet, char *output) {
  for (size_t i = 0; i < length; ++i) {
    *output++ = alphabet[bytes[i] >> 4];
    *output++ = alphabet[bytes[i] & 15];
  }
  *output = '\0';
}

void createScanId(char (&id)[37]) {
  uint8_t bytes[16];
  esp_fill_random(bytes, sizeof(bytes));
  bytes[6] = (bytes[6] & 0x0F) | 0x40;
  bytes[8] = (bytes[8] & 0x3F) | 0x80;

  char hex[33];
  encodeHex(bytes, sizeof(bytes), hexLower, hex);
  snprintf(id, sizeof(id), "%.8s-%.4s-%.4s-%.4s-%.12s", hex, hex + 8, hex + 12, hex + 16, hex + 20);
}

bool displayDecision(const JsonDocument &response) {
  const char *result = response["result"] | "";
  if (strcmp(result, "exit_allowed") == 0) {
    const int minutes = response["max_time"] | 0;
    char limit[40];
    snprintf(limit, sizeof(limit), "Лимит %d мин", minutes);
    showResult("Выход разрешён", minutes > 0 && minutes <= 9999 ? limit : "");
  } else if (strcmp(result, "exit_denied_unexamined") == 0) {
    showResult("Выход запрещён", "Нужен осмотр");
  } else if (strcmp(result, "exit_denied_unwell") == 0) {
    showResult("Выход запрещён", "Нездоров");
  } else if (strcmp(result, "scan_cooldown") == 0) {
    const int seconds = response["retry_after_seconds"] | 0;
    if (seconds < 1 || seconds > 60) return false;
    char remaining[24];
    snprintf(remaining, sizeof(remaining), "%d сек", seconds);
    showResult("Повторите через", remaining);
  } else if (strcmp(result, "entry_allowed") == 0) {
    showResult("Вход разрешён");
  } else if (strcmp(result, "entry_late") == 0) {
    showResult("Вход разрешён", "В лазарет");
  } else if (strcmp(result, "already_outside") == 0) {
    showResult("Уже снаружи");
  } else if (strcmp(result, "already_inside") == 0) {
    showResult("Уже в зоне");
  } else {
    return false;
  }
  return true;
}

bool sendScan(const String &body) {
  WiFiClientSecure tls;
  tls.setCACert(checkpoint::apiRootCaPem);
  tls.setHandshakeTimeout(5);

  HTTPClient http;
  if (!http.begin(tls, checkpoint::apiUrl)) return false;
  http.setConnectTimeout(3500);
  http.setTimeout(8000);
  http.setReuse(false);
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Authorization", String("Bearer ") + checkpoint::readerToken);

  const int status = http.POST(body);
  JsonDocument response;
  bool parsed = false;
  if (status == HTTP_CODE_OK || status == HTTP_CODE_NOT_FOUND) {
    parsed = !deserializeJson(response, http.getString());
  }
  http.end();
  Serial.printf("Checkpoint HTTP: %d\n", status);

  if (status == HTTP_CODE_OK && parsed) return displayDecision(response);
  if (status == HTTP_CODE_NOT_FOUND && parsed && response["result"] == "card_unknown") {
    showResult("Карта неизвестна", "К оператору");
    return true;
  }
  if (status >= 400 && status < 500 && status != 408) {
    showResult("Ошибка КПП", "К оператору");
    return true;
  }
  return false;
}

void processCard(const uint8_t *uid, uint8_t length) {
  char cardUid[21];
  encodeHex(uid, length, hexUpper, cardUid);
  if (checkpoint::scanOnly) {
    Serial.printf("NFC UID: %s\n", cardUid);
    showResult("UID", cardUid);
    return;
  }
  if (!networkReady()) {
    showResult("Нет связи", "К оператору");
    return;
  }

  char scanId[37];
  createScanId(scanId);
  JsonDocument request;
  request["reader_id"] = checkpoint::readerId;
  request["card_uid"] = cardUid;
  request["scan_id"] = scanId;
  String body;
  serializeJson(request, body);

  show("Проверка карты");
  if (sendScan(body)) return;
  delay(250);
  if (networkReady() && sendScan(body)) return;
  showResult("Нет подтвержд.", "К оператору");
}

} // namespace

void setup() {
  Serial.begin(115200);
  Wire.begin(checkpoint::pinDisplaySda, checkpoint::pinDisplayScl);
  Wire.beginTransmission(checkpoint::displayAddress);
  if (Wire.endTransmission() != 0) {
    Serial.println("SH1106 did not answer. Check power, I2C pins and address (0x3C or 0x3D).");
    return;
  }
  display.setI2CAddress(checkpoint::displayAddress << 1);
  display.begin();
  display.setFont(u8g2_font_unifont_t_cyrillic);
  show("Запуск КПП");

  SPI.begin(checkpoint::pinNfcSck, checkpoint::pinNfcMiso, checkpoint::pinNfcMosi, checkpoint::pinNfcCs);
  if (!nfc.begin() || !nfc.getFirmwareVersion() || !nfc.SAMConfig() || !nfc.setPassiveActivationRetries(0x01)) {
    Serial.println("PN532 initialization failed. Check SPI mode, pins and power.");
    show("Ошибка PN532", "Проверьте SPI");
    return;
  }

  if (!checkpoint::scanOnly) {
    const bool configured = checkpoint::wifiSsid[0] && checkpoint::readerId[0]
        && strlen(checkpoint::readerToken) == 64 && checkpoint::apiRootCaPem[0]
        && strncmp(checkpoint::apiUrl, "https://", 8) == 0;
    if (!configured) {
      Serial.println("Check Wi-Fi, HTTPS URL, reader token and root CA in checkpoint_config.h.");
      show("Настройте КПП", "Проверьте USB");
      return;
    }
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(checkpoint::wifiSsid, checkpoint::wifiPassword);
  }
  ready = true;
}

void loop() {
  if (!ready) {
    delay(500);
    return;
  }
  if (!checkpoint::scanOnly && !timeSyncStarted && WiFi.status() == WL_CONNECTED) {
    configTime(0, 0, "pool.ntp.org", "time.cloudflare.com");
    timeSyncStarted = true;
  }
  if (!showingResult || millis() - shownAt >= 3500) updateIdleScreen();

  uint8_t uid[10] = {};
  uint8_t length = 0;
  if (nfc.readPassiveTargetID(PN532_MIFARE_ISO14443A, uid, &length, 200)) {
    emptyPolls = 0;
    if (!cardPresent) {
      cardPresent = true;
      if (length == 4 || length == 7 || length == 10) processCard(uid, length);
      else showResult("Неверная метка", "К оператору");
    }
  } else if (cardPresent && ++emptyPolls >= 3) {
    cardPresent = false;
  }
  delay(70);
}
