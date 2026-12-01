<template>
  <div class="page-no-tab login-page">
    <div class="brand">
      <div class="logo">野邻</div>
      <div class="slogan">记录身边的城市动物 · WildNeighbor</div>
    </div>

    <div class="form wn-card">
      <div class="form-title">登录</div>
      <van-field v-model="phone" type="tel" maxlength="11" label="手机号" placeholder="11位手机号" :error-message="phoneError"
        @update:model-value="phoneError = ''; hint = ''" />
      <van-field v-model="code" type="digit" maxlength="6" label="验证码" placeholder="6位短信验证码">
        <template #button>
          <van-button size="small" type="primary" plain :disabled="countdown > 0 || sending" :loading="sending" @click="sendCode">
            {{ countdown > 0 ? `${countdown}s` : '获取验证码' }}
          </van-button>
        </template>
      </van-field>
      <van-notice-bar v-if="hint === 'unregistered'" left-icon="info-o" wrapable color="#1989fa" background="#ecf9ff">
        该手机号尚未注册，
        <span class="link" @click="goRegister">去注册</span>
      </van-notice-bar>
      <van-button type="primary" block round :loading="loading" @click="login">登录</van-button>
      <div class="switch">还没有账号？<span class="link" @click="goRegister">去注册</span></div>
      <div class="guest" @click="$router.push('/')">先随便看看（游客可浏览公开内容）</div>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { showToast, showSuccessToast } from 'vant';
import { request } from '../api.js';
import { setTokens, fetchMe } from '../store.js';
import { useAuthForm } from '../auth-form.js';
import { safeRedirect } from '../router.js';

const route = useRoute();
const router = useRouter();
const { phone, code, phoneError, sending, countdown, validPhone, sendCode } = useAuthForm();
const loading = ref(false);
// 提交后由云端权威判断驱动引导：''=无 / unregistered=未注册（去注册）
const hint = ref('');

// 支持从注册页带手机号跳转（/signin?phone=…），自动回填
if (/^1\d{10}$/.test(String(route.query.phone || ''))) {
  phone.value = String(route.query.phone);
}

// 只透传有效的站内目标，不把登录页自身路径带下去
function goRegister() {
  const q = {};
  const target = safeRedirect(route.query.redirect);
  if (target !== '/') q.redirect = target;
  if (/^1\d{10}$/.test(phone.value)) q.phone = phone.value;
  router.push({ path: '/register', query: q });
}

async function login() {
  if (!validPhone()) return;
  if (!/^\d{6}$/.test(code.value)) return showToast('请输入6位验证码');
  loading.value = true;
  try {
    const d = await request('/auth/login/sms-cloud', {
      method: 'POST', auth: false, silent: true,
      body: { phone: phone.value, code: code.value, mode: 'login' },
    });
    setTokens(d.token, d.refresh_token);
    showSuccessToast(d.auto_profile ? '登录成功，可在「我的-编辑资料」完善信息' : '欢迎回来');
    // 先跳转再异步补资料：任何资料拉取失败都不阻断进入首页
    router.replace(safeRedirect(route.query.redirect));
    fetchMe();
  } catch (e) {
    // 40010=云端确认未注册→引导去注册；其余错误直接提示，不做资料补填引导
    if (e.code === 40010) hint.value = 'unregistered';
    if (e.message && e.message !== 'network' && e.message !== 'auth') showToast(e.message);
  } finally { loading.value = false; }
}
</script>

<style scoped>
.login-page { padding: 0 20px; background: linear-gradient(180deg, var(--wn-primary-light) 0%, var(--wn-bg) 40%); }
.brand { text-align: center; padding: 64px 0 32px; }
.logo { font-size: 34px; font-weight: 700; color: var(--wn-primary-dark); letter-spacing: 2px; }
.slogan { font-size: 13px; color: var(--wn-text-sub); margin-top: 8px; }
.form { padding: 20px 16px; }
.form-title { font-size: 18px; font-weight: 600; margin-bottom: 12px; }
.link { color: var(--wn-primary-dark); font-size: 13px; cursor: pointer; }
.switch { text-align: center; font-size: 13px; color: var(--wn-text-sub); margin-top: 14px; }
.guest { text-align: center; font-size: 13px; color: var(--wn-text-sub); margin-top: 16px; cursor: pointer; }
</style>
