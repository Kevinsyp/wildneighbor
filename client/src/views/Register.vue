<template>
  <div class="page-no-tab login-page">
    <div class="brand">
      <div class="logo">野邻</div>
      <div class="slogan">记录身边的城市动物 · WildNeighbor</div>
    </div>

    <div class="form wn-card">
      <div class="form-title">注册</div>
      <van-field v-model="phone" type="tel" maxlength="11" label="手机号" placeholder="11位手机号" :error-message="phoneError"
        @update:model-value="phoneError = ''" />
      <van-field v-model="code" type="digit" maxlength="6" label="验证码" placeholder="6位短信验证码">
        <template #button>
          <van-button size="small" type="primary" plain :disabled="countdown > 0 || sending" :loading="sending" @click="sendCode">
            {{ countdown > 0 ? `${countdown}s` : '获取验证码' }}
          </van-button>
        </template>
      </van-field>
      <div class="wn-tip" style="margin:0 4px 8px;">新用户需填写出生日期并同意协议；已注册的手机号将直接登录，沿用原有资料。</div>
      <van-field :model-value="birthDate" label="出生日期" placeholder="选择年月日（须年满14周岁）" is-link readonly @click="birthVisible = true" />
      <div class="agreement">
        <van-checkbox v-model="agreed" icon-size="15" shape="square">
          <span class="wn-tip">我已阅读并同意</span>
        </van-checkbox>
        <span class="link" @click="showDoc('用户协议')">《用户协议》</span>
        <span class="wn-tip">与</span>
        <span class="link" @click="showDoc('隐私政策')">《隐私政策》</span>
      </div>
      <van-button type="primary" block round :loading="loading" @click="register">注册</van-button>
      <div class="switch">已有账号？<span class="link" @click="goLogin">去登录</span></div>
    </div>

    <van-popup v-model:show="birthVisible" position="bottom" round>
      <van-date-picker v-model="birthPick" title="选择出生日期" :min-date="minBirth" :max-date="maxBirth"
        @confirm="({ selectedValues }) => { birthDate = selectedValues.join('-'); birthVisible = false; }" @cancel="birthVisible = false" />
    </van-popup>

    <van-dialog v-model:show="docVisible" :title="docTitle" :show-confirm-button="true" confirm-button-text="我知道了">
      <div class="doc-body">
        <div class="wn-tip doc-ver">版本：{{ LEGAL_VERSION }} · 勾选同意即记录同意时间</div>
        <template v-for="(sec, i) in LEGAL_DOCS[docTitle] || []" :key="i">
          <p class="doc-h">{{ sec.h }}</p>
          <p>{{ sec.p }}</p>
        </template>
      </div>
    </van-dialog>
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
import { LEGAL_DOCS, LEGAL_VERSION } from '../legal.js';

const route = useRoute();
const router = useRouter();
const { phone, code, phoneError, sending, countdown, validPhone, sendCode } = useAuthForm();
const loading = ref(false);
const birthDate = ref('');
const birthVisible = ref(false);
// 生日上限精确到「今天减14年」（审计：原按年份粗算会放过未满14周岁的日期）
const minBirth = new Date(new Date().getFullYear() - 120, 0, 1);
const maxBirth = new Date(new Date().getFullYear() - 14, new Date().getMonth(), new Date().getDate());
const birthPick = ref([String(new Date().getFullYear() - 25), '01', '01']);
const agreed = ref(false);
const docVisible = ref(false);
const docTitle = ref('');

// 支持从登录页带手机号跳转（/register?phone=…），自动回填
if (/^1\d{10}$/.test(String(route.query.phone || ''))) phone.value = String(route.query.phone);

function showDoc(title) { docTitle.value = title; docVisible.value = true; }

function goLogin() {
  const q = {};
  const target = safeRedirect(route.query.redirect);
  if (target !== '/') q.redirect = target;
  if (/^1\d{10}$/.test(phone.value)) q.phone = phone.value;
  router.push({ path: '/signin', query: q });
}

// 本地生日校验（与服务端 parseBirthDate 同口径）：格式、14周岁、120岁上限
function birthError(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '请选择出生日期';
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return '出生日期不存在';
  const t = new Date();
  let age = t.getFullYear() - y;
  if (t.getMonth() + 1 < m || (t.getMonth() + 1 === m && t.getDate() < d)) age--;
  if (age < 14) return '须年满14周岁方可注册';
  if (age > 120) return '出生日期不合法';
  return null;
}

async function register() {
  if (!validPhone()) return;
  if (!/^\d{6}$/.test(code.value)) return showToast('请输入6位验证码');
  // 合规前置（P0-3）：新账号注册必须先勾选协议并选生日，再提交消耗验证码；
  // 已注册手机号服务端会直接沿用既有资料登录，此校验不影响老用户。
  if (!agreed.value) return showToast('请先阅读并勾选用户协议与隐私政策');
  const be = birthError(birthDate.value);
  if (be) return showToast(be);
  loading.value = true;
  try {
    const body = { phone: phone.value, code: code.value, mode: 'register', birth_date: birthDate.value, agreed: true };
    const d = await request('/auth/login/sms-cloud', { method: 'POST', auth: false, silent: true, body });
    setTokens(d.token, d.refresh_token);
    showSuccessToast(d.is_new ? '注册成功，欢迎加入野邻' : '该手机号已注册，已为你直接登录');
    // 注册成功回跳来源页（净化后），无来源则进首页
    router.replace(safeRedirect(route.query.redirect));
    fetchMe();
  } catch (e) {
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
.agreement { display: flex; align-items: center; flex-wrap: wrap; gap: 2px; margin: 14px 4px; }
.link { color: var(--wn-primary-dark); font-size: 13px; cursor: pointer; }
.switch { text-align: center; font-size: 13px; color: var(--wn-text-sub); margin-top: 14px; }
.doc-body { padding: 16px; font-size: 13px; line-height: 1.8; color: var(--wn-text-sub); max-height: 50vh; overflow: auto; }
.doc-ver { margin-bottom: 8px; }
.doc-h { font-weight: 600; color: var(--wn-text); margin-top: 10px; }
</style>
