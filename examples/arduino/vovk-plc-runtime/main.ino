#define __RUNTIME_PRODUCTION__
#define PLCRUNTIME_SERIAL_ENABLED
#define PLCRUNTIME_NUM_OF_SYSTEMS 16
#define PLCRUNTIME_NUM_OF_INPUTS 16
#define PLCRUNTIME_NUM_OF_OUTPUTS 16
#define PLCRUNTIME_NUM_OF_MARKERS 0
#define PLCRUNTIME_NUM_OF_TIMERS 0
#define PLCRUNTIME_NUM_OF_COUNTERS 0
#define PLCRUNTIME_NUM_OF_DATABLOCKS 0
#define PLCRUNTIME_MAX_MEMORY_SIZE 64

#if defined(ARDUINO_ARCH_AVR) || defined(STM32F103xB)
#define PLCRUNTIME_NANO
#endif

#if defined(ARDUINO_ARCH_AVR)
#define PLCRUNTIME_MAX_STACK_SIZE 16
#define PLCRUNTIME_MAX_PROGRAM_SIZE 64
#else
#define PLCRUNTIME_MAX_STACK_SIZE 64
#define PLCRUNTIME_MAX_PROGRAM_SIZE 1024
#endif

#if defined(ARDUINO_ARCH_ESP32) || defined(ARDUINO_ARCH_RP2040)
#define PLCRUNTIME_EEPROM_STORAGE
#define PLCRUNTIME_EEPROM_SIZE (PLCRUNTIME_MAX_PROGRAM_SIZE + 16)
#endif

#include <VovkPLCRuntime.h>

#if defined(ARDUINO_ESP32C3_DEV)
const int ledPin = 8;
#ifndef WICRO_LED_ACTIVE_LOW
#define WICRO_LED_ACTIVE_LOW 1
#endif
#else
const int ledPin = LED_BUILTIN;
#endif
#ifndef WICRO_LED_ACTIVE_LOW
#if defined(ARDUINO_ARCH_STM32)
#define WICRO_LED_ACTIVE_LOW (LED_BUILTIN == PC13)
#else
#define WICRO_LED_ACTIVE_LOW 0
#endif
#endif

VovkPLCRuntime runtime;
#if defined(WICRO_BUTTON_PIN)
const u8 program[] = { 0x58, 0x00, 0x10, 0x60, 0x00, 0x20, 0xFF };
#else
const u8 program[] = { 0x5C, 0x00, 0x02, 0xE2, 0x00, 0x09, 0x78, 0x00, 0x20, 0xFF };
#endif

void setup() {
  pinMode(ledPin, OUTPUT);
#if defined(WICRO_BUTTON_PIN)
  pinMode(WICRO_BUTTON_PIN, INPUT_PULLUP);
#endif
  Serial.begin(115200);
  runtime.initialize();
  if (runtime.program.size() == 0) runtime.loadProgramUnsafe(program, sizeof(program));
}

void loop() {
#if defined(WICRO_BUTTON_PIN)
  runtime.setInputBit(0, 0, digitalRead(WICRO_BUTTON_PIN) == LOW);
#endif
  runtime.run();
  digitalWrite(ledPin, runtime.getOutputBit(0, 0) != WICRO_LED_ACTIVE_LOW);
  runtime.listen();
}