#include <stdint.h>

extern uint32_t _estack, _sidata, _sdata, _edata, _sbss, _ebss;
extern void SystemInit(void);
extern int main(void);

void Default_Handler(void) {
    for (;;) {}
}

void Reset_Handler(void) {
    const uint32_t *source = &_sidata;
    for (uint32_t *destination = &_sdata; destination < &_edata; destination++) *destination = *source++;
    for (uint32_t *destination = &_sbss; destination < &_ebss; destination++) *destination = 0;
    SystemInit();
    main();
    for (;;) {}
}

__attribute__((section(".isr_vector"), used))
void (*const vector_table[])(void) = {
    (void (*)(void))&_estack,
    Reset_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler,
    Default_Handler
};