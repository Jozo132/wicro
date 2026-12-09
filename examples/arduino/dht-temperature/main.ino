#include <DHT.h>

const uint8_t sensorPin = 2;
DHT sensor(sensorPin, DHT22);
unsigned long previousReading = 0;

void setup() {
  Serial.begin(115200);
  sensor.begin();
}

void loop() {
  const unsigned long now = millis();
  if (now - previousReading < 2000) return;
  previousReading = now;
  const float humidity = sensor.readHumidity();
  const float temperature = sensor.readTemperature();
  if (isnan(humidity) || isnan(temperature)) {
    Serial.println("DHT reading failed");
    return;
  }
  Serial.print("Temperature: ");
  Serial.print(temperature);
  Serial.print(" C, humidity: ");
  Serial.print(humidity);
  Serial.println(" %");
}