<template>
  <!-- 极简圆点评分：4px 圆点替代五星，半星以半透明呈现 -->
  <span class="rating-dots" :aria-label="`${value} 分`">
    <i v-for="n in 5" :key="n" :class="dotClass(n)"></i>
  </span>
</template>

<script setup>
const props = defineProps({
  value: { type: Number, default: 0 },
});
function dotClass(n) {
  if (props.value >= n) return 'on';
  if (props.value >= n - 0.5) return 'half';
  return '';
}
</script>

<style scoped>
.rating-dots { display: inline-flex; align-items: center; gap: 4px; }
.rating-dots i { width: 4px; height: 4px; border-radius: 50%; background: var(--wn-line); }
.rating-dots i.on { background: var(--wn-primary); }
.rating-dots i.half { background: var(--wn-primary); opacity: 0.4; }
</style>
