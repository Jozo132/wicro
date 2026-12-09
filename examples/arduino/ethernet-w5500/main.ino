#include <SPI.h>
#include <Ethernet.h>

byte macAddress[] = { 0x02, 0x57, 0x49, 0x43, 0x52, 0x01 };
bool networkReady = false;
unsigned long lastAttempt = 0;
unsigned long lastStatus = 0;

void connectNetwork() {
  lastAttempt = millis();
  if (Ethernet.begin(macAddress, 10000, 2000) == 0) {
    Serial.println("W5500 DHCP failed");
    return;
  }
  networkReady = true;
  Serial.print("IP address: ");
  Serial.println(Ethernet.localIP());
}

void setup() {
  Serial.begin(115200);
  Ethernet.init(SS);
  connectNetwork();
}

void loop() {
  if (!networkReady) {
    if (millis() - lastAttempt >= 30000) connectNetwork();
    return;
  }
  const int leaseStatus = Ethernet.maintain();
  if (leaseStatus == 1 || leaseStatus == 3) Serial.println("DHCP lease renewal failed");
  if (millis() - lastStatus >= 5000) {
    lastStatus = millis();
    Serial.print("Link: ");
    Serial.print(Ethernet.linkStatus() == LinkON ? "up" : "down or unknown");
    Serial.print(", IP address: ");
    Serial.println(Ethernet.localIP());
  }
}