typedef void (*handler_t)(void);

extern unsigned int _estack, _sidata, _sdata, _edata, _sbss, _ebss;
extern int main(void);
extern void TIM2_IRQHandler(void);
extern void TIM3_IRQHandler(void);

void Reset_Handler(void)
{
    unsigned int *source = &_sidata;
    for (unsigned int *target = &_sdata; target < &_edata; target++) *target = *source++;
    for (unsigned int *target = &_sbss; target < &_ebss; target++) *target = 0;
    main();
    for (;;) {}
}

__attribute__((section(".isr_vector"), used))
const handler_t vector_table[46] = {
    [0] = (handler_t)&_estack,
    [1] = Reset_Handler,
    [44] = TIM2_IRQHandler,
    [45] = TIM3_IRQHandler
};