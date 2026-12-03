#include <Arduino.h>

volatile unsigned long microsSample;

void setup() {
  microsSample = micros();
}

void loop() {}