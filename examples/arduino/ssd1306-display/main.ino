#include <Wire.h>
#include <Adafruit_SSD1306.h>

Adafruit_SSD1306 display(128, 64, &Wire, -1);
unsigned long previousUpdate = 0;

void setup() {
  Serial.begin(115200);
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("SSD1306 initialization failed");
    while (true) delay(1000);
  }
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(0, 0);
  display.println("Wicro Arduino");
  display.display();
}

void loop() {
  const unsigned long now = millis();
  if (now - previousUpdate >= 1000) {
    previousUpdate = now;
    display.clearDisplay();
    display.setCursor(0, 0);
    display.println("Wicro Arduino");
    display.print("Uptime: ");
    display.print(now / 1000);
    display.println(" s");
    display.display();
  }
}