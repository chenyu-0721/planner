<template>
  <div class="p-3 space-y-3">
    <!-- 摘要 -->
    <div class="rounded-2xl bg-white border border-line px-4 py-3">
      <div class="flex items-center gap-3">
        <span class="size-10 rounded-xl bg-[#f1ecf9] text-xl flex items-center justify-center shrink-0">🏨</span>
        <div class="min-w-0 flex-1">
          <div class="text-sm font-semibold leading-5">
            <template v-if="totalNights">{{ totalNights }} 晚中已安排 {{ coveredNights }} 晚</template>
            <template v-else>當天來回，不用過夜</template>
          </div>
          <div class="text-xs text-ink-3 leading-5">
            <template v-if="cost">
              <span class="whitespace-nowrap">住宿費 {{ fmtCost(cost) }}</span><span v-if="coveredNights > 1" class="whitespace-nowrap">・每晚約 {{ fmtCost(Math.round(cost / coveredNights)) }}</span>
            </template>
            <template v-else>點住宿可以在地圖上看位置、一鍵導航</template>
          </div>
        </div>
        <button class="btn btn-primary !h-8 !rounded-full shrink-0" @click="$emit('add', firstGap)"><Icon name="plus" :size="15" />新增</button>
      </div>
      <div v-if="totalNights" class="mt-2.5 flex gap-1">
        <span
          v-for="n in nightsFlat"
          :key="n.day.date"
          class="h-1.5 flex-1 rounded-full"
          :class="n.booking ? 'bg-[#8764b8]' : 'bg-[#e7e3ee]'"
          :title="`${n.day.title}晚上：${n.booking ? n.booking.title : '還沒安排'}`"
        ></span>
      </div>
    </div>

    <!-- 每一晚 -->
    <template v-for="seg in plan" :key="seg.nights[0].date">
      <!-- 還沒安排 -->
      <button
        v-if="!seg.booking"
        type="button"
        class="w-full rounded-2xl border border-dashed border-[#cbbfe0] bg-white/70 px-4 py-3 flex items-center gap-3 text-left hover:bg-white hover:border-[#8764b8] cursor-pointer transition-colors"
        @click="$emit('add', seg.nights[0].date)"
      >
        <span class="size-9 rounded-full border border-dashed border-[#cbbfe0] flex items-center justify-center text-[#8764b8] shrink-0"><Icon name="plus" :size="16" /></span>
        <span class="min-w-0 flex-1">
          <span class="block text-xs font-semibold text-[#8764b8]">{{ nightLabel(seg.nights) }}</span>
          <span class="block text-sm text-ink-2">還沒安排住宿，點這裡搜尋飯店、民宿</span>
        </span>
      </button>

      <LodgingCard
        v-else
        :booking="seg.booking"
        :label="nightLabel(seg.nights)"
        :focused="focusId === seg.booking.id"
        @focus="$emit('focus', seg.booking)"
        @edit="$emit('edit', seg.booking)"
        @locate="$emit('locate', seg.booking)"
      />
    </template>

    <!-- 不在行程晚上的住宿（日期在行程外或沒填日期） -->
    <template v-if="others.length">
      <h4 class="pt-1 px-1 text-xs font-semibold text-ink-3">其他住宿</h4>
      <LodgingCard
        v-for="b in others"
        :key="b.id"
        :booking="b"
        :label="b.startAt ? `${fmtBookingTime(b.startAt.slice(0, 10))} 入住` : '還沒填入住日期'"
        :focused="focusId === b.id"
        @focus="$emit('focus', b)"
        @edit="$emit('edit', b)"
        @locate="$emit('locate', b)"
      />
    </template>

    <p class="px-1 text-[11px] leading-5 text-ink-4">
      設定位置後，住宿會顯示在地圖上，行程每天也會標出「從哪裡出發、晚上住哪裡」。住宿費會自動算進預算。
    </p>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import Icon from '@/components/Icon.vue';
import LodgingCard from './LodgingCard.vue';
import { fmtCost, toTripMoney } from '@/utils/trip';
import {
  isLodging, lodgingPlan, fmtBookingTime,
} from '@/utils/tripPrep';

const props = defineProps({
  bookings: { type: Array, required: true }, // 全部預訂（這裡只取住宿）
  days: { type: Array, required: true },
  focusId: { type: Number, default: null },
});
defineEmits(['add', 'edit', 'locate', 'focus']);

const lodgings = computed(() => props.bookings.filter(isLodging));
const plan = computed(() => lodgingPlan(lodgings.value, props.days));
const nightsFlat = computed(() => plan.value.flatMap((s) => s.nights.map((day) => ({ day, booking: s.booking }))));
const totalNights = computed(() => nightsFlat.value.length);
const coveredNights = computed(() => nightsFlat.value.filter((n) => n.booking).length);
const firstGap = computed(() => nightsFlat.value.find((n) => !n.booking)?.day.date || props.days[0]?.date || null);
const cost = computed(() => lodgings.value.reduce((sum, b) => sum + toTripMoney(b.cost, b.currency), 0));
const usedIds = computed(() => new Set(plan.value.filter((s) => s.booking).map((s) => s.booking.id)));
const others = computed(() => lodgings.value.filter((b) => !usedIds.value.has(b.id)));

// 第 1 晚・11/1（六）／第 2–3 晚・11/2（日）– 11/3（一）
function nightLabel(nights) {
  const first = props.days.findIndex((d) => d.date === nights[0].date) + 1;
  const last = first + nights.length - 1;
  const range = nights.length > 1 ? `${first}–${last}` : `${first}`;
  const from = fmtBookingTime(nights[0].date);
  const to = nights.length > 1 ? ` – ${fmtBookingTime(nights[nights.length - 1].date)}` : '';
  return `第 ${range} 晚・${from}${to}`;
}
</script>
