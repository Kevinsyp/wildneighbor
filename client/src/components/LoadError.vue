<template>
  <div class="le">
    <van-icon name="warn-o" size="48" color="#CCCCCC" />
    <div class="le-msg">{{ message || '加载失败' }}</div>
    <div class="le-acts">
      <van-button size="small" round type="primary" @click="$emit('retry')">重试</van-button>
      <van-button size="small" round plain @click="$emit('back')">返回</van-button>
      <van-button size="small" round plain @click="$router.replace('/')">回首页</van-button>
    </div>
  </div>
</template>

<script setup>
defineProps({ message: { type: String, default: '' } });
defineEmits(['retry', 'back']);
</script>

<style scoped>
.le { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 72px 24px; text-align: center; }
.le-msg { font-size: 14px; color: var(--wn-text-sub); }
.le-acts { display: flex; gap: 10px; margin-top: 12px; }
</style>
