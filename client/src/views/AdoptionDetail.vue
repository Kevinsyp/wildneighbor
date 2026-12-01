<template>
  <div class="page-no-tab">
    <van-nav-bar title="领养详情" left-arrow @click-left="smartBack(router, '/adoption')">
      <template #right>
        <van-icon name="share-o" size="18" @click="share" />
      </template>
    </van-nav-bar>

    <div v-if="loading" class="state-wrap"><van-loading size="24">加载中…</van-loading></div>
    <LoadError v-else-if="loadError" :message="loadError" @retry="load" @back="smartBack(router, '/adoption')" />

    <template v-else-if="a">
      <van-notice-bar v-if="a.audit_label" left-icon="info-o" :text="`该领养信息${a.audit_label}，仅你可见`" />

      <!-- 档案头 -->
      <div class="wn-card head-card" @click="$router.push(`/animal/${a.animal_id}`)">
        <img :src="a.animal.cover_url" class="h-cover" />
        <div class="h-body">
          <div class="h-name">
            {{ a.animal.primary_name }}
            <span class="wn-tag" :class="'st-' + a.status">{{ a.status_label }}</span>
          </div>
          <div class="wn-tip h-meta">
            <span v-if="a.city">{{ a.city.name }}</span>
            <span>{{ CATEGORY_LABEL[a.animal.category] || '其他' }}</span>
            <span>{{ timeAgo(a.created_at) }}发布</span>
          </div>
          <div class="wn-tip h-link">查看完整档案 <van-icon name="arrow" /></div>
        </div>
      </div>

      <!-- 基础信息 -->
      <div class="wn-card info-card">
        <div class="sec-title">基础信息</div>
        <div class="info-grid">
          <div class="info-item"><span class="k">性别</span><span class="v">{{ GENDER[a.gender] || '不确定' }}</span></div>
          <div class="info-item"><span class="k">年龄段</span><span class="v">{{ a.age_range || '不确定' }}</span></div>
          <div class="info-item"><span class="k">绝育</span><span class="v">{{ YN[a.is_neutered] }}</span></div>
          <div class="info-item"><span class="k">免疫</span><span class="v">{{ YN[a.is_vaccinated] }}</span></div>
          <div class="info-item" v-if="a.temper"><span class="k">性格</span><span class="v">{{ TEMPER_LABEL[a.temper] || '—' }}</span></div>
          <div class="info-item"><span class="k">同城优先</span><span class="v">{{ a.same_city ? '是' : '不限' }}</span></div>
          <div class="info-item"><span class="k">接受回访</span><span class="v">{{ a.accept_visit ? '是' : '否' }}</span></div>
        </div>
        <div v-if="a.vaccine" class="info-line"><span class="k">疫苗情况</span>{{ a.vaccine }}</div>
        <div v-if="a.health" class="info-line"><span class="k">健康状况</span>{{ a.health }}</div>
      </div>

      <!-- 领养要求 -->
      <div v-if="a.requirement" class="wn-card info-card">
        <div class="sec-title">领养要求</div>
        <div class="req-text">{{ a.requirement }}</div>
      </div>

      <!-- 发布者 -->
      <div class="wn-card pub-card" @click="$router.push(`/user/${a.publisher.id}`)">
        <img v-if="a.publisher?.avatar_url" :src="a.publisher.avatar_url" class="p-avatar" />
        <span v-else class="avatar-fallback p-avatar">{{ a.publisher?.nickname?.[0] }}</span>
        <div class="p-body">
          <div class="p-name">{{ a.publisher?.nickname }}</div>
          <div class="wn-tip">发布者 · 点击查看主页</div>
        </div>
        <van-icon name="arrow" color="#CCCCCC" />
      </div>

      <!-- 联系方式 -->
      <div class="wn-card info-card">
        <div class="sec-title">联系方式</div>
        <div class="contact-line">
          <van-icon :name="a.contact?.type === 2 ? 'phone-o' : 'chat-o'" />
          <span>{{ a.contact?.label }}</span>
        </div>
        <div class="wn-tip contact-tip">不收费、不用于繁殖与转卖，建议签书面协议并接受回访。警惕收费领养与活体交易。</div>
      </div>

      <!-- 底部操作 -->
      <div class="bottom-bar">
        <template v-if="a.is_mine">
          <template v-if="a.status === 1 || a.status === 2">
            <van-button v-if="a.status === 1" round plain block @click="setStatus(2)">标记沟通中</van-button>
            <van-button round type="primary" block @click="setStatus(3)">已领养</van-button>
            <van-button round plain type="danger" block @click="setStatus(4)">关闭</van-button>
          </template>
          <van-button v-else-if="a.status === 4" round type="primary" block :loading="republishPending" @click="republish">重新发布</van-button>
          <div v-else class="wn-tip done-tip"><van-icon name="like-o" /> 已找到家，{{ expireDays }} 天后自动下架</div>
        </template>
        <template v-else>
          <van-button v-if="a.status === 3" round block disabled>已被领养</van-button>
          <van-button v-else-if="a.contact_state === 'pending'" round block disabled>申请已发送，等待同意</van-button>
          <van-button v-else round type="primary" block :loading="contactPending" @click="onContact">
            {{ a.contact_state === 'chat' ? '私信联系' : '申请联系' }}
          </van-button>
        </template>
      </div>
      <div class="bar-holder"></div>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast, showConfirmDialog } from 'vant';
import { request } from '../api.js';
import { store, fetchMe, timeAgo, CATEGORY_LABEL, TEMPER_LABEL } from '../store.js';
import { contactFlow } from '../contact.js';
import LoadError from '../components/LoadError.vue';

const route = useRoute();
const router = useRouter();
const GENDER = { 1: '弟弟', 2: '妹妹', 3: '不确定' };
const YN = { 0: '未知', 1: '是', 2: '否' };

const a = ref(null);
const loading = ref(true);
const loadError = ref('');
const contactPending = ref(false);
const republishPending = ref(false);
const actionPending = ref(false);

const expireDays = computed(() => a.value?.expire_at ? Math.max(0, Math.ceil((a.value.expire_at - Date.now()) / 86400000)) : 0);

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    a.value = await request(`/adoptions/${route.params.id}`, { silent: true });
  } catch (e) {
    loadError.value = e.code === 40001 ? '领养信息不存在或已下架' : '加载失败，请检查网络后重试';
  }
  loading.value = false;
}

async function onContact() {
  if (contactPending.value) return;
  contactPending.value = true;
  const before = a.value.contact_state;
  const sent = await contactFlow({
    scene: 1, objectId: a.value.id, publisherId: a.value.publisher.id,
    contactState: before, contact: a.value.contact, router, redirect: route.fullPath,
  });
  // 申请成功后刷新联系状态（pending）
  if (sent && a.value) {
    try { a.value = await request(`/adoptions/${route.params.id}`, { silent: true }); } catch { /* 保留原状态 */ }
  }
  contactPending.value = false;
}

async function setStatus(status) {
  if (actionPending.value) return;
  if (status === 3) {
    try { await showConfirmDialog({ title: '确认已领养', message: `确认「${a.value.animal.primary_name}」已被领养？档案将标记为「已找到家」，信息 7 天后自动下架。` }); } catch { return; }
  }
  if (status === 4) {
    try { await showConfirmDialog({ title: '关闭领养信息', message: '关闭后不再展示，之后可在「我的领养」重新发布。确定吗？' }); } catch { return; }
  }
  actionPending.value = true;
  try {
    await request(`/adoptions/${a.value.id}`, { method: 'PATCH', body: { status } });
    showToast('已更新');
    load();
  } catch { /* 提示已统一处理 */ }
  actionPending.value = false;
}

async function republish() {
  if (republishPending.value) return;
  republishPending.value = true;
  try {
    const d = await request(`/adoptions/${a.value.id}/republish`, { method: 'POST' });
    showToast(d.under_review ? '已重新提交，审核通过后展示' : '已重新发布');
    load();
  } catch { /* 提示已统一处理 */ }
  republishPending.value = false;
}

// 分享（保留 sharecode，托管网关对新访客必需）
async function share() {
  const sc = new URLSearchParams(location.search).get('sharecode');
  const url = `${location.origin}/adoption/${a.value.id}${sc ? `?sharecode=${encodeURIComponent(sc)}` : ''}`;
  const title = `${a.value.animal.primary_name} 待领养 · 野邻`;
  if (navigator.share) {
    try { await navigator.share({ title, text: a.value.requirement?.slice(0, 60) || '来看看这只等待新家的小动物', url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast(sc ? '链接已复制，可粘贴分享' : '链接已复制（缺少分享码，新访客可能无法打开）');
  } catch { showToast(url); }
}

onMounted(async () => {
  if (store.token && !store.user) await fetchMe();
  load();
});
</script>

<style scoped>
.state-wrap { display: flex; justify-content: center; padding: 80px 0; }
.head-card { display: flex; gap: 12px; margin: 10px; padding: 12px; cursor: pointer; }
.h-cover { width: 88px; height: 88px; border-radius: 10px; object-fit: cover; flex-shrink: 0; }
.h-body { flex: 1; min-width: 0; }
.h-name { font-size: 17px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
.h-meta { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
.h-meta span:not(:last-child)::after { content: '·'; margin-left: 6px; color: #CCCCCC; }
.h-link { margin-top: 8px; color: var(--wn-primary-dark); }
.wn-tag.st-1 { background: var(--wn-primary-light); color: var(--wn-primary-dark); }
.wn-tag.st-2 { background: #F5EFE0; color: #A08A4F; }
.wn-tag.st-3 { background: #E8F2E4; color: #5E8A4C; }
.wn-tag.st-4 { background: #ECECEC; color: #666666; }

.info-card { margin: 0 10px 10px; padding: 12px; }
.sec-title { font-size: 14px; font-weight: 600; margin-bottom: 8px; }
.info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px; }
.info-item { display: flex; justify-content: space-between; font-size: 13px; }
.info-item .k, .info-line .k { color: var(--wn-text-sub); }
.info-line { font-size: 13px; margin-top: 8px; line-height: 1.6; }
.info-line .k { margin-right: 8px; }
.req-text { font-size: 14px; line-height: 1.7; white-space: pre-wrap; word-break: break-word; }

.pub-card { display: flex; align-items: center; gap: 10px; margin: 0 10px 10px; padding: 12px; cursor: pointer; }
.p-avatar { width: 44px; height: 44px; border-radius: 50%; object-fit: cover; font-size: 18px; }
.p-body { flex: 1; min-width: 0; }
.p-name { font-size: 14px; font-weight: 600; }

.contact-line { display: flex; align-items: center; gap: 8px; font-size: 14px; color: var(--wn-primary-dark); }
.contact-tip { margin-top: 8px; line-height: 1.6; }

.bottom-bar { position: fixed; left: 0; right: 0; bottom: 0; display: flex; gap: 10px; padding: 10px 12px calc(10px + env(safe-area-inset-bottom)); background: #fff; border-top: 1px solid var(--wn-bg); z-index: 10; }
.bar-holder { height: 76px; }
.done-tip { flex: 1; text-align: center; color: #5E8A4C; padding: 8px 0; }
</style>