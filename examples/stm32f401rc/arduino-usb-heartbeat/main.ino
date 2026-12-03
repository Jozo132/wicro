#include <Arduino.h>
#include <cdc_dfu.h>
#include <Wire.h>
#include <SPI.h>
unsigned long ticks = 0;

extern "C" void wicro_uart_init() {
  RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
  RCC->APB1ENR |= RCC_APB1ENR_USART2EN;
  GPIOA->MODER = (GPIOA->MODER & ~(3u << 4)) | (2u << 4);
  GPIOA->AFR[0] = (GPIOA->AFR[0] & ~(15u << 8)) | (7u << 8);
  USART2->BRR = (HAL_RCC_GetPCLK1Freq() + 57600u) / 115200u;
  USART2->CR1 = USART_CR1_UE | USART_CR1_TE;
}

static void uartWrite(char value) {
  while (!(USART2->SR & USART_SR_TXE)) {}
  USART2->DR = static_cast<unsigned char>(value);
}

extern "C" void wicro_uart_emit_tick(unsigned long value) {
  const char *prefix = "WICRO_STM32_ARDUINO_TICK ";
  while (*prefix) uartWrite(*prefix++);
  char digits[10];
  unsigned int count = 0;
  do {
    digits[count++] = '0' + value % 10;
    value /= 10;
  } while (value);
  while (count) uartWrite(digits[--count]);
  uartWrite('\r');
  uartWrite('\n');
}

void setup() {
  pinMode(PC13, OUTPUT);
  wicro_uart_init();
  Serial.begin(115200);
  Wire.begin(); Wire.end();
  SPI.begin(); SPI.end();
}
void loop() {
  digitalWrite(PC13, LOW);
  Serial.print("WICRO_STM32_ARDUINO_TICK ");
  Serial.println(++ticks);
  wicro_uart_emit_tick(ticks);
  delay(500);
  digitalWrite(PC13, HIGH);
  delay(500);
}
