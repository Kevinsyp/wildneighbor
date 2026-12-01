<template>
  <div class="page-no-tab">
    <van-nav-bar title="消息中心" left-arrow @click-left="smartBack(router, '/')">
      <template #right>
        <span class="read-all" @click="readAll">全部已读</span>
      </template>
    </van-nav-bar>

    <van-tabs v-model:active="tab" sticky @change="onTab">
      <van-tab v-for="t in TABS" :key="t.type" :name="t.type">
        <template #title>
          <span class="tab-title">{{ t.label }}<van-badge v-if="unread[t.type]" :content="unread[t.type]" class="tab-badge" /></span>
        </template>
      </van-tab>
    </van-tabs>

    <!-- 私信：会话列表 -->
    <div v-if="tab === 3" class="msg-list">
      <div v-for="c in conversations" :key="c.user.id" class="msg-row wn-card" :class="{ unread: c.unread }" @click="$router.push(`/chat/${c.user.id}`)">
        <div class="avatars" @click.stop="$router.push(`/user/${c.user.id}`)">
          <img v-if="c.user.avatar_url" :src="c.user.avatar_url" class="m-avatar" />
          <span v-else class="avatar-fallback m-avatar">{{ c.user.nickname[0] }}</span>
        </div>
        <div class="m-body">
          <div class="m-content conv-name">{{ c.user.nickname }}</div>
          <div class="m-meta">
            <span class="conv-last">{{ c.last.from_me ? '我：' : '' }}{{ c.last.content }}</span>
            <span class="wn-tip">{{ timeAgo(c.last.created_at) }}</span>
          </div>
        </div>
        <van-badge v-if="c.unread" :content="c.unread" class="conv-badge" />
      </div>
      <!-- 错误态与真空态区分（审计 P1-18） -->
      <div v-if="convError" class="wn-empty">
        <van-icon name="warn-o" size="40" style="color:#CCCCCC;" />
        <div style="margin-top:10px;">加载失败，请检查网络</div>
        <van-button size="small" round type="primary" style="margin-top:12px;" @click="loadConversations">重试</van-button>
      </div>
      <div v-else-if="convLoaded && !conversations.length" class="wn-empty">
        <van-icon name="chat-o" size="40" style="color:#CCCCCC;" />
        <div style="margin-top:10px;">还没有私信会话</div>
        <div class="wn-tip" style="margin-top:6px;">互相关注成为好友后，可在对方主页发起私信</div>
      </div>
    </div>

    <!-- 互动 / 关注 / 系统（审计 P1-18：失败不再伪装成「没有更多了」） -->
    <van-list v-else v-model:loading="loading" v-model:error="listError" :finished="finished"
      finished-text="没有更多了" error-text="加载失败，点击重试" @load="loadMore">
      <div class="msg-list">
        <div v-for="m in messages" :key="m.id" class="msg-row wn-card" :class="{ unread: !m.is_read }" @click="openMsg(m)">
          <!-- 头像：合并消息叠放，单条单个 -->
          <div class="avatars" @click.stop="openActor(m)">
            <template v-if="m.actors && m.actors.length">
              <img v-for="(a, i) in m.actors.slice(0, 3)" :key="a.id" :src="a.avatar_url || ''"
                v-show="a.avatar_url" class="m-avatar" :style="{ zIndex: 3 - i, marginLeft: i ? '-10px' : 0 }" @click.stop="goActor(m, a)" />
              <span v-if="!m.actors[0].avatar_url" class="avatar-fallback m-avatar">{{ m.actors[0].nickname[0] }}</span>
            </template>
            <span v-else class="avatar-fallback m-avatar sys"><van-icon :name="sysIcon(m)" /></span>
          </div>
          <div class="m-body">
            <div class="m-content">{{ m.content }}</div>
            <div class="m-meta">
              <span class="wn-tip">{{ timeAgo(m.created_at) }}</span>
              <span v-if="m.target" class="m-target">{{ targetLabel(m.target) }}：{{ m.target.title }}</span>
            </div>
          </div>
          <span v-if="!m.is_read" class="dot"></span>
        </div>
      </div>
      <div v-if="finished && !messages.length && !listError" class="wn-empty">{{ emptyText }}</div>
    </van-list>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast } from 'vant';
import { request } from '../api.js';
import { timeAgo } from '../store.js';

const router = useRouter();
const TABS = [
  { type: 1, label: '互动' },
  { type: 2, label: '关注' },
  { type: 3, label: '私信' },
  { type: 4, label: '系统' },
];
const EMPTY = { 1: '还没有互动消息', 2: '还没有关注通知', 4: '还没有系统通知' };

const tab = ref(1);
const messages = ref([]);
const unread = ref({});
const conversations = ref([]);
const convLoaded = ref(false);
const convError = ref(false);
const cursor = ref(''); // 复合游标 "created_at:id"（审计 P2-16），首页传空
const loading = ref(false);
const finished = ref(false);
const listError = ref(false);
const emptyText = computed(() => EMPTY[tab.value] || '暂无消息');

function sysIcon(m) {
  if (m.type === 2) return 'friends-o';
  if (m.sub_type === 7) return 'chat-o';
  if (m.sub_type === 5) return 'shield-o';
  return 'volume-o';
}
function targetLabel(t) {
  return { 1: '帖子', 2: '档案', 5: '领养', 6: '求助' }[t.type] || '内容';
}
function targetPath(t) {
  return { 1: `/post/${t.id}`, 2: `/animal/${t.id}`, 5: `/adoption/${t.id}`, 6: `/help?id=${t.id}` }[t.type] || null;
}

// 加载更多（审计 P1-18：失败置 error 态供重试，不置 finished）
async function loadMore() {
  try {
    const d = await request(`/messages?type=${tab.value}&limit=20&cursor=${cursor.value}`, { silent: true });
    messages.value.push(...d.list);
    unread.value = d.unread;
    cursor.value = d.next_cursor || '';
    finished.value = d.next_cursor == null;
    listError.value = false;
  } catch { listError.value = true; }
  loading.value = false;
}

function reset() {
  messages.value = [];
  cursor.value = '';
  finished.value = false;
  listError.value = false;
}
function onTab() {
  if (tab.value === 3) { loadConversations(); return; }
  reset();
  loading.value = true;
  loadMore();
  // 进入该分类即标记已读
  markRead(tab.value);
}
async function loadConversations() {
  convError.value = false;
  try {
    const d = await request('/dm/conversations', { silent: true });
    conversations.value = d.list;
    unread.value = { ...unread.value, 3: d.unread };
  } catch { convError.value = true; }
  convLoaded.value = true;
}
async function markRead(type) {
  try {
    await request('/messages/read', { method: 'POST', body: { type }, silent: true });
    unread.value = { ...unread.value, [type]: 0 };
    messages.value.forEach(m => { m.is_read = 1; });
  } catch { /* 静默 */ }
}
async function readAll() {
  await request('/messages/read', { method: 'POST', body: {} });
  unread.value = {};
  messages.value.forEach(m => { m.is_read = 1; });
  // 私信未读需逐会话进入后置为已读
  if (conversations.value.some(c => c.unread)) {
    await Promise.all(conversations.value.filter(c => c.unread)
      .map(c => request(`/dm/${c.user.id}?limit=1`, { silent: true }).catch(() => {})));
    conversations.value.forEach(c => { c.unread = 0; });
  }
  showToast('已全部标记为已读');
}

// 点击即标记该条（含合并组）已读，小红点立即消除
function markMsgRead(m) {
  if (m.is_read) return;
  const ids = m.ids || [m.id];
  request('/messages/read', { method: 'POST', body: { ids }, silent: true }).catch(() => {});
  m.is_read = 1;
  const n = Math.max(0, (unread.value[m.type] || 0) - ids.length);
  unread.value = { ...unread.value, [m.type]: n };
}

function openMsg(m) {
  markMsgRead(m);
  if (m.type === 2 && m.actor) {
    router.push(`/user/${m.actor.id}`);
    return;
  }
  const path = m.target && targetPath(m.target);
  if (path) router.push(path);
}

// 点头像进对方主页（系统消息无用户则按整行逻辑打开）
function openActor(m) {
  const a = m.actors?.length ? m.actors[0] : m.actor;
  if (!a) { openMsg(m); return; }
  goActor(m, a);
}
function goActor(m, a) {
  markMsgRead(m);
  router.push(`/user/${a.id}`);
}

onMounted(() => {
  loading.value = true;
  loadMore();
  markRead(1);
});
</script>

<style scoped>
.read-all { font-size: 13px; color: var(--wn-primary-dark); }
.tab-title { display: inline-flex; align-items: center; }
.tab-badge { margin-left: 4px; transform: translateY(-6px); }

.msg-list { padding: 8px; display: flex; flex-direction: column; gap: 8px; }
.msg-row { display: flex; align-items: center; gap: 10px; padding: 12px; cursor: pointer; }
.msg-row.unread { background: #FBFCF7; }
.avatars { display: flex; align-items: center; flex-shrink: 0; }
.m-avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; font-size: 16px; border: 2px solid #fff; }
.m-avatar.sys { background: var(--wn-primary-light); color: var(--wn-primary-dark); display: inline-flex; align-items: center; justify-content: center; }
.m-body { flex: 1; min-width: 0; }
.m-content { font-size: 14px; line-height: 1.5; }
.m-meta { display: flex; align-items: center; gap: 8px; margin-top: 5px; flex-wrap: wrap; }
.m-target { font-size: 11px; color: var(--wn-primary-dark); background: var(--wn-primary-light); border-radius: 4px; padding: 1px 6px; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #E5484D; flex-shrink: 0; }
.conv-name { font-weight: 600; }
.conv-last { font-size: 12px; color: var(--wn-text-sub); max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.conv-badge { flex-shrink: 0; }
</style>