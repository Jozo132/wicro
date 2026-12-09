#define __RUNTIME_PRODUCTION__
#if !defined(ARDUINO_ARCH_AVR)
#define PLCRUNTIME_SERIAL_ENABLED
#endif
#define PLCRUNTIME_NUM_OF_SYSTEMS 16
#define PLCRUNTIME_NUM_OF_INPUTS 16
#define PLCRUNTIME_NUM_OF_OUTPUTS 16
#define PLCRUNTIME_NUM_OF_MARKERS 0
#define PLCRUNTIME_NUM_OF_TIMERS 0
#define PLCRUNTIME_NUM_OF_COUNTERS 0
#define PLCRUNTIME_NUM_OF_DATABLOCKS 0
#define PLCRUNTIME_MAX_MEMORY_SIZE 64

#if defined(ARDUINO_ARCH_AVR)
#define PLCRUNTIME_NANO
#define PLCRUNTIME_MAX_STACK_SIZE 16
#define PLCRUNTIME_MAX_PROGRAM_SIZE 64
#else
#define PLCRUNTIME_MAX_STACK_SIZE 64
#define PLCRUNTIME_MAX_PROGRAM_SIZE 1024
#endif

#include <VovkPLCRuntime.h>

#if defined(ARDUINO_ESP32C3_DEV)
const int ledPin = 8;
#else
const int ledPin = LED_BUILTIN;
#endif

VovkPLCRuntime runtime;
const u8 program[] = { 0x5C, 0x00, 0x02, 0xE2, 0x00, 0x09, 0x78, 0x00, 0x20, 0xFF };

void setup() {
  pinMode(ledPin, OUTPUT);
  Serial.begin(115200);
  runtime.initialize();
  runtime.loadProgramUnsafe(program, sizeof(program));
}

void loop() {
  runtime.run();
  digitalWrite(ledPin, runtime.getOutputBit(0, 0));
#if !defined(ARDUINO_ARCH_AVR)
  runtime.listen();
#endif
}