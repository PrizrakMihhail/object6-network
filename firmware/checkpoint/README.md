# Считыватель КПП на ESP32‑S3

Сборка рассчитана на ESP32‑S3 DevKitC‑1 или совместимую плату с модулем N8R8 или N16R8, PN532 в режиме SPI, OLED SH1106 128×64 в режиме I²C и карты ISO/IEC 14443 Type A, например NTAG213. Для одного считывателя задайте `direction: "auto"`. КПП определяет направление по текущей зоне игрока. Повторное касание раньше чем через 60 секунд после успешного прохода оставляет игрока в текущей зоне. При быстром возврате или пропущенном скане оператор может записать проход вручную.

## Подключение

| Устройство | Сигнал на модуле | ESP32‑S3 |
| --- | --- | --- |
| PN532 | SCK | GPIO12 |
| PN532 | MOSI | GPIO11 |
| PN532 | MISO | GPIO13 |
| PN532 | SS / CS | GPIO10 |
| PN532 | GND | GND |
| SH1106 | SDA | GPIO8 |
| SH1106 | SCL | GPIO9 |
| SH1106 | GND | GND |
| SH1106 | VCC | 3V3 для модуля с питанием от 3,3 В |

Выставьте SPI переключателями на плате PN532 до подачи питания. Для PN532 используйте напряжение питания из инструкции к модулю и логические уровни 3,3 В. Если ESP32‑S3 отличается от DevKitC‑1, сверьте выведенные GPIO с распиновкой платы. Пины и адрес OLED (`0x3C` по умолчанию) настраиваются в локальном заголовке.

## Проверка NFC и экрана

Из этой папки выполните команды PlatformIO. Выберите `n8r8` или `n16r8` по маркировке платы.

```sh
pio run -e n8r8
pio run -e n8r8 -t upload
pio device monitor -b 115200
```

На Windows при ошибке компилятора `CreateProcess: No such file or directory` проверьте длину пути к инструментам PlatformIO. На этой сборке помог короткий путь `PLATFORMIO_CORE_DIR`, заданный на время запуска.

По умолчанию прошивка стартует в режиме «Тест NFC» без Wi‑Fi. Приложите карту. OLED и USB-консоль покажут её UID в hex. При удержании карты UID выводится один раз. Для консоли используется USB CDC контроллера. На DevKitC‑1 с двумя разъёмами подключайте монитор к `USB`, а для загрузки можно использовать `UART`.

## Подключение к Supabase

1. Примените миграции КПП из [инструкции Сети](../../README.md#кпп), включая `20261207093300_object6_checkpoint_automatic_reader.sql` для режима `auto`.
2. Для каждого считывателя выпустите свой ключ. Эта команда печатает ключ для ESP32‑S3 и его хеш для сервера.

   ```sh
   node -e "const c=require('node:crypto'); const t=c.randomBytes(32).toString('hex'); console.log('Token', t); console.log('SHA256', c.createHash('sha256').update(t).digest('hex'));"
   ```

3. В корне `object6-network` создайте локальный `.env.checkpoint`. Впишите хеш, а самому устройству выдайте исходный ключ. При перенастройке существующего считывателя используйте его текущий идентификатор и хеш. Для двух считывателей с фиксированным направлением задайте `direction: "out"` и `direction: "in"` с отдельными идентификаторами и ключами.

   ```dotenv
   CHECKPOINT_READERS='{"kpp-out":{"direction":"auto","token_sha256":"<64 hex символа хеша>"}}'
   ```

4. В корне `object6-network` загрузите настройки и разверните Edge Function. Замените `YOUR_PROJECT_REF` на идентификатор проекта Supabase.

   ```sh
   supabase secrets set --project-ref YOUR_PROJECT_REF --env-file .env.checkpoint
   supabase functions deploy checkpoint-scan --project-ref YOUR_PROJECT_REF
   ```

   Адаптер проверяет ключ считывателя и передаёт серверу режим, заданный в конфигурации устройства. Ключ `service_role` используется только в окружении Supabase. Для отзыва устройства удалите его запись из `CHECKPOINT_READERS` и обновите секрет.

5. Скопируйте `include/checkpoint_config.example.h` в `include/checkpoint_config.h`. Укажите `scanOnly = false`, SSID и пароль сети Wi‑Fi 2,4 ГГц, `readerId`, `readerToken`, адрес `https://YOUR_PROJECT_REF.supabase.co/functions/v1/checkpoint-scan` и доверенный корневой сертификат PEM для этого адреса. Для многострочного PEM используйте форму `R"PEM(...)PEM"`. Возьмите корневой сертификат у удостоверяющего центра, который подписал цепочку API. При старте устройство синхронизирует время по NTP для проверки TLS. Разрешите устройству доступ к NTP и HTTPS в сети мероприятия. Загрузите прошивку повторно. Локальный заголовок и файл с секретами исключены из Git.

## Привязка тестовой карты

Считайте UID в режиме «Тест NFC». В SQL Editor Supabase привяжите его по игровому номеру документа. В примере замените оба значения. Для замены карты сначала выставьте `revoked_at` у её старой привязки.

```sql
insert into object6_private.object6_checkpoint_cards (event_id, player_id, card_uid)
values (
  (select id from object6_private.object6_checkpoint_events where active),
  (select p."UUID"
   from public.object6_players p
   join public.object6_users c on c."UUID" = p.character_uuid
   where c.id_number = 'TEST-001' and lower(btrim(p.reg_status)) in ('approved', 'confirmed')),
  '04A1B2C3D4E5F6'
);
```

Приложите карту и сравните результат на OLED со строкой в панели КПП. При просрочке OLED покажет «Вход разрешён» и «В лазарет». При потере ответа прошивка делает одну повторную попытку с тем же `scan_id`. Если ответа всё ещё нет, ESP32 показывает сообщение для обращения к оператору. При сбое оператор может сверить текущее состояние в панели и провести пропущенный проход вручную.
