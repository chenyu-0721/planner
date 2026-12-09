<template>
  <Modal :model-value="modelValue" title="匯出到 Google 地圖" width="480px" @update:model-value="$emit('update:modelValue', $event)">
    <div class="px-4 sm:px-6 pb-2 space-y-4">
      <!-- 選哪幾天 -->
      <div>
        <div class="flex items-center justify-between mb-1.5">
          <span class="text-sm font-semibold">要匯出的天數</span>
          <button class="text-xs text-accent hover:underline cursor-pointer" @click="toggleAll">{{ allOn ? '全部取消' : '全選' }}</button>
        </div>
        <div class="rounded-xl border border-line divide-y divide-line overflow-hidden">
          <label
            v-for="g in groups"
            :key="g.date"
            class="flex items-center gap-2.5 px-3 h-11"
            :class="pointCount(g) ? 'cursor-pointer hover:bg-hover' : 'opacity-50'"
          >
            <input v-model="picked" type="checkbox" :value="g.date" :disabled="!pointCount(g)" />
            <span class="size-2.5 rounded-full shrink-0" :style="{ background: g.color }"></span>
            <span class="text-sm font-semibold shrink-0">{{ g.title }}</span>
            <span class="text-xs text-ink-3 truncate">{{ g.subtitle }}</span>
            <span class="ml-auto text-xs text-ink-3 shrink-0">{{ g.stops.length ? `${g.stops.length} 個地點` : pointCount(g) ? '只有住宿' : '沒有地點' }}</span>
          </label>
        </div>
      </div>

      <!-- 格式與分檔 -->
      <div class="grid grid-cols-2 gap-3">
        <div>
          <div class="text-sm font-semibold mb-1.5">格式</div>
          <div class="seg">
            <button :class="format === 'kml' ? 'seg-on' : ''" @click="format = 'kml'">KML</button>
            <button :class="format === 'kmz' ? 'seg-on' : ''" @click="format = 'kmz'">KMZ</button>
          </div>
        </div>
        <div>
          <div class="text-sm font-semibold mb-1.5">檔案</div>
          <div class="seg">
            <button :class="split ? 'seg-on' : ''" @click="split = true">每天一個</button>
            <button :class="!split ? 'seg-on' : ''" @click="split = false">合成一個</button>
          </div>
        </div>
      </div>

      <div class="space-y-1.5">
        <label class="flex items-center gap-2 text-sm cursor-pointer"><input v-model="withRoute" type="checkbox" />包含路線（地點之間的連線）</label>
        <label class="flex items-center gap-2 text-sm cursor-pointer"><input v-model="withLodging" type="checkbox" />包含當天的住宿</label>
      </div>

      <div class="rounded-xl bg-[#f5f9fd] border border-[#d6e6f5] px-3 py-2.5 text-xs leading-5 text-ink-2">
        <div class="font-semibold text-ink mb-0.5">怎麼匯入 Google 地圖？</div>
        <ol class="list-decimal pl-4">
          <li>開啟 <a href="https://www.google.com/maps/d/" target="_blank" rel="noopener" class="text-accent hover:underline">Google 我的地圖</a>，建立新地圖</li>
          <li>在圖層點「匯入」，選剛下載的檔案</li>
          <li>{{ split ? '每天一個檔，各自匯入成一個圖層，就能分天開關（一張地圖最多 10 個圖層）' : '合成一個檔時，所有天數會在同一個圖層' }}</li>
        </ol>
        <div class="mt-1 text-ink-3">手機 Google 地圖 App 的「你的地圖」也看得到。</div>
      </div>
    </div>
    <template #footer>
      <button class="btn btn-default" @click="$emit('update:modelValue', false)">取消</button>
      <button class="btn btn-primary" :disabled="!picked.length || busy" @click="download">
        <Icon name="download" :size="15" />下載{{ fileCount > 1 ? ` ${fileCount} 個檔案` : '' }}
      </button>
    </template>
  </Modal>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import Icon from '@/components/Icon.vue';
import Modal from '@/components/Modal.vue';
import { useUiStore } from '@/stores/ui';
import { fmtStopMoney, stopCategory } from '@/utils/trip';
import { fmtBookingTime } from '@/utils/tripPrep';
import {
  buildKml, downloadBlob, kmlBlob, safeFileName, stopDescription,
} from '@/utils/kml';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  tripName: { type: String, default: '行程' },
  groups: { type: Array, required: true }, // TripView 的每天資料（stops、lodging、color…）
  routes: { type: Object, default: () => ({}) }, // { [date]: { lines, ids } }
  initialDates: { type: Array, default: null }, // 從某一天的選單打開時只勾那天
});
defineEmits(['update:modelValue']);

const ui = useUiStore();
const picked = ref([]);
const format = ref('kml');
const split = ref(true);
const withRoute = ref(true);
const withLodging = ref(true);
const busy = ref(false);

const lodgingsOf = (g) => {
  const seen = new Set();
  return [['morning', g.lodging?.morning], ['night', g.lodging?.night]]
    .filter(([, b]) => b && b.lat != null && b.lng != null && !seen.has(b.id) && seen.add(b.id));
};
const pointCount = (g) => g.stops.length + lodgingsOf(g).length;
const available = computed(() => props.groups.filter(pointCount).map((g) => g.date));
const allOn = computed(() => available.value.length > 0 && available.value.every((d) => picked.value.includes(d)));
const fileCount = computed(() => (split.value ? picked.value.length : Math.min(1, picked.value.length)));

watch(() => props.modelValue, (open) => {
  if (!open) return;
  const init = props.initialDates?.filter((d) => available.value.includes(d));
  picked.value = init?.length ? [...init] : [...available.value];
});

function toggleAll() {
  picked.value = allOn.value ? [] : [...available.value];
}

function folderFor(g) {
  const points = g.stops.map((s, i) => ({
    name: `${i + 1}. ${s.title}`,
    description: stopDescription(s, { category: stopCategory(s), cost: s.cost ? fmtStopMoney(s.cost, s.currency) : '' }),
    lat: s.lat,
    lng: s.lng,
  }));
  if (withLodging.value) {
    for (const [when, b] of lodgingsOf(g)) {
      const lines = [when === 'morning' ? '早上從這裡出發' : '晚上住這裡'];
      if (b.fromPlace) lines.push(`📍 ${b.fromPlace}`);
      if (when === 'night' && b.startAt) lines.push(`入住 ${fmtBookingTime(b.startAt)}`);
      if (when === 'morning' && b.endAt) lines.push(`退房 ${fmtBookingTime(b.endAt)}`);
      points.push({
        name: `🏨 住宿：${b.title}`, description: lines.join('\n'), lat: b.lat, lng: b.lng, kind: 'lodging',
      });
    }
  }
  const lines = [];
  if (withRoute.value && g.stops.length > 1) {
    const saved = props.routes[g.date];
    const usable = saved?.ids === g.stops.map((s) => s.id).join(',') && saved.lines?.length;
    if (usable) {
      // 已經算好的實際路線（沿道路）
      saved.lines.forEach((l, i) => {
        const a = g.stops[l.segIndex];
        const b = g.stops[l.segIndex + 1];
        lines.push({ name: a && b ? `${a.title} → ${b.title}` : `${g.title}路線 ${i + 1}`, coords: l.coords });
      });
    } else {
      // 還沒算路線：用直線連起來
      for (let i = 0; i < g.stops.length - 1; i++) {
        const a = g.stops[i];
        const b = g.stops[i + 1];
        lines.push({ name: `${a.title} → ${b.title}`, coords: [[a.lat, a.lng], [b.lat, b.lng]] });
      }
    }
  }
  return {
    name: `${g.title} ${g.subtitle}`, color: g.color, points, lines,
  };
}

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function download() {
  const chosen = props.groups.filter((g) => picked.value.includes(g.date));
  if (!chosen.length) return;
  busy.value = true;
  try {
    const ext = format.value;
    if (split.value) {
      for (const [i, g] of chosen.entries()) {
        const kml = buildKml(`${props.tripName}・${g.title} ${g.subtitle}`, [folderFor(g)]);
        const md = g.date.slice(5).replace('-', '');
        downloadBlob(kmlBlob(kml, ext), `${safeFileName(props.tripName)}-第${g.index + 1}天-${md}.${ext}`);
        if (i < chosen.length - 1) await wait(400); // 連續下載太快瀏覽器會擋
      }
    } else {
      const kml = buildKml(props.tripName, chosen.map(folderFor));
      downloadBlob(kmlBlob(kml, ext), `${safeFileName(props.tripName)}.${ext}`);
    }
    ui.toast(chosen.length > 1 && split.value ? `已下載 ${chosen.length} 個檔案（瀏覽器若詢問，請允許下載多個檔案）` : '已下載', 'success');
  } catch (e) {
    ui.error(e);
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.seg {
  display: flex;
  padding: 3px;
  gap: 2px;
  border-radius: 10px;
  background: #f0f0f0;
}
.seg button {
  flex: 1;
  height: 30px;
  border-radius: 8px;
  font-size: 13px;
  color: var(--color-ink-3);
  cursor: pointer;
  white-space: nowrap;
}
.seg button.seg-on {
  background: #fff;
  color: var(--color-ink);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}
</style>
