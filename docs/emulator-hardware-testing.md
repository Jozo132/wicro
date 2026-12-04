# Emulator and hardware testing

Wicro can exercise [cortex-emu](https://github.com/Jozo132/cortex-emu) as an
optional development test tool. It is not a production dependency. The test
uses the upstream WASM module and wrapper, not a mock. Its synthetic Cortex-M4
fixture checks reset, instruction stepping, registers and a breakpoint; a
second check builds the STM32F401RC Arduino heartbeat through Wicro's WASM
engine and checks its reset vectors and execution up to the USB mode-status
read, with a limit of 2,000,000 steps. The test then explicitly invokes the
compiled UART initialization and output functions and checks their byte stream.
This artificial invocation does not mean the firmware booted into `setup()` or
executed its Arduino loop in the emulator.
The latter requires the existing Wicro compiler and Arduino SDK caches for an
offline build.

The F401 tests require the emulator changes in revision `af8a6f1` or a
compatible later revision. The emulator checkout is a separate Git repository
inside the ignored `.wicro` directory, not part of the Wicro checkout. Build
and test that checkout with:

```sh
npm test --prefix .wicro/cortex-emu
WICRO_CORTEX_EMU=1 CORTEX_EMU_DIR="$PWD/.wicro/cortex-emu" npm run test:cortex-emu
```

Upstream's development WASM build requires a local clang/wasm-ld toolchain;
this does not change Wicro's production compiler. The checkout and its generated
binary are local and ignored by Git. Without the opt-in the tests are skipped;
when enabled, missing tools, firmware assets or test failures are errors.

### FreeRTOS scheduler stress

The opt-in [FreeRTOS stress test](../tests/freertos-stress.test.js) builds the
upstream FreeRTOS V11.2.0 Cortex-M4F port with Wicro's WASM compiler and linker.
It uses three task priority levels, a bounded queue, 512 ordered transfers, 32
tick-driven delays and distinct low and high floating-point registers in each
queue task. A periodic TIM2 interrupt gives a binary semaphore and optionally
signals a task or queue; DMA2 stream 0 copies 1,024 SRAM words concurrently.
Each of twelve feature scenarios runs 16 times. Each iteration starts with DMA
active, waits on the ISR semaphore and verifies every copied word. The test
checks interrupts occurred during every scenario and observes interrupts while
DMA is active, but does not assert an interrupt overlapped every individual API
call. Wicro verifies the pinned upstream source archive and
builds one image for both targets when they run in the same Node process.
The verified kernel and ARM SDK are downloaded on demand and cached. Set
`WICRO_OFFLINE=1` to require existing caches.

```sh
WICRO_FREERTOS_STRESS=1 WICRO_CORTEX_EMU=1 CORTEX_EMU_DIR="$PWD/.wicro/cortex-emu" \
  WICRO_STM32F401_HIL=1 WICRO_STM32F401_UID=00350059484e500e20313555 \
  node --test tests/freertos-stress.test.js
```

Hardware programming verifies the exact UID, device and flash size, and backs
up and restores flash by default. `WICRO_STM32F401_DISPOSABLE=1` skips the
backup and leaves the test firmware installed. No option bytes are written.
Five runs each on the STM32F401RC and emulator completed the same workload
without an emulator fault, including 16 verified contested-mutex priority
inheritances per run. Representative first-run DWT cycle totals for 16
iterations, at nominal 16 MHz, are shown below. These intervals include API
checks and any preemption; blocking scenarios include the waiting time. They
are neither isolated API costs nor WCET measurements.

| Scenario | Hardware cycles | Emulator cycles |
| --- | ---: | ---: |
| Counting semaphore give/take | 4,682 | 3,569 |
| Mutex and recursive mutex | 14,373 | 10,629 |
| Task notification | 4,330 | 3,280 |
| Event group | 6,565 | 4,896 |
| Stream buffer | 12,870 | 9,573 |
| Message buffer | 15,431 | 11,952 |
| Dynamic queue create/send/receive/delete | 17,195 | 14,482 |
| One-shot software timer | 447,440 | 407,550 |
| Semaphore timeout | 448,014 | 404,001 |
| ISR-to-task notification | 32,440 | 25,884 |
| ISR-to-task queue | 42,033 | 26,854 |
| Contested mutex priority inheritance | 446,208 | 401,895 |

The queue-transfer phase took 768,604 hardware cycles and 528,262 emulator
cycles; 64 semaphore/DMA iterations took 1,527,090 and 1,576,431 cycles.
The sampled maximum interrupt-handler body was 404 and 317 cycles respectively,
excluding exception entry, exit and the yield. The hardware saw 518 interrupts
while DMA was active; the emulator saw 216. Hardware values varied between
runs; emulator results were deterministic. Its DWT counter follows modeled CPU
cycles, and DMA progresses once per CPU step, not at hardware bus speed.

This is representative rather than exhaustive coverage: queue sets, task
suspension and deletion, periodic timer operations, heap exhaustion, tick
overflow, peripheral DMA and other FreeRTOS configurations remain untested.
The emulator models process-stack exception frames,
PendSV, BASEPRI masking and the floating-point context transfers exercised by
this workload. Floating-point frames are saved eagerly, even when lazy stacking
is enabled; lazy-stack status and timing, full floating-point status and
arithmetic, external-reference SysTick clock division, and exact interrupt
timing remain unmodeled. These results do not
establish general FreeRTOS compatibility or cycle-accurate parity.

The default emulator retains its custom Cortex-M0 and STM32F0/F1-oriented
peripheral routing. Explicit STM32F401 selection models GPIOA/B/C register
storage and push-pull outputs, selected RCC clock enables and prescalers, the
initial power scaling state, flash cache and latency control, and selected USB
OTG FS registers. The USB subset includes PHY power, force-device selection,
soft-disconnect storage and selected core-reset effects. PLL lock, clock
switching and USB core reset complete immediately; real transition timing is
not modeled. Selected valid HSI PLL divider combinations are supported; HSE
and other sources are not. RCC_CR does not include board-specific factory
calibration, and flash timing is not modeled. The F401 flash controller models
lock and unlock only, not programming, erase, option bytes or RDP. Unsupported
peripheral accesses and subword accesses other than the supported FLASH_ACR
byte write and SPI1 data-register byte accesses halt and expose the offending address.

TIM2 supports an F401-specific up-counter and update interrupt subset: clock
gating, PSC, ARR, CNT, update generation, UIF, UIE and CEN. Timer and exception
latencies are functional approximations, not cycle-accurate measurements.
The default compare-status bits observed when CNT transitions to zero are
modeled, but capture/compare configuration, DMA, alternate counter modes and
other F401 timers are not implemented. Timer and UART routing selects bindings per emulator instance;
the existing generic timer state machine and UART layout remain available.

The emulator's own `npm test` includes classified behavior and hardware-exact
snapshot regressions, without requiring a connected board. Hardware-exact
snapshots preserve the selected SWD measurements described below, while timing
approximations and other emulator contracts are classified as behavior. Live
hardware comparisons remain necessary to validate new physical claims.

The F401 model also supports transmit-only USART2 on PA2 (AF7), using the F4
SR/DR register layout, 8N1 frames, a transmit holding register and approximate
baud and APB1 prescaler timing. Completed bytes are available through UART
index 1 using `uartReadTx` and `uartTxPending`. The capture buffer holds 16
bytes and must be drained as the emulator runs; overflow halts execution at
the USART data register instead of discarding bytes. Pin mux changes can prevent
capture, but individual electrical bit levels are not modeled. Receive,
interrupts, DMA, alternate TX pins and other frame formats are unsupported.

F401 CRC supports word feeds using the fixed CRC-32 polynomial, its 8-bit
independent-data register and accumulator reset. The selected reset state and
two consecutive word results and clock-gate behavior were compared with the
connected F401RC on 3 December 2026. Subword accesses, other CRC registers and
timing are unsupported.

F401 SPI1 supports software-selected 8-bit master transfers when no SPI pins are
configured to their alternate function; the disconnected input receives zero.
Timing is approximate. Pin-level SPI, overrun, interrupts and DMA remain
unsupported.

F401 DMA2 stream 0 supports aligned, non-overlapping SRAM-to-SRAM copies with
matching byte, halfword or word widths, incrementing addresses and FIFO mode.
The modeled transfer advances once per CPU step; it is not a measurement of
DMA or bus timing. Other streams, mixed widths, peripheral requests, interrupts and error behavior are not
implemented. Unsupported configurations halt rather than silently succeeding.

The firmware currently stops on the unimplemented USB interrupt/status register
before it reaches the Arduino loop. USB bus events, interrupt delivery,
endpoints, FIFOs, packets, enumeration and CDC transfers are not implemented.
Clock-disabled reads, GPIO lock, other alternate functions, external electrical
behavior and oscillator timing are not validated. Passing the startup test does
not establish Arduino behavior, USB correctness, F401 timing or race behavior.
Cycle counts are not
validated WCET estimates. Preserve the existing custom Cortex-M0 behavior when
extending the emulator.

## STM32F401 SWD comparison

Connect exactly one ST-Link and the F401RC, install OpenOCD, and provide the
target's 24-hex-digit UID as three 32-bit words in increasing address order.
The register comparison halts and resets the board, changes GPIOA/B/C including
the PC13 LED, clock, TIM2, USART2, SPI1, DMA2 and USB core registers, writes a small
instruction sequence to SRAM, single-steps it and resets the application.
The same command also runs the timer firmware test below, which backs up,
erases, programs and restores the entire flash. Do not run it on a live system.
For a disposable board, setting `WICRO_STM32F401_DISPOSABLE=1` skips the
backup and restoration and leaves the test firmware installed. This permanently
replaces the application's flash contents.

```sh
WICRO_CORTEX_EMU=1 CORTEX_EMU_DIR="$PWD/.wicro/cortex-emu" \
  WICRO_STM32F401_HIL=1 WICRO_STM32F401_UID=<24-hex-digit-uid> \
  npm run test:cortex-emu
```

The target ID, flash size and UID are checked before the test resets it or
writes peripheral registers or SRAM. The emulator and hardware execute the
same selected RCC, power, flash, GPIO, USB, USART2, SPI1, DMA2 and TIM2 register operations and compare ten single-step `r0`, `r1`,
`r6`, `pc` and `xPSR` snapshots, including arithmetic, a conditional branch and Thumb-2 `UXTH`. On
the connected F401RC these comparisons passed on 2 December 2026. Clock-gated
reads were excluded because SWD observations varied with preceding bus
accesses. This includes a reversible HSI-derived 48 MHz PLL switch and flash
controller unlock/relock, without changing option bytes. Single-stepping adds
variable debugger cycles. DMA SRAM
copies of 1, 2, 3, 4, 5 and 16 words are compared, including data, flags and
completion registers. The firmware runs 64 DMA copies while TIM2 interrupts
continue, alongside the USART2 workload. Odd-length byte and halfword copies
also compare completion flags and untouched neighboring bytes. The same firmware
runs 32 disconnected SPI transfers and 128 exact FPU additions while TIM2
interrupts continue. The FPU is used in thread mode only; the interrupt handler
does not use floating-point instructions. Direct SRAM instruction probes also
compare selected exact single-precision add, subtract, multiply and divide
results and register moves with the board.
On 3 December 2026 the same live comparison also checked the CRC observations
above and eleven additional instruction snapshots covering arithmetic, shifts,
carry and borrow, including `r0`, `r1`, `r2`, `pc` and `xPSR`.

### Timing comparisons

The timing probes use the F401RC at the reset HSI clock (nominal 16 MHz), with
AHB and APB prescalers at one, execution from SRAM, and a DWT cycle counter.
Measurements use uninterrupted execution ending at a breakpoint, not SWD
single-stepping. Ten eight-NOP blocks each took eight cycles on both systems.
In contrast, eight SRAM loads took 13 cycles on hardware and 16 in the emulator;
eight TIM2 register reads took 29 and 16 respectively. Five 100-iteration
two-instruction branch loops took 398 cycles when word-aligned and 597 cycles
when shifted by one halfword; the emulator reported 398 for both. With a third
instruction the hardware took 597 and 598 cycles, while the emulator took 498
for either alignment. These observations do not justify a general fixed branch
penalty. A software-pended IRQ sequence took 17 hardware cycles to the handler
breakpoint; the board stacked the PC after three subsequent NOPs, while the
emulator entered immediately after the pend store and charged two cycles for
that store. Exception entry, instruction fetch and bus timing are not equivalent.

The separate Arduino timing fixture is built with Wicro and links the actual
STM32 Arduino `micros()` implementation, which reads HAL's millisecond tick and
SysTick. It measures the same instruction, FPU, IRQ, bus and peripheral probes
on both systems. SysTick uses a 15,999 reload and the HSI clock; long-loop
probes enable its interrupt to cross millisecond rollovers. The DWT measurement
includes both `micros()` calls and the probe, while the `micros()` delta is
sampled inside those calls and has whole-microsecond resolution. Neither value
is an isolated peripheral latency. Representative results from five runs:

| Probe | Hardware `micros()` | Emulator `micros()` |
| --- | ---: | ---: |
| Eight integer adds | 5 us | 5 us |
| FPU add and barriers | 5 us | 4 us |
| Software-pended IRQ to handler | 5 us | 4 us |
| TIM2 update, ARR 159 | 16 us | 15 us |
| USART2 frame, BRR 139 | 93-101 us observed | 92 us |
| SPI1 disconnected byte, divide by 16 | 14 us | 13 us |
| DMA2 copy, 16 SRAM words | 10 us | 7 us |
| 9,000-iteration loop, halfword-offset | 3,388 us | 2,259 us |
| Same loop, word-aligned | 2,260 us | 2,259 us |

UART and SPI completion are register-flag observations, not physical waveform
measurements. The UART sample varies across runs; the test uses an acceptance
range rather than claiming exact repeatability. DMA checks the first and last
copied words. These are configuration-specific snapshots, not WCET estimates or
proof of timing parity for other code, clocks, interrupts, DMA contention or
peripherals. The emulator does not yet model bus pipelining, precise interrupt
entry/return, or hardware DMA timing; known mismatches remain explicit TODOs.

The F401 emulator's FPU support includes immediate and core-register
single-precision moves, the FreeRTOS high-register save/restore instructions,
and exact arithmetic on normal finite operands, with additional restrictions
for addition and subtraction. Extended exception frames preserve low registers
and stored FPSCR state eagerly, but FPSCR instructions, IEEE exceptions,
rounding modes and lazy-stacking behavior are not implemented. This does not
establish general FPU timing or interrupt-context parity. Unsupported
arithmetic takes a diagnostic modeled HardFault, not the hardware's IEEE
behavior; disabled FPU access likewise does not model precise NOCP fault status.
A separate hardware-only out-of-range SRAM read raised a precise bus fault
escalated to HardFault, which the emulator does not yet reproduce. F401 pin-level
SPI, I2C, peripheral DMA and watchdogs are also
unsupported by the emulator; reading their reset registers on hardware does not
validate transfers or resets. A separate read-only probe observed RDP byte
`0xaa` on the connected board; it is board-specific and is not an emulator
comparison. No RDP or option-byte writes are performed.

## STM32F401RC physical test

The separate hardware test flashes the explicitly selected board and verifies
every written byte, starts the CDC application, checks its sequential heartbeat
for 5 seconds and compares an offline rebuild. It erases the flash pages used
by the application and replaces their contents. Only run it on a disposable,
isolated board, with USB permissions and a CDC-DFU-enabled application already
running. Set the actual serial, not an arbitrary device:

The heartbeat also sends `WICRO_STM32_ARDUINO_TICK <counter>\r\n` on PA2 using
USART2 at nominal 115200 baud, 8N1. Connect a 3.3 V-compatible UART receiver
to PA2 and common ground to receive it; it does not replace USB CDC.

```sh
WICRO_STM32_ARDUINO_HARDWARE=1 WICRO_STM32_BOARD=stm32f401rc \
  WICRO_STM32_CDC_SERIAL=<usb-serial> npm run test:stm32-hardware
```

For initial ROM DFU provisioning, first use the explicit `--manual-dfu` upload
procedure in [STM32 CDC-DFU](stm32-cdc-dfu.md), then run the test above. A
USB-only DFU connection cannot provide hardware register stepping, debug
breakpoints or cycle measurements; those require a suitable SWD probe and a
separate debug/comparison harness. Never infer physical results from emulation.

On 2 December 2026, board serial `206635AE484E` passed manual DFU upload and
readback, automatic CDC-to-DFU re-entry and readback, 65 sequential CDC ticks
over 65 seconds, and a byte-identical offline rebuild. The UART-enabled image
also passed upload/readback and a five-second USB heartbeat check; SWD confirmed
its USART2/PA2 configuration and sampled both high and low PA2 levels while
the UART routine was executing. UART bytes and baud timing were not measured
with an external receiver or logic analyzer. The emulator checks
require the modified checkout described above. These checks do not cover all
instructions, peripherals, interrupts, races or timing.

## Timer, Priority and Race Fixture

`examples/stm32f401rc/timer-interrupt-test` is a freestanding `.ino` project,
not an Arduino-core or USB application. Wicro compiles and links it with WASM.
Its build enables `-g -O0`; `firmware.elf` contains DWARF source and line
information used by GDB. Wicro also emits `sketch.cpp.map.json`, an array
mapping 1-based generated C++ lines to original sketch paths and lines; this
JSON is not the DWARF data consumed by GDB.

```sh
node packages/wicro/bin/wicro.js build --project=examples/stm32f401rc/timer-interrupt-test --offline --json
gdb-multiarch examples/stm32f401rc/timer-interrupt-test/.wicro/build/firmware.elf
```

In GDB, use `directory examples/stm32f401rc/timer-interrupt-test` to locate the
original `main.ino`. The generated ELF resolves sketch lines through the
preprocessor's `#line` directives. Source directories for SDK code may need
separate GDB path substitutions.

The opt-in emulator test boots this firmware from reset three times. The SWD
test checks the exact target identity, saves its complete 256 KiB flash to a
private temporary directory, erases/programs/verifies the test image, runs it
five times, then restores and verifies the entire flash backup. This temporarily
replaces the board application and erases its flash; interruption or power
failure can require manual recovery from the retained backup. Run only on an
isolated board, and keep the printed backup path if the test fails.

The shared trace checks a TIM2 update ISR, ordering of simultaneously pending
IRQ 28 and IRQ 29, higher-priority nesting, a deliberately lost shared-counter
update, and the corresponding update protected by disabling IRQ 29. IRQ 29 is
software-pended in this fixture; it does not test the TIM3 peripheral. On the
connected F401RC, the emulator and hardware produced the same trace in all
repetitions on 2 December 2026. Each run also covers 64 periodic interrupts,
192 priority/tie combinations, and 128 masked, cleared and duplicate pending
requests. Eight USART2 frames are submitted while the timer is running; emulator
bytes are checked, but hardware bytes are not decoded. A separate SWD observation found that TIM2
with ARR zero does not count. These are selected deterministic interleavings,
not exhaustive race or real-time validation.

The shared Cortex model currently supports 32 external IRQs, and does not model
all priority grouping, BASEPRI, tail-chaining or exception timing semantics.
Do not treat these tests as certification for other priority configurations,
other Cortex devices, interrupt latency or hard real-time behavior. The emulator
suite exercises arbitration, nesting and its existing generic timer mapping on
M0, M0+, M3 and M4; that is regression coverage, not physical validation of
those other devices.