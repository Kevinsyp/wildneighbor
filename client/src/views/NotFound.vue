<template>
  <div class="page-no-tab nf">
    <van-nav-bar title="页面不存在" left-arrow @click-left="smartBack(router, '/')" />
    <div class="nf-body">
      <van-icon name="warn-o" size="56" color="#CCCCCC" />
      <div class="nf-title">没有找到这个页面</div>
      <div class="wn-tip">链接可能已失效或地址有误</div>
      <div class="nf-acts">
        <van-button round type="primary" @click="router.replace('/')">回首页</van-button>
        <van-button round plain @click="smartBack(router, '/')">返回上一页</van-button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
const router = useRouter();
</script>

<style scoped>
.nf-body { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 80px 24px; text-align: center; }
.nf-title { font-size: 17px; font-weight: 600; }
.nf-acts { display: flex; gap: 12px; margin-top: 20px; }
</style>
