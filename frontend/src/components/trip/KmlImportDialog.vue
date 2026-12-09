<template>
  <Modal :model-value="modelValue" title="匯入 KML／KMZ" width="520px" :close-on-backdrop="!progress" @update:model-value="close">
    <div class="px-4 sm:px-6 pb-2 space-y-4">
      <!-- 選檔 -->
      <label
        class="flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-5 text-center cursor-pointer transition-colors"
        :class="dragging ? 'border-accent bg-accent-light' : 'border-line-2 hover:border-accent hover:bg-[#f5f9fd]'"
        @dragover.prevent="dragging = true"
        @dragleave="dragging = false"
        @drop.prevent="onDrop"
      >
        <input type="file" accept=".kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz" class="hidden" @change="onPick" />
        <Icon name="upload" :size="22" class="text-accent" />
        <span class="text-sm font-semibold">{{ fileName || '選擇 .kml 或 .kmz 檔' }}</span>
        <span class="text-xs text-ink-3">{{ fileName ? '點這裡換一個檔案' : '可以從 Google 我的地圖、Google Earth 匯出，也可以拖曳到這裡' }}</span>
      </label>

      <div v-if="reading" class="py-4 text-center text-sm text-ink-3">讀取中…</div>
      <p v-if="error" class="rounded-md bg-[#fdf3f4] px-3 py-2 text-sm text-[#a4262c]">{{ error }}</p>

      <template v-if="places.length">
        <!-- 放到哪裡 -->
        <div>
          <div class="text-sm font-semibold mb-1.5">加到哪裡</div>
          <select v-model="target" class="input select">
            <option v-if="hasDays" value="auto">依檔案裡的「第幾天」排入行程</option>
            <option value="backup">放到備選（還沒決定哪天）</option>
            <option v-for="d in days" :key="d.date" :value="d.date">排入{{ d.title }}・{{ d.subtitle }}</option>
          </select>
          <p v-if="target === 'auto'" class="mt-1 text-xs text-ink-3">對不到天數的地點會放到備選。</p>
        </div>

        <!-- 地點清單 -->
        <div>
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-sm font-semibold">找到 {{ places.length }} 個地點<span class="font-normal text-ink-3">・已選 {{ selected.size }}</span></span>
            <button class="text-xs text-accent hover:underline cursor-pointer" @click="toggleAll">{{ selected.size === places.length ? '全部取消' : '全選' }}</button>
          </div>
          <div class="rounded-xl border border-line max-h-[46vh] overflow-y-auto thin-scroll">
            <template v-for="grp in grouped" :key="grp.name">
              <div v-if="grouped.length > 1 || grp.name" class="sticky top-0 bg-[#fafafa] border-b border-line px-3 h-8 flex items-center text-xs font-semibold text-ink-3">
                {{ grp.name || '未分組' }}
                <span v-if="target === 'auto'" class="ml-auto font-normal">→ {{ destLabel(grp.items[0]) }}</span>
              </div>
              <label
                v-for="p in grp.items"
                :key="p.key"
                class="flex items-start gap-2.5 px-3 py-2 border-b border-line last:border-0 cursor-pointer hover:bg-hover"
              >
                <input type="checkbox" class="mt-1" :checked="selected.has(p.key)" @change="toggle(p.key)" />
                <span class="text-base leading-6 shrink-0">{{ emojiOf(p) }}</span>
                <span class="min-w-0 flex-1">
                  <span class="block text-sm leading-6 truncate">{{ p.title }}</span>
                  <span v-if="p.address || p.startTime" class="block text-xs text-ink-3 truncate">
                    <template v-if="p.startTime">{{ p.startTime }}{{ p.endTime ? `–${p.endTime}` : '' }}　</template>{{ p.address }}
                  </span>
                </span>
                <span v-if="p.exists" class="shrink-0 mt-0.5 rounded-full bg-hover px-2 h-5 inline-flex items-center text-[11px] text-ink-3">已在行程</span>
              </label>
            </template>
          </div>
        </div>
      </template>

      <div v-if="progress" class="space-y-1">
        <div class="text-xs text-ink-3">匯入中… {{ progress.done }} / {{ progress.total }}</div>
        <div class="h-1.5 rounded-full bg-hover overflow-hidden">
          <div class="h-full bg-accent transition-all" :style="{ width: `${(progress.done / progress.total) * 100}%` }"></div>
        </div>
      </div>
    </div>
    <template #footer>
      <button class="btn btn-default" :disabled="!!progress" @click="close(false)">取消</button>
      <button class="btn btn-primary" :disabled="!selected.size || !!progress" @click="submit">匯入 {{ selected.size || '' }} 個地點</button>
    </template>
  </Modal>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import Icon from '@/components/Icon.vue';
import Modal from '@/components/Modal.vue';
import { categoryInfo, customCategories, distanceKm } from '@/utils/trip';
import { readKmlFile } from '@/utils/kml';

const MAX = 200;

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  days: { type: Array, required: true },
  stops: { type: Array, required: true }, // 行程裡已有的地點（標出重複）
  progress: { type: Object, default: null }, // { done, total }
});
const emit = defineEmits(['update:modelValue', 'import']);

const fileName = ref('');
const reading = ref(false);
const error = ref('');
const dragging = ref(false);
const places = ref([]);
const selected = ref(new Set());
const target = ref('backup');

const hasDays = computed(() => places.value.some((p) => p.day && p.day <= props.days.length));

const grouped = computed(() => {
  const map = new Map();
  for (const p of places.value) {
    if (!map.has(p.group)) map.set(p.group, []);
    map.get(p.group).push(p);
  }
  return [...map].map(([name, items]) => ({ name, items }));
});

watch(() => props.modelValue, (open) => {
  if (open) reset();
});

function reset() {
  fileName.value = '';
  error.value = '';
  places.value = [];
  selected.value = new Set();
  target.value = 'backup';
}

function close(v = false) {
  if (props.progress) return;
  emit('update:modelValue', v);
}

const emojiOf = (p) => (p.customCategoryId ? customCategories.find((c) => c.id === p.customCategoryId)?.emoji : null) || categoryInfo(p.category).emoji;

function destOf(p) {
  if (target.value === 'backup') return null;
  if (target.value === 'auto') return p.day && p.day <= props.days.length ? props.days[p.day - 1].date : null;
  return target.value;
}
function destLabel(p) {
  const date = destOf(p);
  return date ? props.days.find((d) => d.date === date)?.title : '備選';
}

async function load(file) {
  if (!file) return;
  if (!/\.(kml|kmz)$/i.test(file.name)) {
    error.value = '請選擇 .kml 或 .kmz 檔案';
    return;
  }
  reset();
  fileName.value = file.name;
  reading.value = true;
  try {
    const { places: list } = await readKmlFile(file);
    if (!list.length) throw new Error('檔案裡沒有地點（只支援「點」，路線和區域不會匯入）');
    if (list.length > MAX) error.value = `地點太多，只會讀取前 ${MAX} 個`;
    places.value = list.slice(0, MAX).map((p, i) => ({
      ...p,
      key: i,
      exists: props.stops.some((s) => s.title === p.title && distanceKm(s, p) < 0.05),
    }));
    selected.value = new Set(places.value.filter((p) => !p.exists).map((p) => p.key));
    target.value = hasDays.value ? 'auto' : 'backup';
  } catch (e) {
    error.value = e.message || '無法讀取這個檔案';
  } finally {
    reading.value = false;
  }
}

function onPick(e) {
  load(e.target.files?.[0]);
  e.target.value = '';
}
function onDrop(e) {
  dragging.value = false;
  load(e.dataTransfer.files?.[0]);
}

function toggle(key) {
  const s = new Set(selected.value);
  if (s.has(key)) s.delete(key);
  else s.add(key);
  selected.value = s;
}
function toggleAll() {
  selected.value = selected.value.size === places.value.length ? new Set() : new Set(places.value.map((p) => p.key));
}

function submit() {
  const list = places.value.filter((p) => selected.value.has(p.key)).map((p) => {
    const date = destOf(p);
    return {
      title: p.title,
      lat: p.lat,
      lng: p.lng,
      address: p.address,
      notes: p.notes,
      category: p.category,
      customCategoryId: p.customCategoryId,
      date,
      isBackup: !date,
      // 時間只有排進某天才有意義
      startTime: date ? p.startTime : null,
      endTime: date && p.startTime ? p.endTime : null,
    };
  });
  emit('import', list);
}
</script>
