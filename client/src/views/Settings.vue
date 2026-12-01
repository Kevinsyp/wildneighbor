<template>
  <div class="page-no-tab">
    <van-nav-bar title="设置" left-arrow @click-left="smartBack(router, '/me')" />

    <!-- 隐私 -->
    <div class="wn-section-title">隐私</div>
    <van-cell-group inset>
      <van-cell title="帖子默认可见范围" :value="VIS_LABEL[defaultVisibility]" is-link @click="visVisible = true" />
      <van-cell title="关注/粉丝列表可见范围" :value="VIS_LABEL[followListVisibility]" label="默认仅自己可见，陌生人无法查看" is-link @click="flVisVisible = true" />
      <van-cell title="默认展示位置标签" label="关闭后发帖默认隐藏精确位置，仅显示城市">
        <template #right-icon><van-switch v-model="defaultLocationShow" size="22" @change="saveUserDefault" /></template>
      </van-cell>
      <van-cell title="允许通过野邻号搜到我" label="关闭后他人无法用账号ID搜索到你">
        <template #right-icon><van-switch v-model="settings.searchable_by_no" size="22" @change="saveSetting('searchable_by_no')" /></template>
      </van-cell>
      <van-cell title="个性化推荐" label="关闭后首页与今日观察按发布时间排序">
        <template #right-icon><van-switch v-model="settings.personalized_rec" size="22" @change="saveSetting('personalized_rec')" /></template>
      </van-cell>
      <van-cell title="黑名单管理" is-link @click="$router.push('/me?relation=blocks')" />
    </van-cell-group>

    <!-- 通知 -->
    <div class="wn-section-title">消息通知</div>
    <van-cell-group inset>
      <van-cell title="点赞与收藏通知">
        <template #right-icon><van-switch v-model="settings.push_like" size="22" @change="saveSetting('push_like')" /></template>
      </van-cell>
      <van-cell title="评论通知">
        <template #right-icon><van-switch v-model="settings.push_comment" size="22" @change="saveSetting('push_comment')" /></template>
      </van-cell>
      <van-cell title="新增关注通知">
        <template #right-icon><van-switch v-model="settings.push_follow" size="22" @change="saveSetting('push_follow')" /></template>
      </van-cell>
      <van-cell title="系统通知" label="活动与求助进展等通知；审核结果与账号处置必达">
        <template #right-icon><van-switch v-model="settings.push_system" size="22" @change="saveSetting('push_system')" /></template>
      </van-cell>
    </van-cell-group>
    <div class="wn-tip tip">关闭后对应通知不再入库展示；审核结果与账号处置通知始终保留。</div>

    <!-- 通用 -->
    <div class="wn-section-title">通用</div>
    <van-cell-group inset>
      <van-cell title="深色模式" :value="THEME_LABEL[themeMode]" is-link @click="themeVisible = true" />
      <van-cell title="清理缓存" :value="cacheSize" is-link @click="clearCache" />
    </van-cell-group>
    <van-popup v-model:show="themeVisible" position="bottom" round>
      <van-picker :columns="themeColumns" title="深色模式" @confirm="onThemeConfirm" @cancel="themeVisible = false" />
    </van-popup>

    <!-- 账号与安全 -->
    <div class="wn-section-title">账号与安全</div>
    <van-cell-group inset>
      <van-cell title="绑定手机" :value="me?.phone_mask || '未绑定'" />
      <van-cell title="退出登录" is-link @click="onLogout" />
      <van-cell title="账号注销" is-link class="danger-cell" @click="deactVisible = true" />
    </van-cell-group>

    <!-- 注销状态页（审计 P2-8）：冷静期倒计时 + 撤销入口 -->
    <van-dialog v-model:show="deactStatusVisible" title="注销申请已提交" :show-cancel-button="false" confirm-button-text="我知道了">
      <div class="deact-status">
        <div class="ds-days"><b>{{ deactRemainDays }}</b> 天后账号将被匿名化清除</div>
        <div class="wn-tip">冷静期内重新登录即自动撤销注销申请，账号与全部内容恢复正常。</div>
        <van-button round block type="primary" style="margin-top:14px;" @click="reloginCancel">重新登录并撤销注销</van-button>
      </div>
    </van-dialog>

    <div class="ver">野邻 {{ APP_VERSION }}</div>

    <!-- 默认可见范围 -->
    <van-popup v-model:show="visVisible" position="bottom" round>
      <van-picker :columns="visColumns" title="帖子默认可见范围" @confirm="onVisConfirm" @cancel="visVisible = false" />
    </van-popup>
    <van-popup v-model:show="flVisVisible" position="bottom" round>
      <van-picker :columns="flVisColumns" title="关注/粉丝列表可见范围" @confirm="onFlVisConfirm" @cancel="flVisVisible = false" />
    </van-popup>

    <!-- 注销：风险告知 + 勾选同意 + 选择原因 -->
    <van-dialog v-model:show="deactVisible" title="账号注销" show-cancel-button confirm-button-text="提交申请"
      :before-close="onDeactivate">
      <div class="deact">
        <van-notice-bar left-icon="warning-o" wrapable text="注销后所有记录、帖子、互动与个人资料将永久清除，且无法恢复。" />
        <div class="deact-reason">
          <div class="wn-tip" style="margin-bottom:6px;">请选择注销原因</div>
          <van-radio-group v-model="deactReason">
            <van-radio name="不再使用" style="margin-bottom:8px;">不再使用</van-radio>
            <van-radio name="担心隐私" style="margin-bottom:8px;">担心隐私</van-radio>
            <van-radio name="其他">其他</van-radio>
          </van-radio-group>
        </div>
        <van-checkbox v-model="deactAgree" icon-size="16" class="deact-agree">
          <span class="wn-tip">我已知晓数据将被永久清除，同意注销</span>
        </van-checkbox>
        <div class="wn-tip" style="margin-top:10px;">提交后进入 15 天冷静期，期间任意登录即自动撤销申请。</div>
      </div>
    </van-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast, showConfirmDialog } from 'vant';
import { request } from '../api.js';
import { fetchMe, logout } from '../store.js';
import { APP_VERSION } from '../legal.js';
import { themeMode, setThemeMode } from '../theme.js';

const router = useRouter();

// 深色模式（审计 P2-3）：跟随系统 / 浅色 / 深色
const THEME_LABEL = { auto: '跟随系统', light: '浅色', dark: '深色' };
const themeVisible = ref(false);
const themeColumns = [
  { text: '跟随系统', value: 'auto' },
  { text: '浅色', value: 'light' },
  { text: '深色', value: 'dark' },
];
function onThemeConfirm({ selectedValues }) {
  setThemeMode(selectedValues[0]);
  themeVisible.value = false;
}
const me = ref(null);
const settings = reactive({ push_like: true, push_comment: true, push_follow: true, push_system: true, searchable_by_no: true, personalized_rec: true });
const defaultVisibility = ref(3);
const defaultLocationShow = ref(true);

const VIS_LABEL = { 1: '仅自己可见', 2: '好友可见', 3: '所有人可见' };
const visColumns = [
  { text: '所有人可见', value: 3 },
  { text: '好友可见（互相关注）', value: 2 },
  { text: '仅自己可见', value: 1 },
];
const visVisible = ref(false);

// 关注/粉丝列表可见范围（默认仅自己）
const followListVisibility = ref(1);
const flVisVisible = ref(false);
const flVisColumns = [
  { text: '仅自己可见', value: 1 },
  { text: '好友可见（互相关注）', value: 2 },
  { text: '所有人可见', value: 3 },
];
async function onFlVisConfirm({ selectedOptions }) {
  const v = selectedOptions[0].value;
  try {
    await request('/settings', { method: 'PATCH', body: { follow_list_visibility: v } });
    followListVisibility.value = v;
    flVisVisible.value = false;
  } catch { /* request 已 toast */ }
}

async function saveSetting(key) {
  try {
    await request('/settings', { method: 'PATCH', body: { [key]: settings[key] ? 1 : 0 } });
  } catch {
    settings[key] = !settings[key]; // 失败回滚开关
  }
}
async function saveUserDefault() {
  try {
    await request('/users/me', { method: 'PATCH', body: { default_location_show: defaultLocationShow.value ? 1 : 0 }, silent: true });
  } catch {
    defaultLocationShow.value = !defaultLocationShow.value;
    showToast('保存失败');
  }
}
async function onVisConfirm({ selectedOptions }) {
  const v = selectedOptions[0].value;
  try {
    await request('/users/me', { method: 'PATCH', body: { default_visibility: v } });
    defaultVisibility.value = v;
    visVisible.value = false;
  } catch { /* request 已 toast */ }
}

// ---- 清理缓存：只清本地缓存数据，不动登录态（审计 P2-8）----
const cacheSize = ref('');
const CACHE_KEYS = ['wn_location', 'wn_pwa_dismissed_at'];
async function calcCache() {
  let bytes = 0;
  for (const k of CACHE_KEYS) bytes += (localStorage.getItem(k) || '').length * 2;
  // PWA 静态资源缓存一并计入
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      for (const k of keys) {
        const cache = await caches.open(k);
        const reqs = await cache.keys();
        bytes += reqs.length * 200 * 1024; // 估算值，仅用于展示量级
      }
    }
  } catch { /* 忽略 */ }
  cacheSize.value = bytes > 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : bytes > 1024 ? (bytes / 1024).toFixed(1) + ' KB' : bytes + ' B';
}
async function clearCache() {
  try {
    await showConfirmDialog({ title: '清理缓存', message: '将清除本地缓存的位置等临时数据与离线资源，不影响账号与内容。' });
  } catch { return; }
  CACHE_KEYS.forEach(k => localStorage.removeItem(k));
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    }
  } catch { /* 忽略 */ }
  calcCache();
  showToast('缓存已清理');
}

// ---- 退出登录 ----
async function onLogout() {
  try {
    await showConfirmDialog({ title: '退出登录', message: '确定退出当前账号吗？' });
  } catch { return; }
  logout();
  router.replace('/login');
}

// ---- 注销（审计 P2-8：提交后展示状态页，倒计时 + 撤销入口）----
const deactVisible = ref(false);
const deactReason = ref('不再使用');
const deactAgree = ref(false);
const deactStatusVisible = ref(false);
const deactRemainDays = ref(15);
async function onDeactivate(action) {
  if (action !== 'confirm') return true;
  if (!deactAgree.value) { showToast('请先勾选同意注销'); return false; }
  try {
    const d = await request('/users/me/deactivate', { method: 'POST', body: { reason: deactReason.value } });
    // 冷静期倒计时：申请时间 + 15 天
    const deadline = (d.deactivated_at || Date.now()) + (d.cooling_days || 15) * 86400_000;
    deactRemainDays.value = Math.max(0, Math.ceil((deadline - Date.now()) / 86400_000));
    logout();
    deactStatusVisible.value = true;
    return true;
  } catch {
    return false; // 前置校验不通过（如有未处理举报）留在弹窗
  }
}
function reloginCancel() {
  deactStatusVisible.value = false;
  router.replace({ path: '/login', query: { redirect: '/me' } });
}

onMounted(async () => {
  const { user, status } = await fetchMe();
  if (status === 'unauth') { router.replace({ path: '/login', query: { redirect: '/settings' } }); return; }
  if (!user) { showToast('网络异常，请稍后重试'); return; } // 保留在本页，不误判未登录
  me.value = user;
  defaultVisibility.value = user.default_visibility || 3;
  defaultLocationShow.value = !!user.default_location_show;
  const s = await request('/settings', { silent: true });
  if (s) {
    for (const k of Object.keys(settings)) settings[k] = !!s[k];
    followListVisibility.value = s.follow_list_visibility || 1;
  }
  calcCache();
});
</script>

<style scoped>
.tip { padding: 8px 20px 0; }
.danger-cell :deep(.van-cell__title) { color: #E5484D; }
.ver { text-align: center; font-size: 11px; color: var(--wn-text-sub); padding: 24px 0; }
.deact { padding: 12px 16px 16px; }
.deact-reason { margin: 14px 0; }
.deact-agree { align-items: flex-start; }
.deact-status { padding: 16px; }
.ds-days { font-size: 14px; margin-bottom: 8px; }
.ds-days b { font-size: 24px; color: var(--wn-danger); margin-right: 4px; }
</style>