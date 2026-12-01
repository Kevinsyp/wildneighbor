<template>
  <div class="chat-page">
    <van-nav-bar :title="peer ? peer.nickname : '私信'" left-arrow @click-left="smartBack(router, '/messages')">
      <template #right>
        <span v-if="peer" class="peer-link" @click="$router.push(`/user/${peer.id}`)">主页</span>
      </template>
    </van-nav-bar>

    <!-- 消息区 -->
    <div class="chat-body" ref="bodyRef">
      <div v-if="moreLoading" class="load-more"><van-loading size="16" /></div>
      <div v-else-if="olderError" class="load-more" @click="loadOlder">加载失败，点击重试</div>
      <div v-else-if="nextCursor" class="load-more" @click="loadOlder">查看更早的消息</div>

      <div v-for="(m, i) in messages" :key="m.id" class="msg" :class="{ mine: m.from_me }">
        <div v-if="showTime(i)" class="time-sep">{{ fmtTime(m.created_at) }}</div>
        <div class="bubble-row">
          <img v-if="!m.from_me && peer && peer.avatar_url" :src="peer.avatar_url" class="b-avatar clickable" @click="$router.push(`/user/${peer.id}`)" />
          <span v-else-if="!m.from_me && peer" class="avatar-fallback b-avatar clickable" @click="$router.push(`/user/${peer.id}`)">{{ peer.nickname[0] }}</span>
          <div class="bubble">{{ m.content }}</div>
        </div>
      </div>

      <!-- 错误态与真空态区分（审计 P1-18） -->
      <div v-if="loading" class="wn-empty" style="padding-top:60px;"><van-loading size="24" color="#1FA67A" vertical>加载中…</van-loading></div>
      <div v-else-if="loadError" class="chat-error">
        <van-icon name="warn-o" size="40" color="#CCCCCC" />
        <div class="err-msg">{{ loadError }}</div>
        <van-button size="small" round type="primary" @click="load">重试</van-button>
      </div>
      <div v-else-if="!messages.length" class="wn-empty" style="padding-top:60px;">
        <van-icon name="chat-o" size="40" style="color:#CCCCCC;" />
        <div style="margin-top:10px;">{{ canSend ? '和好友打个招呼吧' : '暂无聊天记录' }}</div>
      </div>
    </div>

    <!-- 输入栏 -->
    <div class="chat-input">
      <template v-if="canSend">
        <van-field v-model="draft" rows="1" autosize type="textarea" maxlength="500"
          placeholder="发消息…" class="input-field" @keydown.enter.exact.prevent="send" />
        <van-button round type="primary" size="small" class="send-btn" :disabled="!draft.trim() || sending" @click="send">发送</van-button>
      </template>
      <div v-else class="input-disabled">
        <van-icon name="info-o" />
        <span>{{ disabledTip }}</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast } from 'vant';
import { request } from '../api.js';

const route = useRoute();
const router = useRouter();
const uid = Number(route.params.uid);

const peer = ref(null);
const messages = ref([]);
const canSend = ref(false);
const isFriend = ref(false);
const loading = ref(true);
const loadError = ref('');
const olderError = ref(false);
const moreLoading = ref(false);
const nextCursor = ref(null);
const draft = ref('');
const sending = ref(false);
const bodyRef = ref(null);

const disabledTip = computed(() => {
  if (!isFriend.value) return '互相关注成为好友后才能私信';
  return '当前无法发送私信';
});

function fmtTime(ts) {
  const d = new Date(ts), now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return hm;
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}
// 相邻消息间隔超过 5 分钟才显示时间
function showTime(i) {
  if (i === 0) return true;
  return messages.value[i].created_at - messages.value[i - 1].created_at > 5 * 60_000;
}

async function load() {
  loading.value = true;
  loadError.value = '';
  try {
    const d = await request(`/dm/${uid}`, { silent: true });
    peer.value = d.peer;
    canSend.value = d.can_send;
    isFriend.value = d.is_friend;
    messages.value = d.list;
    nextCursor.value = d.next_cursor;
    scrollBottom();
  } catch (e) {
    loadError.value = e.code === 40001 ? '用户不存在或已注销' : '加载失败，请检查网络后重试';
  }
  loading.value = false;
}

// 增量轮询：每 3 秒拉取对方新消息。空会话以 after_id=0 轮询，
// 保证能收到对方第一条消息（审计 P1-17）；页面重新可见时立即补拉。
let pollTimer = null;
let polling = false;
async function poll() {
  if (polling || loading.value || loadError.value || document.hidden) return;
  polling = true;
  try {
    const lastId = messages.value.length ? messages.value[messages.value.length - 1].id : 0;
    const d = await request(`/dm/${uid}?after_id=${lastId}`, { silent: true });
    if (d.list?.length) {
      const known = new Set(messages.value.map(m => m.id));
      const fresh = d.list.filter(m => !known.has(m.id));
      if (fresh.length) {
        // 贴近底部才自动滚动，避免打断翻阅历史
        const el = bodyRef.value;
        const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        messages.value.push(...fresh);
        if (nearBottom) scrollBottom();
      }
    }
  } catch { /* 静默，下轮重试 */ }
  polling = false;
}
function onVisibility() { if (!document.hidden) poll(); }

async function loadOlder() {
  if (!nextCursor.value || moreLoading.value) return;
  moreLoading.value = true;
  olderError.value = false;
  const prevH = bodyRef.value?.scrollHeight || 0;
  try {
    const d = await request(`/dm/${uid}?cursor=${nextCursor.value}`, { silent: true });
    messages.value = [...d.list, ...messages.value];
    nextCursor.value = d.next_cursor;
    await nextTick();
    if (bodyRef.value) bodyRef.value.scrollTop = bodyRef.value.scrollHeight - prevH;
  } catch { olderError.value = true; }
  moreLoading.value = false;
}

async function send() {
  const content = draft.value.trim();
  if (!content || sending.value) return;
  sending.value = true;
  try {
    const d = await request(`/dm/${uid}`, { method: 'POST', body: { content } });
    messages.value.push({ id: d.id, content, from_me: true, created_at: d.created_at });
    draft.value = '';
    scrollBottom();
  } catch {}
  sending.value = false;
}

function scrollBottom() {
  nextTick(() => { if (bodyRef.value) bodyRef.value.scrollTop = bodyRef.value.scrollHeight; });
}

onMounted(() => {
  load();
  pollTimer = setInterval(poll, 3000);
  document.addEventListener('visibilitychange', onVisibility);
});
onUnmounted(() => {
  clearInterval(pollTimer);
  document.removeEventListener('visibilitychange', onVisibility);
});
</script>

<style scoped>
.chat-page { display: flex; flex-direction: column; height: 100vh; background: var(--wn-bg); }
.peer-link { font-size: 13px; color: var(--wn-primary-dark); }

.chat-body { flex: 1; overflow-y: auto; padding: 12px 12px 8px; }
.load-more { text-align: center; font-size: 12px; color: var(--wn-text-sub); padding: 6px 0 10px; cursor: pointer; }
.chat-error { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 60px 24px; text-align: center; }
.chat-error .err-msg { font-size: 13px; color: var(--wn-text-sub); }
.time-sep { text-align: center; font-size: 11px; color: #999999; margin: 10px 0 6px; }

.msg { margin-bottom: 10px; }
.bubble-row { display: flex; align-items: flex-start; gap: 8px; }
.msg.mine .bubble-row { flex-direction: row-reverse; }
.b-avatar { width: 34px; height: 34px; border-radius: 50%; object-fit: cover; font-size: 14px; flex-shrink: 0; }
.b-avatar.clickable { cursor: pointer; }
.bubble { max-width: 70%; padding: 9px 12px; border-radius: 12px; font-size: 14px; line-height: 1.5; word-break: break-word; white-space: pre-wrap; background: #fff; color: var(--wn-text); border-top-left-radius: 4px; box-shadow: 0 1px 2px rgba(46,51,39,.06); }
.msg.mine .bubble { background: var(--wn-primary); color: #fff; border-top-left-radius: 12px; border-top-right-radius: 4px; }

.chat-input { display: flex; align-items: flex-end; gap: 8px; padding: 8px 10px calc(8px + env(safe-area-inset-bottom)); background: #fff; border-top: 1px solid #EDEEE6; }
.input-field { flex: 1; background: var(--wn-bg); border-radius: 18px; padding: 6px 12px; }
.input-field :deep(.van-field__control) { max-height: 96px; }
.send-btn { flex-shrink: 0; height: 34px; padding: 0 16px; }
.input-disabled { flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; font-size: 12px; color: var(--wn-text-sub); padding: 8px 0; }
</style>
