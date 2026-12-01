<template>
  <div class="page-no-tab login-page">
    <div class="brand">
      <div class="logo">野邻</div>
      <div class="slogan">记录身边的城市动物 · WildNeighbor</div>
    </div>

    <div class="form wn-card">
      <van-button type="primary" block round @click="go('/signin')">登录</van-button>
      <van-button type="primary" plain block round class="reg-btn" @click="go('/register')">注册</van-button>
      <div class="guest" @click="$router.push('/')">先随便看看（游客可浏览公开内容）</div>
    </div>
  </div>
</template>

<script setup>
import { useRoute, useRouter } from 'vue-router';
import { safeRedirect } from '../router.js';

const route = useRoute();
const router = useRouter();

// 只透传有效的站内目标（净化掉指向登录/注册页自身的 redirect，防回弹死循环）
function go(path) {
  const q = {};
  const target = safeRedirect(route.query.redirect);
  if (target !== '/') q.redirect = target;
  router.push({ path, query: q });
}
</script>

<style scoped>
.login-page { padding: 0 20px; background: linear-gradient(180deg, var(--wn-primary-light) 0%, var(--wn-bg) 40%); }
.brand { text-align: center; padding: 64px 0 32px; }
.logo { font-size: 34px; font-weight: 700; color: var(--wn-primary-dark); letter-spacing: 2px; }
.slogan { font-size: 13px; color: var(--wn-text-sub); margin-top: 8px; }
.form { padding: 24px 16px; }
.reg-btn { margin-top: 14px; }
.guest { text-align: center; font-size: 13px; color: var(--wn-text-sub); margin-top: 20px; cursor: pointer; }
</style>
