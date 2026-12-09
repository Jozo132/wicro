#if defined(ARDUINO_ESP32C3_DEV)
const int ledPin = 8;
#else
const int ledPin = LED_BUILTIN;
#endif

unsigned long previousChange = 0;
int ledState = LOW;

void setup() {
  pinMode(ledPin, OUTPUT);
}

void loop() {
  const unsigned long now = millis();
  if (now - previousChange >= 1000) {
    previousChange = now;
    ledState = ledState == LOW ? HIGH : LOW;
    digitalWrite(ledPin, ledState);
  }
}