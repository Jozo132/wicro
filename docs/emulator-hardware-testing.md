# Emulator and hardware testing

Wicro can exercise [cortex-emu](https://github.com/Jozo132/cortex-emu) as an
optional development test tool. It is not a production dependency. The test
uses the upstream WASM module and wrapper, not a mock. Its synthetic Cortex-M4
fixture checks reset, instruction stepping, registers and a breakpoint; a
second check builds the STM32F401RC Arduino heartbeat through Wicro's WASM
engine and checks its reset vectors and first instruction in the emulator.
The latter requires the existing Wicro compiler and Arduino SDK caches for an
offline build.

For example, set up a local checkout at the revision used for these tests:

```sh
git clone https://github.com/Jozo132/cortex-emu.git .wicro/cortex-emu
git -C .wicro/cortex-emu checkout 7f99d17b1fe5db2a01f4ddd0a5a44598d2a22485
npm test --prefix .wicro/cortex-emu
WICRO_CORTEX_EMU=1 CORTEX_EMU_DIR="$PWD/.wicro/cortex-emu" npm run test:cortex-emu
```

Upstream's development WASM build requires a local clang/wasm-ld toolchain;
this does not change Wicro's production compiler. The checkout and its generated
binary are local and ignored by Git. Without the opt-in the tests are skipped;
when enabled, missing tools, firmware assets or test failures are errors.

The emulator currently has custom Cortex-M0 and STM32F0/F1-oriented peripheral routing,
not an STM32F401 peripheral model. Passing the reset-entry test does not mean
that the Arduino firmware, interrupts, USB, F401 timing or race behavior is
accurate. Cycle counts are not validated WCET estimates. New architecture and
MCU models need independent tests and physical comparisons; preserve upstream's
existing custom Cortex-M0 behavior when extending it.

## STM32F401RC physical test

The separate hardware test flashes the explicitly selected board and verifies
every written byte, starts the CDC application, checks its sequential heartbeat
for 5 seconds and compares an offline rebuild. It erases the flash pages used
by the application and replaces their contents. Only run it on a disposable,
isolated board, with USB permissions and a CDC-DFU-enabled application already
running. Set the actual serial, not an arbitrary device:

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
over 65 seconds, and a byte-identical offline rebuild. The two emulator tests
passed against the revision above. These checks do not cover all instructions,
peripherals, interrupts, races or timing; no hardware debugger was connected.