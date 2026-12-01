<template>
  <div class="page-no-tab" v-if="user">
    <van-nav-bar :title="user.nickname" left-arrow @click-left="smartBack(router, '/')">
      <template #right>
        <van-icon v-if="!isSelf" name="ellipsis" size="18" @click="moreVisible = true" />
      </template>
    </van-nav-bar>

    <!-- 资料区 -->
    <div class="profile wn-card">
      <div class="p-top">
        <img v-if="user.avatar_url" :src="user.avatar_url" class="p-avatar" />
        <span v-else class="avatar-fallback p-avatar">{{ user.nickname[0] }}</span>
        <div class="p-info">
          <div class="p-name">
            {{ user.nickname }}
            <span v-if="user.is_friend" class="wn-tag">好友</span>
          </div>
          <div class="p-meta">
            <span v-if="user.gender === 1" class="gender male">♂</span>
            <span v-else-if="user.gender === 2" class="gender female">♀</span>
            <span v-if="user.age != null" class="wn-tip">{{ user.age }}岁</span>
            <span class="wn-tip">野邻号：{{ user.user_no }}</span>
          </div>
          <div class="p-sign">{{ user.signature || '这位邻居很低调' }}</div>
        </div>
      </div>
      <div class="stats">
        <div class="stat"><div class="num">{{ user.stats.record_count }}</div><div class="lbl">记录</div></div>
        <div class="stat"><div class="num">{{ user.stats.like_received }}</div><div class="lbl">获赞</div></div>
        <div class="stat" @click="openList('following')"><div class="num">{{ user.following_count }}</div><div class="lbl">关注</div></div>
        <div class="stat" @click="openList('followers')"><div class="num">{{ user.followers_count }}</div><div class="lbl">粉丝</div></div>
      </div>
      <div v-if="!isSelf" class="p-actions">
        <van-button round block :type="user.is_followed ? 'default' : 'primary'" :plain="user.is_followed" @click="toggleFollow">
          {{ user.is_followed ? (user.is_friend ? '互相关注 · 好友' : '已关注') : '+ 关注' }}
        </van-button>
        <van-button v-if="user.is_friend" round class="dm-btn" @click="$router.push(`/chat/${uid}`)">私信</van-button>
      </div>
      <div v-else class="p-actions">
        <van-button round block plain type="primary" @click="$router.push('/profile-edit')">编辑资料</van-button>
      </div>
    </div>

    <!-- 帖子流 -->
    <div class="wn-section-title">Ta 的内容<span v-if="posts.length" class="wn-tip">{{ posts.length }} 条</span></div>
    <div v-if="posts.length" class="waterfall">
      <div class="waterfall-col"><PostCard v-for="p in colA" :key="p.id" :post="p" /></div>
      <div class="waterfall-col"><PostCard v-for="p in colB" :key="p.id" :post="p" /></div>
    </div>
    <div v-else class="wn-empty">{{ isSelf ? '你还没有发布内容' : 'Ta 还没有公开内容' }}</div>

    <!-- 关注/粉丝列表 -->
    <van-popup v-model:show="listVisible" position="bottom" round :style="{ height: '60%' }">
      <div class="rel-popup">
        <van-tabs v-model:active="listTab" @change="loadList">
          <van-tab :title="`关注 ${user.following_count}`" name="following" />
          <van-tab :title="`粉丝 ${user.followers_count}`" name="followers" />
        </van-tabs>
        <div class="rel-body">
          <div v-if="!user.can_view_follow_list" class="wn-empty">
            <van-icon name="lock" size="36" style="color:#CCCCCC;" />
            <div style="margin-top:8px;">对方未公开{{ listTab === 'following' ? '关注' : '粉丝' }}列表</div>
          </div>
          <template v-else>
            <div v-for="u in relationList" :key="u.id" class="u-row" @click="goUser(u.id)">
              <img v-if="u.avatar_url" :src="u.avatar_url" class="u-avatar" />
              <span v-else class="avatar-fallback u-avatar">{{ u.nickname[0] }}</span>
              <div class="u-info">
                <div class="u-name">{{ u.nickname }}<span v-if="u.is_friend" class="wn-tag">好友</span></div>
                <div class="wn-tip">{{ u.signature || '这位邻居很低调' }}</div>
              </div>
              <van-icon name="arrow" color="#999999" />
            </div>
            <div v-if="!relationList.length" class="wn-empty">{{ listTab === 'following' ? '还没有关注任何人' : '还没有粉丝' }}</div>
          </template>
        </div>
      </div>
    </van-popup>

    <van-action-sheet v-model:show="moreVisible" :actions="moreActions" cancel-text="取消" @select="onMoreSelect" />
    <van-action-sheet v-model:show="reportVisible" :actions="reportActions" cancel-text="取消"
      description="举报该用户" @select="onReportSelect" />
  </div>

  <!-- 加载失败态 -->
  <div v-else-if="loadFailed" class="page-no-tab">
    <van-nav-bar title="用户主页" left-arrow @click-left="smartBack(router, '/')" />
    <div class="wn-empty">
      <van-icon name="warn-o" size="40" style="color:#CCCCCC;" />
      <div style="margin-top:10px;">{{ failMessage }}</div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast, showConfirmDialog } from 'vant';
import { request } from '../api.js';
import { store, fetchMe, isLoggedIn } from '../store.js';
import PostCard from '../components/PostCard.vue';

const route = useRoute();
const router = useRouter();
const user = ref(null);
const posts = ref([]);
const loadFailed = ref(false);
const failMessage = ref('用户不存在或已注销');
const moreVisible = ref(false);
const reportVisible = ref(false);
const reportActions = ref([]);

const uid = computed(() => Number(route.params.id));
const isSelf = computed(() => isLoggedIn() && store.user?.id === uid.value);
const colA = computed(() => posts.value.filter((_, i) => i % 2 === 0));
const colB = computed(() => posts.value.filter((_, i) => i % 2 === 1));

// 审计 P1-19：按服务端 is_blocked 展示拉黑/解除，操作按返回结果提示
const moreActions = computed(() => [
  { name: '举报该用户', key: 'report', color: '#E5484D' },
  user.value?.is_blocked
    ? { name: '解除拉黑', key: 'unblock' }
    : { name: '拉黑（互相不可见）', key: 'block', color: '#E5484D' },
]);
const blockPending = ref(false);

function needLogin() {
  if (isLoggedIn()) return false;
  router.push({ path: '/login', query: { redirect: route.fullPath } });
  return true;
}

async function load() {
  user.value = null; posts.value = []; loadFailed.value = false;
  try {
    user.value = await request(`/users/${uid.value}`, { silent: true });
  } catch (e) {
    failMessage.value = e.code === 40301 ? '你们之间存在拉黑关系，无法查看' : '用户不存在或已注销';
    loadFailed.value = true;
    return;
  }
  try {
    posts.value = (await request(`/users/${uid.value}/posts?limit=50`, { silent: true })).list;
  } catch { /* 静默 */ }
}

// ---- 关注/粉丝（可见性由后端 can_view_follow_list 控制）----
const listVisible = ref(false);
const listTab = ref('following');
const relationList = ref([]);

function openList(tab) {
  listTab.value = tab;
  listVisible.value = true;
  if (user.value.can_view_follow_list) loadList(tab);
}
async function loadList(tab) {
  if (!user.value?.can_view_follow_list) return;
  try {
    relationList.value = (await request(`/users/${uid.value}/${tab}`, { silent: true })).list;
  } catch { relationList.value = []; }
}
function goUser(id) {
  listVisible.value = false;
  if (id === uid.value) return;
  router.push(`/user/${id}`);
}

const followPending = ref(false);
async function toggleFollow() {
  if (needLogin() || followPending.value) return;
  followPending.value = true;
  try {
    const d = await request('/follows', { method: 'POST', body: { target_type: 1, target_id: uid.value } });
    user.value.is_followed = d.followed;
    user.value.is_friend = d.followed && !!d.is_mutual;
    user.value.followers_count = Math.max(0, user.value.followers_count + (d.followed ? 1 : -1));
    showToast(d.followed ? (d.is_mutual ? '已互相关注，成为好友' : '已关注') : '已取消关注');
  } catch {} finally { followPending.value = false; }
}

// ---- 举报 / 拉黑 ----
async function onMoreSelect(a) {
  moreVisible.value = false;
  if (needLogin()) return;
  if (a.key === 'report') {
    if (!reportActions.value.length) {
      try {
        const d = await request('/reports/reasons', { silent: true });
        reportActions.value = d.list.map(x => ({ name: x.label, key: x.type }));
      } catch {}
    }
    reportVisible.value = true;
  }
  if (a.key === 'block') {
    try {
      await showConfirmDialog({ title: '拉黑该用户', message: '拉黑后自动解除双向关注，彼此不可见主页、不能互动。可在「我的—黑名单」解除。' });
    } catch { return; }
    if (blockPending.value) return;
    blockPending.value = true;
    try {
      // 审计 P1-19：按服务端返回结果提示，不再假设一定成功
      const d = await request('/blocks', { method: 'POST', body: { user_id: uid.value } });
      if (d.blocked) {
        showToast('已拉黑');
        smartBack(router, '/');
      } else {
        showToast('操作未生效，请重试');
        load();
      }
    } catch {} finally { blockPending.value = false; }
  }
  if (a.key === 'unblock') {
    if (blockPending.value) return;
    blockPending.value = true;
    try {
      const d = await request(`/blocks/${uid.value}`, { method: 'DELETE' });
      showToast(d.blocked === false ? '已解除拉黑' : '操作未生效，请重试');
      load();
    } catch {} finally { blockPending.value = false; }
  }
}
async function onReportSelect(a) {
  reportVisible.value = false;
  try {
    await request('/reports', { method: 'POST', body: { object_type: 4, object_id: uid.value, reason_type: a.key } });
    showToast('举报已提交，我们会尽快处理');
  } catch {}
}

// 同路由不同参数跳转时组件复用，需监听重载
watch(uid, () => load());
onMounted(async () => {
  if (store.token && !store.user) await fetchMe();
  load();
});
</script>

<style scoped>
.profile { margin: 8px; padding: 16px 14px; }
.p-top { display: flex; align-items: flex-start; gap: 12px; }
.p-avatar { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; font-size: 26px; flex-shrink: 0; box-shadow: 0 0 0 2px #fff, 0 2px 6px rgba(46,51,39,.12); }
.p-info { flex: 1; min-width: 0; }
.p-name { font-size: 18px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
.p-name .wn-tag { margin: 0; }
.p-meta { display: flex; align-items: center; gap: 6px; margin: 4px 0; font-size: 12px; }
.gender { font-weight: 700; }
.gender.male { color: #5B8FF9; }
.gender.female { color: #E5484D; }
.p-sign { font-size: 12px; color: var(--wn-text-sub); line-height: 1.5; }

.stats { display: flex; margin-top: 16px; }
.stat { flex: 1; text-align: center; cursor: pointer; }
.stat .num { font-size: 18px; font-weight: 700; }
.stat .lbl { font-size: 11px; color: var(--wn-text-sub); margin-top: 2px; }

.p-actions { display: flex; gap: 10px; margin-top: 14px; }
.dm-btn { flex-shrink: 0; width: 45%; }

.rel-popup { display: flex; flex-direction: column; height: 100%; }
.rel-body { flex: 1; overflow-y: auto; padding: 8px 14px; }
.u-row { display: flex; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--wn-bg); cursor: pointer; }
.u-avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; font-size: 16px; flex-shrink: 0; }
.u-info { flex: 1; min-width: 0; }
.u-name { font-size: 14px; display: flex; align-items: center; gap: 6px; }
.u-name .wn-tag { margin: 0; }
</style>