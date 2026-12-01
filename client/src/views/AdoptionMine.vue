<template>
  <div class="page-no-tab">
    <van-nav-bar title="我的领养" left-arrow @click-left="smartBack(router, '/adoption')">
      <template #right>
        <span class="pub-link" @click="$router.push('/adoption/publish')">+ 发布</span>
      </template>
    </van-nav-bar>

    <div class="adopt-list">
      <div v-for="a in list" :key="a.id" class="wn-card adopt-card">
        <img :src="a.animal.cover_url" class="a-cover" @click="$router.push(`/adoption/${a.id}`)" />
        <div class="a-body" @click="$router.push(`/adoption/${a.id}`)">
          <div class="a-name">
            {{ a.animal.primary_name }}
            <span class="wn-tag" :class="'st-' + a.status">{{ a.status_label }}</span>
            <span v-if="a.audit_label" class="wn-tag audit">{{ a.audit_label }}</span>
          </div>
          <div class="a-meta wn-tip">
            <span v-if="a.city">{{ a.city.name }}</span>
            <span>{{ timeAgo(a.created_at) }}发布</span>
            <span v-if="a.expire_at && a.status === 3">{{ Math.max(0, Math.ceil((a.expire_at - Date.now()) / 86400000)) }} 天后下架</span>
          </div>
          <div v-if="a.requirement" class="a-req">{{ a.requirement }}</div>
          <div v-if="a.status === 1 || a.status === 2" class="a-actions" @click.stop>
            <van-button v-if="a.status === 1" size="mini" round plain :disabled="a._pending" @click="setStatus(a, 2)">标记沟通中</van-button>
            <van-button size="mini" round type="primary" :disabled="a._pending" @click="setStatus(a, 3)">已领养</van-button>
            <van-button size="mini" round plain type="danger" :disabled="a._pending" @click="setStatus(a, 4)">关闭</van-button>
          </div>
          <div v-else-if="a.status === 3" class="wn-tip done-tip"><van-icon name="like-o" /> 已找到家，档案已联动更新</div>
          <div v-else-if="a.status === 4" class="a-actions" @click.stop>
            <van-button size="mini" round type="primary" :loading="a._pending" @click="republish(a)">重新发布</van-button>
          </div>
        </div>
      </div>
      <div v-if="loadError" class="wn-empty">
        <van-icon name="warn-o" size="40" style="color:#CCCCCC;" />
        <div style="margin-top:10px;">加载失败，请检查网络</div>
        <van-button size="small" round type="primary" style="margin-top:12px;" @click="load">重试</van-button>
      </div>
      <div v-else-if="loaded && !list.length" class="wn-empty">
        <van-icon name="like-o" size="40" style="color:#CCCCCC;" />
        <div style="margin-top:10px;">还没有发布过领养信息</div>
        <van-button round size="small" type="primary" style="margin-top:14px;" @click="$router.push('/adoption/publish')">去发布</van-button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast, showConfirmDialog } from 'vant';
import { request } from '../api.js';
import { timeAgo } from '../store.js';

const router = useRouter();
const list = ref([]);
const loaded = ref(false);
const loadError = ref(false);

async function load() {
  loadError.value = false;
  try { list.value = (await request('/adoptions/mine', { silent: true })).list; }
  catch { loadError.value = true; }
  loaded.value = true;
}

async function setStatus(a, status) {
  if (a._pending) return;
  if (status === 3) {
    try {
      await showConfirmDialog({ title: '确认已领养', message: `确认「${a.animal.primary_name}」已被领养？档案将标记为「已找到家」，信息 7 天后自动下架。` });
    } catch { return; }
  }
  if (status === 4) {
    try { await showConfirmDialog({ title: '关闭领养信息', message: '关闭后不再展示，之后可重新发布。确定吗？' }); } catch { return; }
  }
  a._pending = true;
  try {
    await request(`/adoptions/${a.id}`, { method: 'PATCH', body: { status } });
    showToast('已更新');
    load();
  } catch { a._pending = false; }
}

// 审计 P2-12：已关闭的领养信息可重新发布（重新走机审）
async function republish(a) {
  if (a._pending) return;
  a._pending = true;
  try {
    const d = await request(`/adoptions/${a.id}/republish`, { method: 'POST' });
    showToast(d.under_review ? '已重新提交，审核通过后展示' : '已重新发布');
    load();
  } catch { a._pending = false; }
}

onMounted(load);
</script>

<style scoped>
.pub-link { font-size: 13px; color: var(--wn-primary-dark); }
.adopt-list { padding: 10px; display: flex; flex-direction: column; gap: 10px; }
.adopt-card { display: flex; gap: 12px; padding: 12px; }
.a-cover { width: 80px; height: 80px; border-radius: 10px; object-fit: cover; flex-shrink: 0; cursor: pointer; }
.a-body { flex: 1; min-width: 0; cursor: pointer; }
.a-name { font-size: 15px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
.a-name .wn-tag { margin: 0; }
.wn-tag.st-1 { background: var(--wn-primary-light); color: var(--wn-primary-dark); }
.wn-tag.st-2 { background: #F5EFE0; color: #A08A4F; }
.wn-tag.st-3 { background: #E8F2E4; color: #5E8A4C; }
.wn-tag.st-4 { background: #ECECEC; color: #666666; }
.a-meta { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
.a-req { font-size: 12px; color: var(--wn-text-sub); margin-top: 5px; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.a-actions { display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
.done-tip { margin-top: 8px; color: #5E8A4C; }
</style>
