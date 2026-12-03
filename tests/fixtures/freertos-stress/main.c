#include <stddef.h>
#include <stdint.h>
#include "FreeRTOS.h"
#include "task.h"
#include "queue.h"
#include "semphr.h"
#include "event_groups.h"
#include "stream_buffer.h"
#include "message_buffer.h"
#include "timers.h"

static StaticTask_t producer_control, consumer_control, idle_control, timer_control, worker_control;
static StackType_t producer_stack[256], consumer_stack[256], idle_stack[configMINIMAL_STACK_SIZE];
static StackType_t timer_stack[configTIMER_TASK_STACK_DEPTH];
static StackType_t worker_stack[256];
static StaticQueue_t queue_control;
static uint8_t queue_storage[8 * sizeof(uint32_t)];
static QueueHandle_t queue;
static StaticQueue_t isr_queue_control;
static uint8_t isr_queue_storage[4 * sizeof(uint32_t)];
static QueueHandle_t isr_queue;
static TaskHandle_t worker;
static TaskHandle_t volatile notification_target;
static volatile uint32_t isr_queue_enabled;
static StaticSemaphore_t signal_control;
static SemaphoreHandle_t signal;
static StaticSemaphore_t counting_control, mutex_control, recursive_control;
static SemaphoreHandle_t counting, mutex, recursive;
static StaticEventGroup_t event_control;
static EventGroupHandle_t event_group;
static StaticStreamBuffer_t stream_control, message_control;
static uint8_t stream_storage[64], message_storage[64];
static StreamBufferHandle_t stream;
static MessageBufferHandle_t message;
static StaticTimer_t software_timer_control;
static TimerHandle_t software_timer;
static volatile uint32_t timer_fires;
static volatile uint32_t dma_source[1024], dma_destination[1024];
static volatile uint32_t *const result = (uint32_t *)0x20000000;
static volatile uint32_t *const timer = (uint32_t *)0x40000000;
static volatile uint32_t *const dma = (uint32_t *)0x40026400;
static volatile uint32_t *const cycles = (uint32_t *)0xe0001004;

static void fail(void) {
    result[0] = 0x4641494c;
    for (;;) {}
}

static void software_timer_callback(TimerHandle_t timer_handle) {
    (void)timer_handle;
    timer_fires++;
}

void TIM2_IRQHandler(void) {
    uint32_t start = *cycles;
    BaseType_t higher_priority_woken = pdFALSE;
    timer[4] = 0;
    result[4]++;
    if (dma[4] & 1u) result[9]++;
    if (xSemaphoreGiveFromISR(signal, &higher_priority_woken) == pdPASS) result[8]++;
    if (notification_target) vTaskNotifyGiveFromISR(notification_target, &higher_priority_woken);
    if (isr_queue_enabled) {
        uint32_t value = result[4];
        xQueueSendFromISR(isr_queue, &value, &higher_priority_woken);
    }
    uint32_t elapsed = *cycles - start;
    if (elapsed > result[11]) result[11] = elapsed;
    portYIELD_FROM_ISR(higher_priority_woken);
}

static void start_background(void) {
    *(volatile uint32_t *)0xe000edfc |= 0x01000000u;
    *(volatile uint32_t *)0xe0001000 |= 1u;
    *cycles = 0;
    *(volatile uint32_t *)0x40023830 |= 1u << 22;
    *(volatile uint32_t *)0x40023840 |= 1u;
    *(volatile uint32_t *)0xe000e41c = 0x80u;
    *(volatile uint32_t *)0xe000e100 = 1u << 28;
    timer[10] = 0;
    timer[11] = 2047;
    timer[5] = 1;
    timer[4] = 0;
    timer[3] = 1;
    timer[0] = 1;
    dma[9] = 7;
}

static void start_dma(uint32_t iteration) {
    for (uint32_t index = 0; index < 1024; index++) {
        dma_source[index] = (iteration << 16) | index;
        dma_destination[index] = 0;
    }
    dma[2] = 0x3d;
    dma[4] = 0x5680;
    dma[5] = 1024;
    dma[6] = (uint32_t)dma_source;
    dma[7] = (uint32_t)dma_destination;
    dma[4] = 0x5681;
}

static void finish_dma(void) {
    if (xSemaphoreTake(signal, portMAX_DELAY) != pdTRUE) fail();
    result[10]++;
    while (dma[4] & 1u) {}
    for (uint32_t index = 0; index < 1024; index++) {
        if (dma_destination[index] != dma_source[index]) fail();
    }
    result[5]++;
}

static void stress_dma_and_semaphore(void) {
    uint32_t start = *cycles;
    for (uint32_t iteration = 0; iteration < 64; iteration++) {
        start_dma(iteration);
        finish_dma();
    }
    result[7] = *cycles - start;
}

static void stress_features(void) {
    for (uint32_t feature = 0; feature < 12; feature++) {
        uint32_t interrupts_before = result[4];
        for (uint32_t iteration = 0; iteration < 16; iteration++) {
            start_dma(iteration + feature * 16);
            for (uint32_t attempt = 0; attempt < 64 && !(dma[4] & 1u); attempt++) {}
            if (dma[4] & 1u) result[50 + feature]++;
            uint32_t start = *cycles;
            uint32_t value = iteration, received = 0;
            if (feature == 0) {
                if (xSemaphoreGive(counting) != pdTRUE || xSemaphoreTake(counting, 0) != pdTRUE) fail();
            } else if (feature == 1) {
                if (xSemaphoreTake(mutex, 0) != pdTRUE || xSemaphoreGive(mutex) != pdTRUE ||
                    xSemaphoreTakeRecursive(recursive, 0) != pdTRUE || xSemaphoreTakeRecursive(recursive, 0) != pdTRUE ||
                    xSemaphoreGiveRecursive(recursive) != pdTRUE || xSemaphoreGiveRecursive(recursive) != pdTRUE) fail();
            } else if (feature == 2) {
                if (xTaskNotifyGive(xTaskGetCurrentTaskHandle()) != pdPASS || ulTaskNotifyTake(pdTRUE, 0) != 1) fail();
            } else if (feature == 3) {
                if (!(xEventGroupSetBits(event_group, 1) & 1u) || !(xEventGroupWaitBits(event_group, 1, pdTRUE, pdTRUE, 0) & 1u)) fail();
            } else if (feature == 4) {
                if (xStreamBufferSend(stream, &value, sizeof(value), 0) != sizeof(value) ||
                    xStreamBufferReceive(stream, &received, sizeof(received), 0) != sizeof(received) || received != value) fail();
            } else if (feature == 5) {
                if (xMessageBufferSend(message, &value, sizeof(value), 0) != sizeof(value) ||
                    xMessageBufferReceive(message, &received, sizeof(received), 0) != sizeof(received) || received != value) fail();
            } else if (feature == 6) {
                QueueHandle_t dynamic_queue = xQueueCreate(4, sizeof(value));
                if (!dynamic_queue || xQueueSend(dynamic_queue, &value, 0) != pdPASS ||
                    xQueueReceive(dynamic_queue, &received, 0) != pdPASS || received != value) fail();
                vQueueDelete(dynamic_queue);
            } else if (feature == 7) {
                uint32_t previous = timer_fires;
                if (xTimerStart(software_timer, 0) != pdPASS) fail();
                vTaskDelay(2);
                if (timer_fires != previous + 1) fail();
            } else if (feature == 8) {
                if (xSemaphoreTake(counting, 2) != pdFALSE) fail();
            } else if (feature == 9) {
                notification_target = xTaskGetCurrentTaskHandle();
                if (ulTaskNotifyTake(pdTRUE, 10) == 0) fail();
                notification_target = NULL;
                ulTaskNotifyTake(pdTRUE, 0);
            } else if (feature == 10) {
                isr_queue_enabled = 1;
                if (xQueueReceive(isr_queue, &received, 10) != pdPASS || !received) fail();
                isr_queue_enabled = 0;
                while (xQueueReceive(isr_queue, &received, 0) == pdPASS) {}
            } else {
                uint32_t previous = result[49];
                if (xTaskNotifyGive(worker) != pdPASS) fail();
                vTaskDelay(1);
                if (result[48] != 1 || xSemaphoreTake(mutex, portMAX_DELAY) != pdTRUE || result[49] != previous + 1 ||
                    xSemaphoreGive(mutex) != pdTRUE) fail();
            }
            result[12 + feature] += *cycles - start;
            result[24 + feature]++;
            finish_dma();
        }
        result[36 + feature] = result[4] - interrupts_before;
    }
}

void *memcpy(void *destination, const void *source, size_t count) {
    uint8_t *out = destination;
    const uint8_t *in = source;
    for (size_t index = 0; index < count; index++) out[index] = in[index];
    return destination;
}

void *memset(void *destination, int value, size_t count) {
    uint8_t *out = destination;
    for (size_t index = 0; index < count; index++) out[index] = (uint8_t)value;
    return destination;
}

void vApplicationGetIdleTaskMemory(StaticTask_t **control, StackType_t **stack, configSTACK_DEPTH_TYPE *size) {
    *control = &idle_control;
    *stack = idle_stack;
    *size = configMINIMAL_STACK_SIZE;
}

void vApplicationGetTimerTaskMemory(StaticTask_t **control, StackType_t **stack, configSTACK_DEPTH_TYPE *size) {
    *control = &timer_control;
    *stack = timer_stack;
    *size = configTIMER_TASK_STACK_DEPTH;
}

void vApplicationStackOverflowHook(TaskHandle_t task, char *name) {
    (void)task;
    (void)name;
    result[0] = 0x4641494c;
    for (;;) {}
}

static void producer(void *argument) {
    (void)argument;
    __asm volatile ("vmov s0, %0\n\tvmov s16, %0" :: "r" (0x3f800000u) : "s0", "s16");
    for (uint32_t value = 0; value < 512; value++) {
        result[1] = value + 1;
        if (xQueueSend(queue, &value, portMAX_DELAY) != pdPASS) {
            result[0] = 0x4641494c;
            for (;;) {}
        }
        uint32_t low, high;
        __asm volatile ("vmov %0, s0\n\tvmov %1, s16" : "=r" (low), "=r" (high));
        if (low != 0x3f800000u || high != 0x3f800000u) {
            result[0] = 0x4641494c;
            for (;;) {}
        }
    }
    for (;;) vTaskDelay(1);
}

static void mutex_worker(void *argument) {
    (void)argument;
    for (;;) {
        if (ulTaskNotifyTake(pdTRUE, portMAX_DELAY) != 1 || xSemaphoreTake(mutex, portMAX_DELAY) != pdTRUE) fail();
        result[48] = 1;
        vTaskDelay(2);
        if (uxTaskPriorityGet(NULL) != 3) fail();
        result[49]++;
        result[48] = 0;
        if (xSemaphoreGive(mutex) != pdTRUE) fail();
    }
}

static void consumer(void *argument) {
    (void)argument;
    __asm volatile ("vmov s0, %0\n\tvmov s16, %0" :: "r" (0x40000000u) : "s0", "s16");
    start_background();
    uint32_t start = *cycles;
    for (uint32_t expected = 0; expected < 512; expected++) {
        uint32_t value = 0xffffffff;
        if (xQueueReceive(queue, &value, portMAX_DELAY) != pdPASS || value != expected) {
            result[2] = value;
            result[0] = 0x4641494c;
            for (;;) {}
        }
        uint32_t low, high;
        __asm volatile ("vmov %0, s0\n\tvmov %1, s16" : "=r" (low), "=r" (high));
        if (low != 0x40000000u || high != 0x40000000u) {
            result[0] = 0x4641494c;
            for (;;) {}
        }
        result[2] = expected + 1;
        if ((expected & 15u) == 15u) vTaskDelay(1);
    }
    result[6] = *cycles - start;
    stress_dma_and_semaphore();
    stress_features();
    result[3] = xTaskGetTickCount();
    result[0] = 0x50415353;
    for (;;) vTaskDelay(1);
}

int main(void) {
    for (uint32_t index = 0; index < 64; index++) result[index] = 0;
    queue = xQueueCreateStatic(8, sizeof(uint32_t), queue_storage, &queue_control);
    isr_queue = xQueueCreateStatic(4, sizeof(uint32_t), isr_queue_storage, &isr_queue_control);
    signal = xSemaphoreCreateBinaryStatic(&signal_control);
    counting = xSemaphoreCreateCountingStatic(4, 0, &counting_control);
    mutex = xSemaphoreCreateMutexStatic(&mutex_control);
    recursive = xSemaphoreCreateRecursiveMutexStatic(&recursive_control);
    event_group = xEventGroupCreateStatic(&event_control);
    stream = xStreamBufferCreateStatic(sizeof(stream_storage), 1, stream_storage, &stream_control);
    message = xMessageBufferCreateStatic(sizeof(message_storage), message_storage, &message_control);
    software_timer = xTimerCreateStatic("stress", 1, pdFALSE, NULL, software_timer_callback, &software_timer_control);
    worker = xTaskCreateStatic(mutex_worker, "worker", 256, NULL, 1, worker_stack, &worker_control);
    if (!queue || !isr_queue || !signal || !counting || !mutex || !recursive || !event_group || !stream || !message || !software_timer || !worker ||
        !xTaskCreateStatic(producer, "producer", 256, NULL, 2, producer_stack, &producer_control) ||
        !xTaskCreateStatic(consumer, "consumer", 256, NULL, 3, consumer_stack, &consumer_control)) {
        result[0] = 0x4641494c;
        for (;;) {}
    }
    vTaskStartScheduler();
    result[0] = 0x4641494c;
    for (;;) {}
}