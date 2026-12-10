# Arduino ecosystem status

Wicro uses Arduino as the default framework for new projects. The implementation is shared across the browser, Node.js CLI and VS Code hosts.

## Implemented

- `.ino` preprocessing with automatic `Arduino.h`, setup/loop prototypes and generated function prototypes.
- Multiple sketch tabs and generated C++ source mapping.
- C, C++ and assembly input through the existing LLVM WASI runtime.
- Bare-metal C++ ELF/BIN linking with an explicit C-linkage `main` entry for startup-based targets.
- Incremental object cache keys for generated Arduino C++ and SDK/compiler identity.
- Every project C, C++ and assembly source is compiled for object builds.
- `compile_commands.json` is generated for project source entries.
- `boards.txt`, `platform.txt`, `library.properties`, `library.json` and `platformio.ini` parsing.
- Library discovery and missing-header reporting.
- Arduino/PlatformIO library browsing, versioned imports, transitive dependency locks, persistent source caching, and shared WASM compilation/linking of imported library sources. See [Third-party libraries](libraries.md).
- Directory and ZIP project import.
- PlatformIO registry search and INI import.
- Arduino Board/Library Manager URL adapters with browser CORS diagnostics.

Genuine STM32duino Arduino builds for F103C8 and F401RC now use on-demand SDK composition across Web, Node/CLI and VS Code; see [STM32 Arduino support](stm32-arduino.md) for physical evidence, acquisition costs and production relay configuration.

## Classic examples

The shared `examples/arduino/` projects include Blink, Blink Without Delay, Button, Analog Read Serial and Serial Echo. In the web editor, choose an Arduino board and select an example under `Arduino / Basics`. For the CLI, choose a target explicitly, for example:

```sh
wicro build --project=examples/arduino/blink --board=esp32-c3-supermini
```

The examples build for ESP32-C3 SuperMini, Arduino Nano, STM32F103C8 and STM32F401RC. Blink also builds for generic RP2350 ARM and RISC-V; Serial Echo builds for those targets and Pico 2 and Pico 2 W. The LED examples use GPIO8 on the SuperMini and `LED_BUILTIN` elsewhere. On active-low LEDs, Button turns the LED off while pressed instead of on. Button uses `A0` with an internal pull-up: connect a momentary switch between that pin and ground. Analog Read Serial samples `A0`, and both serial examples use 115200 baud. Check the board's pinout and voltage limits before connecting external hardware; ADC resolution and serial transport differ by board. These examples have not individually been hardware-tested.

With cached LLVM and SDK assets, run `WICRO_ARDUINO_EXAMPLES_BUILD=1 node --test tests/arduino-examples.test.js` to compile the full example/target matrix offline.

## Library examples

Four shared projects demonstrate real Arduino libraries. Select them under `Arduino / Basics` or build them with `wicro build --project=examples/arduino/<example> --board=<board>`. Dependencies are downloaded on demand and locked per project and target; the first build needs network access. The PLC runtime is pinned to upstream commit `7c6415ecb0eacf93cb3149736b4eb1aa17b37946` and its archive SHA-256. Browser builds need the configured asset relay for this GitHub archive. The runtime is GPL-3.0-or-later; check its license before distributing firmware.

| Example | Wiring and behavior |
|---|---|
| `ssd1306-display` | 128x64 I2C SSD1306 at address `0x3C`; connect SDA, SCL, power and ground to the board's I2C pins. Displays uptime. Change the dimensions or address in the sketch for other displays. |
| `ethernet-w5500` | Connect W5500 SCK, MISO, MOSI and CS to the board's SPI pins and `SS`, plus compatible power and ground. It requests a DHCP address and prints link/IP status at 115200 baud. Change `SS` in the sketch for another chip-select pin, and assign each device a unique MAC address. |
| `dht-temperature` | DHT22 data to digital pin 2, plus compatible power and ground; a bare sensor needs a data-to-power pull-up (typically 4.7-10 kOhm). Prints Celsius and humidity at 115200 baud every two seconds. Change the pin and `DHT22` to `DHT11` when appropriate. |
| `vovk-plc-runtime` | Runs PLC bytecode that toggles output Q0.0 from the runtime's one-second pulse and maps it to the onboard LED. Defining `WICRO_BUTTON_PIN` selects an active-low button input and a program that mirrors it to Q0.0. The serial runtime listener is enabled at 115200 baud; only connect it to a trusted host. `WICRO_LED_ACTIVE_LOW` overrides the default LED polarity. |

All four firmware builds have been verified for ESP32-C3 SuperMini, and the PLC example also builds for STM32F103C8, STM32F103CB, STM32F401RC, STM32F411CE, RP2040 and Pico 2 ARM. SSD1306, W5500 and DHT build for Nano, STM32F103C8, Pico 2 ARM and generic RP2350 RISC-V. Nano's OLED allocates its framebuffer at runtime, so the static RAM figure does not include that allocation. The reduced-feature PLC build still exceeds Nano flash. Persistent program storage is enabled for ESP32 and Arduino-Pico; storage on other targets remains unimplemented. These prior build results do not verify every current sketch configuration. Other combinations have not been verified. No display, sensor, Ethernet or PLC example has been physically tested. Check pinouts, pull-ups, logic levels and power limits for the actual board and peripherals before wiring.

Pico framework-library discovery scans library includes without evaluating C preprocessor conditions. Projects can set `build.picoFrameworkLibraryAllowlist` to an array of Arduino-Pico framework library directory names to restrict that discovery; omitting it keeps automatic discovery, while an empty array selects none. Missing required headers or implementations still cause the build to fail. The PLC example allows `EEPROM`; add required names when enabling other optional runtime features.

On Pico, the PLC example uses Arduino-Pico's flash-backed EEPROM sector outside the linked firmware image. Wicro adjusts the pinned runtime in memory to initialize and commit this storage; cached archives remain unchanged. The runtime validates stored program size and CRC when loading, and falls back to the built-in program if loading fails. This single-sector update is not atomic: interrupted writes can lose the saved program, and reflashing or changing the flash layout can erase it. A storage failure produces a serial warning but the runtime may still accept the program in RAM. Persistence and recovery have not been verified on hardware.

For compatibility with the WASM LLVM compiler, Nano's AVR `PROGMEM` objects are placed in flash and its SDK delay and integer-limit settings are enabled. Wicro also applies narrowly scoped source compatibility adjustments to Arduino Ethernet 2.0.2 address casts and the pinned PLC runtime's STM32F1 HAL include and Pico EEPROM handling; downloaded archives remain checksum-verified and unchanged.

Run `WICRO_ARDUINO_LIBRARY_EXAMPLES_BUILD=1 node --test tests/arduino-examples.test.js` to repeat the verified library builds; the first run may download libraries and SDK assets.

## PlatformIO project settings

Wicro can read one `platformio.ini` environment alongside `wicro.json`. It supports `board`, `framework = arduino`, `-D` macro-only `build_flags`, PlatformIO registry `lib_deps`, and references to other INI values. The `lolin_c3_mini` board is mapped to `esp32-c3-supermini`. CLI directory imports create a Wicro manifest from these settings; the INI remains the source of the flags and dependencies during builds.

Unsupported effective settings, multiple environments, Git library URLs, external variables, executable hooks, extra configuration files, and command-generated values are rejected. In particular, custom partition and upload-offset settings are not supported. PlatformIO and Arduino registries remain usable as library sources without executing their build tools.

## Preset manifests

The registry contains AVR, ESP32, ESP8266, STM32 and Pico preset metadata for UNO, Nano, Mega, Leonardo, ESP32-C3/DevKit/S2/S3/C6/H2, ESP8266 NodeMCU/D1 Mini, Blue/Black Pill, Nucleo-F401RE, Pico W, Pico 2 and Pico 2 W.

## On-demand SDK policy

Framework distributions are declared in immutable package manifests with pinned upstream commits or tags. SDK ZIP archives are downloaded only on first use, extracted into the OS/user cache or browser OPFS/IndexedDB cache, locked with SHA-256 and file hashes, and reused offline. Repository test environments may use `registry-cache/<manifest-name>-<manifest-version>.zip` as a first-source local archive pool. SDK sources, extracted vendor trees, core archives and toolchain binaries are not committed to Git or included in npm archives.

Browser accessibility is validated separately from Node downloads and archive identity. See [Remote SDK and compiler assets](remote-assets.md) for real Chromium CORS tests, live upstream probes, current deployment blockers, and the production policy of referencing remote assets without embedding binaries.

## Pinned upstream sources

| Core | Repository | Resolved head |
|---|---|---|
| AVR | https://github.com/arduino/ArduinoCore-avr | `11b9130371e8447920edb65a75706a6c951e51fc` |
| ESP32 | https://github.com/espressif/arduino-esp32 | `bc8ab15634eb0402d39e1e259a5a4a29be3e6e1c` |
| ESP8266 | https://github.com/esp8266/Arduino | `7d5a4cec8f4639177995bd15f583a922ecd2f793` |
| STM32 | https://github.com/stm32duino/Arduino_Core_STM32 | `8c9c3758cf4a732fef6cdc07c5da337e381312e5` |
| Pico | https://github.com/earlephilhower/arduino-pico | `83f7b6e5ab9988164f4a291ee6d5c3bcd0e03cdf` |

These heads are recorded for reproducibility. The pinned Arduino-ESP32 Codeload archive has a validated 84 MB ZIP and SHA-256 `52bd9b2feefdcc1e9c929f7b57f87faec687e7fbfeee5199f750d3f34f9a33cd`. It contains the ESP32 core and ESP32-C3 variant, but does not by itself provide the precompiled archives needed for linking. The separately packaged ESP32-C3 SDK and pinned network archives support the verified firmware builds described in [ESP32-C3 WASM status](esp32-c3-wasm-status.md).

## Explicitly pending

- Complete upstream core and variant archive distributions.
- Board variant headers and pin mappings backed by installed SDK packages.
- Precompiled core archive linking for every preset.
- Official Arduino board/platform index downloads into persistent offline caches.
- C library archive ABI validation against official Arduino toolchains.
- Physical verification beyond the targets in the [compatibility matrix](compatibility.md).
- Compiler CDN URLs and genuine release assets for the LLVM WASM binaries.
- ESP-IDF source distributions that include required submodules and toolchain components.
- Production SDK recipes for targets beyond the documented ESP32-C3, Nano, STM32F103C8, STM32F401RC and RP2350 Arduino build coverage.

No native Arduino, PlatformIO, Make or CMake command is executed by the Wicro build engine.

The [ESP8266 bare-metal profile](esp8266-wasm-status.md) now has verified WASM-linked firmware and Node flash/readback/serial execution. This does not change the pending status of complete Arduino ESP8266 SDK firmware.

The [Arduino Nano AVR recipe](nano-wasm-status.md) builds genuine Arduino firmware with WASM and uses the shared on-demand AVR SDK composition. STK500 upload/readback, bootloader preservation and serial execution were verified with the previous SDK layout; other AVR board recipes are not enabled by that verification.
