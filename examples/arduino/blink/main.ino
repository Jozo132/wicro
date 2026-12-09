#if defined(ARDUINO_ESP32C3_DEV)
const int ledPin = 8;
#else
const int ledPin = LED_BUILTIN;
#endif

void setup() {
  pinMode(ledPin, OUTPUT);
}

void loop() {
  digitalWrite(ledPin, HIGH);
  delay(1000);
  digitalWrite(ledPin, LOW);
  delay(1000);
}