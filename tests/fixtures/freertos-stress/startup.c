#include <stdint.h>

typedef void (*handler_t)(void);
extern uint32_t _estack, _sidata, _sdata, _edata, _sbss, _ebss;
extern void vPortSVCHandler(void), xPortPendSVHandler(void), xPortSysTickHandler(void);
extern void TIM2_IRQHandler(void);
extern int main(void);

void Reset_Handler(void) {
    uint32_t *source = &_sidata;
    for (uint32_t *target = &_sdata; target < &_edata; target++) *target = *source++;
    for (uint32_t *target = &_sbss; target < &_ebss; target++) *target = 0;
    main();
    for (;;) {}
}

__attribute__((section(".isr_vector"), used))
const handler_t vectors[45] = {
    [0] = (handler_t)&_estack, [1] = Reset_Handler,
    [11] = vPortSVCHandler, [14] = xPortPendSVHandler, [15] = xPortSysTickHandler,
    [44] = TIM2_IRQHandler
};