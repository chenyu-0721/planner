<template>
  <div
    class="rounded-2xl bg-white card-shadow hover:card-shadow-hover overflow-hidden cursor-pointer transition-shadow"
    :class="focused ? 'ring-2 ring-[#8764b8]' : ''"
    @click="$emit('focus')"
  >
    <div class="px-4 pt-2.5 pb-1 flex items-center gap-2 text-xs">
      <span class="font-semibold text-[#8764b8]">{{ label }}</span>
      <span class="ml-auto shrink-0 rounded-full bg-[#f1ecf9] text-[#6b4fa0] px-2 h-5 inline-flex items-center font-semibold">{{ nights }} 晚</span>
    </div>
    <div class="px-4 pb-3">
      <div class="flex items-start gap-2.5">
        <span class="text-xl leading-7 shrink-0">🏨</span>
        <div class="min-w-0 flex-1">
          <div class="text-[15px] font-semibold leading-7 break-words">{{ booking.title }}</div>
          <div v-if="booking.fromPlace" class="text-xs text-ink-3 leading-5 break-words">{{ booking.fromPlace }}</div>
          <div v-if="booking.startAt || booking.endAt" class="mt-1 flex flex-wrap gap-x-3 text-xs text-ink-2 tabular-nums">
            <span v-if="booking.startAt">入住 {{ fmtBookingTime(booking.startAt) }}</span>
            <span v-if="booking.endAt">退房 {{ fmtBookingTime(booking.endAt) }}</span>
          </div>
        </div>
      </div>

      <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span v-if="booking.cost != null" class="font-semibold text-ink">
          {{ fmtStopMoney(booking.cost, booking.currency) }}
          <span v-if="nights > 1" class="font-normal text-ink-3">・每晚約 {{ fmtStopMoney(Math.round(booking.cost / nights), booking.currency) }}</span>
        </span>
        <button
          v-if="booking.reference"
          class="inline-flex items-center gap-1 h-6 px-2 rounded bg-hover font-mono cursor-pointer hover:bg-[#e1e1e1]"
          title="複製訂房代號"
          @click.stop="copy(booking.reference)"
        >
          {{ booking.reference }}<Icon name="copy" :size="11" />
        </button>
      </div>

      <div class="mt-2.5 flex items-center gap-1.5">
        <template v-if="hasLocation">
          <a :href="lodgingMapUrl(booking)" target="_blank" rel="noopener" class="lodging-btn" title="在 Google 地圖導航到這裡" @click.stop>
            <Icon name="route" :size="13" />導航
          </a>
        </template>
        <button v-else class="lodging-btn !border-[#e8b4b8] !text-[#a4262c] !bg-[#fdf3f4]" title="搜尋或在地圖上點出住宿位置" @click.stop="$emit('locate')">
          <Icon name="pin" :size="13" />設定位置
        </button>
        <a v-if="booking.url" :href="booking.url" target="_blank" rel="noopener noreferrer" class="lodging-btn" @click.stop>
          <Icon name="external" :size="13" />訂單
        </a>
        <span class="flex-1"></span>
        <button class="icon-btn !size-8" title="編輯住宿" @click.stop="$emit('edit')"><Icon name="pencil" :size="15" /></button>
      </div>
      <p v-if="booking.notes" class="mt-2 text-xs text-ink-3 leading-5 whitespace-pre-line line-clamp-3">{{ booking.notes }}</p>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import Icon from '@/components/Icon.vue';
import { useUiStore } from '@/stores/ui';
import { fmtStopMoney } from '@/utils/trip';
import { fmtBookingTime, lodgingNights, lodgingMapUrl } from '@/utils/tripPrep';

const props = defineProps({
  booking: { type: Object, required: true },
  label: { type: String, default: '' },
  focused: { type: Boolean, default: false },
});
defineEmits(['focus', 'edit', 'locate']);

const ui = useUiStore();
const nights = computed(() => lodgingNights(props.booking));
const hasLocation = computed(() => props.booking.lat != null && props.booking.lng != null);

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    ui.toast(`已複製「${text}」`, 'success');
  } catch {
    ui.toast('無法複製，請手動選取', 'error');
  }
}
</script>

<style scoped>
.lodging-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--color-line-2);
  background: #fff;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-ink-2);
  cursor: pointer;
}
.lodging-btn:hover {
  background: var(--color-hover);
}
</style>
