<template>
  <div class="w-[min(16rem,calc(100vw-2rem))]">
    <div class="px-2 pt-1 pb-1.5">
      <input ref="searchEl" v-model="keyword" class="input" placeholder="輸入名稱搜尋" @click.stop @keydown.enter.prevent="pickFirst" />
    </div>
    <div class="max-h-64 overflow-y-auto thin-scroll">
      <div v-if="selected.length && !keyword" class="px-3 pt-1 pb-0.5 text-xs font-semibold text-ink-3">已指派</div>
      <button v-for="m in selected" v-show="!keyword" :key="'s' + m.id" class="menu-item !h-10" @click="toggle(m.id)">
        <Avatar :user="m" :size="26" />
        <span class="flex-1 truncate">{{ m.displayName }}</span>
        <Icon name="x" :size="14" class="text-ink-3" />
      </button>
      <div class="px-3 pt-1 pb-0.5 text-xs font-semibold text-ink-3">{{ keyword ? '搜尋結果' : '計劃成員' }}</div>
      <button v-for="m in candidates" :key="m.id" class="menu-item !h-10" @click="toggle(m.id)">
        <Avatar :user="m" :size="26" />
        <span class="flex-1 truncate">{{ m.displayName }}</span>
        <Icon v-if="modelValue.includes(m.id)" name="check" :size="16" class="text-accent" />
      </button>
      <div v-if="!candidates.length" class="px-3 py-2 text-sm text-ink-3">{{ keyword ? '找不到成員' : '所有成員都已指派' }}</div>
    </div>
    <div v-if="showDone" class="flex items-center justify-between gap-2 px-3 pt-2 pb-1 mt-1 border-t border-line">
      <span class="text-xs text-ink-3">{{ modelValue.length ? `已選 ${modelValue.length} 人` : '可以選多人' }}</span>
      <button class="btn btn-primary !h-7 !px-3 text-xs" @click="$emit('done')">完成</button>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import Icon from './Icon.vue';
import Avatar from './Avatar.vue';

const props = defineProps({
  members: { type: Array, default: () => [] },
  modelValue: { type: Array, default: () => [] },
  showDone: { type: Boolean, default: false }, // 底部顯示「完成」按鈕
});
const emit = defineEmits(['update:modelValue', 'done']);
const keyword = ref('');
const searchEl = ref(null);

const selected = computed(() => props.members.filter((m) => props.modelValue.includes(m.id)));
const candidates = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return props.members.filter((m) => (kw
    ? m.displayName.toLowerCase().includes(kw) || m.username.toLowerCase().includes(kw)
    : !props.modelValue.includes(m.id)));
});

function toggle(id) {
  const ids = props.modelValue.includes(id) ? props.modelValue.filter((x) => x !== id) : [...props.modelValue, id];
  emit('update:modelValue', ids);
}

// 搜尋框按 Enter：指派第一個符合的人
function pickFirst() {
  const m = candidates.value[0];
  if (!m) return;
  if (!props.modelValue.includes(m.id)) toggle(m.id);
  keyword.value = '';
}

onMounted(() => searchEl.value?.focus());
</script>
