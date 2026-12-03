struct Results {
  unsigned int status;
  unsigned int phase;
  unsigned int count;
  unsigned int shared;
  unsigned int highCount;
  unsigned int trace[16];
  unsigned int periodicCount;
  unsigned int priorityRuns;
  unsigned int priorityFailures;
  unsigned int sequence;
  unsigned int pendingRuns;
  unsigned int pendingFailures;
  unsigned int pendingHits;
  unsigned int periodicFlags;
  unsigned int uartSent;
  unsigned int uartTimerOverlap;
  unsigned int dmaRuns;
  unsigned int dmaFailures;
  unsigned int dmaTimerOverlap;
  unsigned int spiRuns;
  unsigned int spiFailures;
  unsigned int spiTimerOverlap;
  unsigned int fpuRuns;
  unsigned int fpuFailures;
  unsigned int fpuTimerOverlap;
};

static volatile Results *const results = reinterpret_cast<volatile Results *>(0x20000000u);
static volatile unsigned int *const rccApb1Enr = reinterpret_cast<volatile unsigned int *>(0x40023840u);
static volatile unsigned int *const rccAhb1Enr = reinterpret_cast<volatile unsigned int *>(0x40023830u);
static volatile unsigned int *const rccApb2Enr = reinterpret_cast<volatile unsigned int *>(0x40023844u);
static volatile unsigned int *const gpioA = reinterpret_cast<volatile unsigned int *>(0x40020000u);
static volatile unsigned int *const usart2 = reinterpret_cast<volatile unsigned int *>(0x40004400u);
static volatile unsigned int *const tim2 = reinterpret_cast<volatile unsigned int *>(0x40000000u);
static volatile unsigned int *const spi1 = reinterpret_cast<volatile unsigned int *>(0x40013000u);
static volatile unsigned char *const spi1Data = reinterpret_cast<volatile unsigned char *>(0x4001300cu);
static volatile unsigned int *const dma2 = reinterpret_cast<volatile unsigned int *>(0x40026400u);
static volatile unsigned int *const dmaSource = reinterpret_cast<volatile unsigned int *>(0x20001000u);
static volatile unsigned int *const dmaDestination = reinterpret_cast<volatile unsigned int *>(0x20001100u);
static volatile unsigned int *const nvicEnable = reinterpret_cast<volatile unsigned int *>(0xe000e100u);
static volatile unsigned int *const nvicDisable = reinterpret_cast<volatile unsigned int *>(0xe000e180u);
static volatile unsigned int *const nvicPending = reinterpret_cast<volatile unsigned int *>(0xe000e200u);
static volatile unsigned int *const nvicClearPending = reinterpret_cast<volatile unsigned int *>(0xe000e280u);
static volatile unsigned int *const nvicPriority = reinterpret_cast<volatile unsigned int *>(0xe000e41cu);
static volatile unsigned int *const coprocessorAccess = reinterpret_cast<volatile unsigned int *>(0xe000ed88u);

static void record(unsigned int value) {
  unsigned int index = results->count;
  if (index < 16) results->trace[index] = value;
  results->count = index + 1;
}

extern "C" void TIM2_IRQHandler(void) {
  if (results->phase == 7) results->periodicFlags |= tim2[4];
  tim2[4] = 0;
  if (results->phase == 7) {
    results->periodicCount++;
    if (results->periodicCount == 64) {
      tim2[0] = 0;
      results->phase = 0;
    }
    return;
  }
  if (results->phase == 8) {
    unsigned int previous = results->sequence;
    results->sequence = (previous << 4) | 1u;
    if (previous != 0) results->phase = 0;
    return;
  }
  if (results->phase == 9) {
    results->pendingHits++;
    return;
  }
  if (results->phase == 1) {
    tim2[0] = 0;
    record(0x11);
  } else if (results->phase == 2) {
    record(0x28);
  } else if (results->phase == 3) {
    record(0x2801);
    *nvicPending = 1u << 29;
    while (results->highCount == 0) {}
    record(0x2802);
  } else if (results->phase == 4) {
    results->shared++;
    record(0x28);
  } else if (results->phase == 5) {
    unsigned int previous = results->shared;
    record(0x5001);
    *nvicPending = 1u << 29;
    while (results->highCount == 0) {}
    results->shared = previous + 1;
    record(0x5100u | results->shared);
  } else if (results->phase == 6) {
    *nvicDisable = 1u << 29;
    unsigned int previous = results->shared;
    record(0x6001);
    *nvicPending = 1u << 29;
    results->shared = previous + 1;
    *nvicEnable = 1u << 29;
    while (results->highCount == 0) {}
    record(0x6100u | results->shared);
  }
  results->phase = 0;
}

extern "C" void TIM3_IRQHandler(void) {
  if (results->phase == 8) {
    unsigned int previous = results->sequence;
    results->sequence = (previous << 4) | 2u;
    if (previous != 0) results->phase = 0;
    return;
  }
  record(0x29);
  if (results->phase == 5 || results->phase == 6) results->shared++;
  results->highCount++;
}

void setup() {
  results->status = 0x57494352u;
  results->count = 0;
  for (unsigned int index = 0; index < 16; index++) results->trace[index] = 0;
  results->shared = 0;
  results->highCount = 0;
  results->periodicCount = 0;
  results->priorityRuns = 0;
  results->priorityFailures = 0;
  results->sequence = 0;
  results->pendingRuns = 0;
  results->pendingFailures = 0;
  results->pendingHits = 0;
  results->periodicFlags = 0;
  results->uartSent = 0;
  results->uartTimerOverlap = 0;
  results->dmaRuns = 0;
  results->dmaFailures = 0;
  results->dmaTimerOverlap = 0;
  results->spiRuns = 0;
  results->spiFailures = 0;
  results->spiTimerOverlap = 0;
  results->fpuRuns = 0;
  results->fpuFailures = 0;
  results->fpuTimerOverlap = 0;
  results->phase = 1;
  *rccApb1Enr |= 1u;
  *nvicPriority = 0x4080u;
  *nvicEnable = (1u << 28) | (1u << 29);
  tim2[10] = 0;
  tim2[11] = 15999;
  tim2[5] = 1;
  tim2[4] = 0;
  tim2[3] = 1;
  tim2[0] = 1;
  while (results->phase != 0) {}

  *nvicDisable = (1u << 28) | (1u << 29);
  results->phase = 2;
  *nvicPending = (1u << 28) | (1u << 29);
  *nvicEnable = (1u << 28) | (1u << 29);
  while (results->phase != 0) {}

  results->phase = 3;
  results->highCount = 0;
  *nvicPending = 1u << 28;
  while (results->phase != 0) {}

  *nvicDisable = 1u << 28;
  results->phase = 4;
  *nvicPending = 1u << 28;
  results->shared++;
  *nvicEnable = 1u << 28;
  while (results->phase != 0) {}

  results->phase = 5;
  results->shared = 0;
  results->highCount = 0;
  *nvicPending = 1u << 28;
  while (results->phase != 0) {}

  results->phase = 6;
  results->shared = 0;
  results->highCount = 0;
  *nvicPending = 1u << 28;
  while (results->phase != 0) {}

  tim2[3] = 0;
  *rccAhb1Enr |= 1u;
  *rccApb1Enr |= 1u << 17;
  gpioA[0] = (gpioA[0] & ~(3u << 4)) | (2u << 4);
  gpioA[8] = (gpioA[8] & ~(15u << 8)) | (7u << 8);
  usart2[2] = 139;
  usart2[3] = 0x2008;
  tim2[10] = 0;
  tim2[11] = 2047;
  tim2[5] = 1;
  tim2[4] = 0;
  results->phase = 7;
  tim2[3] = 1;
  tim2[0] = 1;
  for (unsigned int index = 0; index < 8; index++) {
    while ((usart2[0] & 0x80u) == 0) {}
    usart2[1] = 0x30u + index;
    results->uartSent++;
    while ((usart2[0] & 0x40u) == 0) {}
  }
  results->uartTimerOverlap = results->periodicCount != 0;
  *rccApb2Enr |= 1u << 12;
  spi1[0] = 0x31c;
  spi1[1] = 0;
  spi1[0] = 0x35c;
  unsigned int timerBeforeSpi = results->periodicCount;
  for (unsigned int index = 0; index < 32; index++) {
    while ((spi1[2] & 2u) == 0) {}
    *spi1Data = static_cast<unsigned char>(index);
    while ((spi1[2] & 1u) == 0) {}
    if (*spi1Data != 0) results->spiFailures++;
    results->spiRuns++;
  }
  results->spiTimerOverlap = results->periodicCount > timerBeforeSpi;
  spi1[0] = 0;
  *coprocessorAccess = 0x00f00000u;
  __asm__ volatile ("dsb\n\tisb" ::: "memory");
  unsigned int timerBeforeFpu = results->periodicCount;
  for (unsigned int index = 0; index < 128; index++) {
    unsigned int bits;
    __asm__ volatile ("vmov.f32 s0, #1.0\n\tvadd.f32 s0, s0, s0\n\tvmov %0, s0" : "=r"(bits) : : "s0");
    if (bits != 0x40000000u) results->fpuFailures++;
    results->fpuRuns++;
  }
  results->fpuTimerOverlap = results->periodicCount > timerBeforeFpu;
  *rccAhb1Enr |= 1u << 22;
  unsigned int timerBeforeDma = results->periodicCount;
  dma2[9] = 7;
  for (unsigned int iteration = 0; iteration < 64; iteration++) {
    for (unsigned int index = 0; index < 4; index++) {
      dmaSource[index] = 0xa5000000u | (iteration << 8) | index;
      dmaDestination[index] = 0;
    }
    dma2[2] = 0x3d;
    dma2[4] = 0x5680;
    dma2[5] = 4;
    dma2[6] = 0x20001000u;
    dma2[7] = 0x20001100u;
    dma2[4] = 0x5681;
    while ((dma2[4] & 1u) != 0) {}
    if ((dma2[0] & 0x30u) != 0x30u) results->dmaFailures++;
    for (unsigned int index = 0; index < 4; index++) {
      if (dmaDestination[index] != dmaSource[index]) results->dmaFailures++;
    }
    results->dmaRuns++;
  }
  results->dmaTimerOverlap = results->periodicCount > timerBeforeDma;
  while (results->phase != 0) {}
  tim2[3] = 0;

  for (unsigned int iteration = 0; iteration < 192; iteration++) {
    *nvicDisable = (1u << 28) | (1u << 29);
    unsigned int mode = iteration % 3;
    *nvicPriority = mode == 0 ? 0x4080u : (mode == 1 ? 0x8080u : 0x8040u);
    results->sequence = 0;
    results->phase = 8;
    *nvicPending = (1u << 28) | (1u << 29);
    *nvicEnable = (1u << 28) | (1u << 29);
    while (results->phase != 0) {}
    if (results->sequence != (mode == 0 ? 0x21u : 0x12u)) results->priorityFailures++;
    results->priorityRuns++;
  }
  results->phase = 9;
  for (unsigned int iteration = 0; iteration < 128; iteration++) {
    *nvicDisable = 1u << 28;
    *nvicPending = 1u << 28;
    *nvicPending = 1u << 28;
    if ((*nvicPending & (1u << 28)) == 0) results->pendingFailures++;
    *nvicClearPending = 1u << 28;
    if ((*nvicPending & (1u << 28)) != 0) results->pendingFailures++;
    *nvicEnable = 1u << 28;
    for (volatile unsigned int delay = 0; delay < 16; delay++) {}
    *nvicDisable = 1u << 28;
    if (results->pendingHits != iteration) results->pendingFailures++;
    *nvicPending = 1u << 28;
    *nvicPending = 1u << 28;
    *nvicEnable = 1u << 28;
    while (results->pendingHits == iteration) {}
    *nvicDisable = 1u << 28;
    if (results->pendingHits != iteration + 1 || (*nvicPending & (1u << 28)) != 0) results->pendingFailures++;
    results->pendingRuns++;
  }
  results->phase = 0;
  results->status = 0x50415353u;
}

void loop() {}