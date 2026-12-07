<template>
  <!-- 兩個地點之間：細線 + 一行小膠囊（點了換交通方式），不要跟地點卡片一樣大 -->
  <div class="no-drag flex items-stretch gap-2.5 py-1" :class="indent ? 'pl-[20px]' : ''">
    <span class="w-0.5 shrink-0 rounded-full my-0.5" :class="dashed ? 'border-l-2 border-dashed !w-0' : ''" :style="dashed ? { borderColor: color } : { background: color, opacity: 0.45 }"></span>
    <Popover close-on-click class="min-w-0">
      <template #trigger>
        <button
          type="button"
          class="inline-flex max-w-full items-center gap-1.5 h-7 my-0.5 rounded-full border px-2.5 text-xs cursor-pointer transition-colors"
          :class="seg.custom ? 'border-accent bg-accent-light text-accent' : 'border-line bg-white text-ink-2 hover:border-line-2 hover:bg-hover'"
          :title="seg.custom ? '這一段的交通方式（點了可以改）' : `跟隨預設交通方式（${defaultLabel}），點了可以改這一段`"
        >
          <span class="text-sm leading-none shrink-0">{{ seg.info.emoji }}</span>
          <span class="font-semibold shrink-0">{{ seg.info.label }}</span>
          <span v-if="seg.detail" class="truncate" :class="seg.failed ? 'text-[#c50f1f]' : 'opacity-75'">・{{ seg.detail }}</span>
          <Icon name="chevron-down" :size="12" class="shrink-0 opacity-60" />
        </button>
      </template>
      <div class="w-64 max-h-[70vh] overflow-y-auto thin-scroll">
        <div class="px-3 pt-1.5 pb-1 text-xs text-ink-3 truncate">{{ caption }}</div>
        <button class="menu-item" @click="$emit('mode', null)">
          <span class="w-4"><Icon v-if="!mode" name="check" :size="14" class="text-accent" /></span>
          跟隨預設（{{ defaultLabel }}）
        </button>
        <div class="px-3 pt-2 pb-0.5 text-[11px] font-semibold text-ink-4">沿道路</div>
        <button v-for="m in roadModes" :key="m.key" class="menu-item" @click="$emit('mode', m.key)">
          <span class="w-4"><Icon v-if="mode === m.key" name="check" :size="14" class="text-accent" /></span>
          <span>{{ m.emoji }}</span>{{ m.label }}
        </button>
        <div class="px-3 pt-2 pb-0.5 text-[11px] font-semibold text-ink-4">軌道 · 依距離估算時間</div>
        <button v-for="m in railModes" :key="m.key" class="menu-item" @click="$emit('mode', m.key)">
          <span class="w-4"><Icon v-if="mode === m.key" name="check" :size="14" class="text-accent" /></span>
          <span>{{ m.emoji }}</span>{{ m.label }}
        </button>
        <div class="px-3 pt-2 pb-0.5 text-[11px] font-semibold text-ink-4">長途 · 依距離估算時間</div>
        <button v-for="m in longModes" :key="m.key" class="menu-item" @click="$emit('mode', m.key)">
          <span class="w-4"><Icon v-if="mode === m.key" name="check" :size="14" class="text-accent" /></span>
          <span>{{ m.emoji }}</span>{{ m.label }}
        </button>
        <div class="border-t border-line my-1"></div>
        <button class="menu-item" @click="$emit('mode', lineMode.key)">
          <span class="w-4"><Icon v-if="mode === lineMode.key" name="check" :size="14" class="text-accent" /></span>
          <span>{{ lineMode.emoji }}</span>{{ lineMode.label }}
        </button>
        <div class="border-t border-line my-1"></div>
        <button class="menu-item" @click="$emit('fare')">
          <span class="w-4"><Icon name="wallet" :size="14" /></span>
          {{ fare ? `交通費 ${fmtCost(fare, fareCurrency)}` : '填寫這段交通費' }}
        </button>
      </div>
    </Popover>
    <a
      v-if="railUrl && (['rail', 'air', 'sea'].includes(seg.info.kind) || seg.info.key === 'bus')"
      :href="railUrl"
      target="_blank"
      rel="noopener"
      class="inline-flex shrink-0 items-center gap-0.5 self-center h-7 px-1.5 rounded text-xs text-accent hover:bg-black/5"
      :title="seg.info.kind === 'air' ? '在 Google 航班查詢班次與票價' : '在 Google 地圖查詢實際班次'"
      @click.stop
    >
      {{ seg.info.kind === 'air' ? '查航班' : '查班次' }}<Icon name="external" :size="11" />
    </a>
  </div>
</template>

<script setup>
import Icon from '@/components/Icon.vue';
import Popover from '@/components/Popover.vue';
import { TRAVEL_MODES, fmtCost } from '@/utils/trip';

defineProps({
  seg: { type: Object, required: true }, // segmentInfo() 的結果
  mode: { type: String, default: null }, // 這段自己設定的交通方式（null = 跟隨預設）
  defaultLabel: { type: String, required: true },
  caption: { type: String, default: '' }, // 選單上方的說明，例如「這一段前往「X」」
  fare: { type: Number, default: null },
  fareCurrency: { type: String, default: null },
  railUrl: { type: String, default: '' },
  color: { type: String, required: true },
  indent: { type: Boolean, default: true },
  dashed: { type: Boolean, default: false },
});
defineEmits(['mode', 'fare']);

const roadModes = TRAVEL_MODES.filter((m) => m.kind === 'road');
const railModes = TRAVEL_MODES.filter((m) => m.kind === 'rail');
const longModes = TRAVEL_MODES.filter((m) => m.kind === 'air' || m.kind === 'sea');
const lineMode = TRAVEL_MODES.find((m) => m.kind === 'line');
</script>
