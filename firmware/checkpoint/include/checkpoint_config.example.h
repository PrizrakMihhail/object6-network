#pragma once

#include <stdint.h>

namespace checkpoint {

constexpr bool scanOnly = true;
constexpr char wifiSsid[] = "";
constexpr char wifiPassword[] = "";
constexpr char apiUrl[] = ""; // https://<project-ref>.supabase.co/functions/v1/checkpoint-scan
constexpr char readerId[] = "kpp-out";
constexpr char readerToken[] = ""; // 64 lowercase hex characters
constexpr char apiRootCaPem[] = ""; // Trusted root CA PEM for apiUrl, kept in this local header

constexpr int pinNfcSck = 12;
constexpr int pinNfcMiso = 13;
constexpr int pinNfcMosi = 11;
constexpr int pinNfcCs = 10;
constexpr int pinDisplaySda = 8;
constexpr int pinDisplayScl = 9;
constexpr uint8_t displayAddress = 0x3C;

} // namespace checkpoint
