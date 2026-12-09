#if defined(ARDUINO_ESP32C3_DEV)
const int ledPin = 8;
#else
const int ledPin = LED_BUILTIN;
#endif

const int buttonPin = A0;

void setup() {
  pinMode(buttonPin, INPUT_PULLUP);
  pinMode(ledPin, OUTPUT);
}

void loop() {
  digitalWrite(ledPin, digitalRead(buttonPin) == LOW ? HIGH : LOW);
}