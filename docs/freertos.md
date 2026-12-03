# FreeRTOS on STM32F401RC

Wicro builds the upstream FreeRTOS V11.2.0 Cortex-M4F port for `stm32f401rc`
using the shared WASM compiler and linker. The pinned kernel and the STM32 ARM
runtime SDK are verified and cached on demand. No native compiler is used.
Other boards and Zephyr are not yet supported by this integration.

A project selects `"framework": "freertos"` and provides `FreeRTOSConfig.h`,
`startup.c` and `stm32f401rc.ld` at its root. The vector table must route SVC,
PendSV and SysTick to the FreeRTOS port handlers. The project configures its
own clock and must set `configCPU_CLOCK_HZ` to match it. Wicro's F401RC recipe
uses the reset 16 MHz HSI clock and the Cortex-M4F soft-float ABI by default.
The application must provide the FreeRTOS hooks required by its configuration.

The default allocator is upstream `heap_4`. Select another upstream allocator
with `"freertos": { "heap": 1 }` through `5`, or set `"heap": null` for a
static-only configuration. Heap 5 requires application-supplied memory regions;
heap 3 delegates to the C runtime. Project headers are available to user and
kernel sources. Do not select an allocator incompatible with the config.

The [stress project](../tests/fixtures/freertos-stress/wicro.json) uses static
tasks and synchronization objects alongside a dynamically allocated queue,
tick-based scheduling, background interrupts and SRAM-to-SRAM DMA:

```sh
wicro build --project=tests/fixtures/freertos-stress
WICRO_FREERTOS_BUILD=1 node --test --test-name-pattern=FreeRTOS tests/platform-architecture.test.js
```

Node and browser WASM builds can be checked for identical firmware for this
fixture. Hardware and emulator stress results, measured feature timings and
coverage limitations are documented in
[emulator and hardware testing](emulator-hardware-testing.md).