#include "stm32f1xx.h"

int main(void) {
    SystemCoreClockUpdate();
    RCC->APB2ENR |= RCC_APB2ENR_IOPCEN;
    GPIOC->CRH = (GPIOC->CRH & ~(0xfUL << 20)) | (0x2UL << 20);
    for (;;) {
        GPIOC->ODR ^= 1UL << 13;
        for (volatile unsigned int delay = 0; delay < 300000; delay++) {}
    }
}