<template>
  <div class="page-no-tab">
    <van-nav-bar title="帖子详情" left-arrow @click-left="goBack">
      <template #right>
        <van-icon v-if="post" name="ellipsis" size="18" @click="moreVisible = true" />
      </template>
    </van-nav-bar>

    <!-- 加载/错误态（审计 P1-2）：失败不再整页空白 -->
    <div v-if="loadError" class="state-wrap">
      <LoadError :message="loadError" @retry="load" @back="goBack" />
    </div>
    <div v-else-if="!post" class="state-wrap"><van-loading size="24" color="#1FA67A" vertical>加载中…</van-loading></div>

    <template v-if="post">
    <div v-if="post.media.length" class="media-wrap">
      <van-swipe :autoplay="0" indicator-color="#1FA67A">
        <van-swipe-item v-for="(m, i) in post.media" :key="m.id">
          <!-- 视频用 video 渲染（审计 P1-14），图片预览只含图片 -->
          <video v-if="m.media_type === 2" :src="m.url" class="media-img media-video" controls playsinline preload="metadata" />
          <img v-else :src="m.url" class="media-img" :alt="post.title || '帖子图片'"
            @click="previewImage(i)" />
        </van-swipe-item>
        <template #indicator="{ active, total }">
          <div v-if="total > 1" class="media-count">{{ active + 1 }} / {{ total }}</div>
        </template>
      </van-swipe>
    </div>

    <!-- 作者区（PRD 4.8：关注入口） -->
    <div class="author">
      <img v-if="post.author.avatar_url" :src="post.author.avatar_url" class="avatar" @click="$router.push(`/user/${post.author.id}`)" />
      <span v-else class="avatar-fallback avatar" @click="$router.push(`/user/${post.author.id}`)">{{ post.author.nickname[0] }}</span>
      <div class="info" @click="$router.push(`/user/${post.author.id}`)">
        <div class="name">{{ post.author.nickname }}</div>
        <div class="wn-tip sign">{{ post.author.signature || '这位邻居很低调' }}</div>
      </div>
      <button v-if="!post.is_author" class="follow-btn" :class="{ on: post.author.is_followed }" @click="toggleFollowAuthor">
        <van-icon v-if="!post.author.is_followed" name="plus" size="12" />{{ post.author.is_followed ? '已关注' : '关注' }}
      </button>
    </div>

    <div class="content">
      <div class="badges">
        <span v-if="post.visibility === 1" class="wn-tag">仅自己可见</span>
        <span v-if="post.visibility === 2" class="wn-tag">好友可见</span>
        <span v-if="post.audit_status === 0" class="wn-tag alert">审核中 · 仅自己可见</span>
        <span class="wn-tag type">{{ post.type === 1 ? '记录Ta' : '随手记' }}</span>
      </div>
      <h2 v-if="post.title" class="title">{{ post.title }}</h2>
      <p class="text">{{ post.content }}</p>
      <div v-if="post.tags.length" class="tags">
        <span v-for="t in post.tags" :key="t.id" class="hash-tag">#{{ t.name }}</span>
      </div>
      <div class="meta-row">
        <span v-if="post.location_label" class="loc-chip"><van-icon name="location-o" /> {{ post.location_label }}</span>
        <span class="time">{{ timeAgo(post.publish_at) }}</span>
      </div>
    </div>

    <div v-if="post.animal" class="animal" @click="$router.push(`/animal/${post.animal.id}`)">
      <img :src="post.animal.cover_url" />
      <div class="info">
        <div class="name">{{ post.animal.primary_name }}<span class="wn-tag">{{ CATEGORY_LABEL[post.animal.category] }}</span></div>
        <div class="a-meta">
          <RatingDots :value="Number(post.animal.rating_avg) || 0" />
          <span class="wn-tip a-score">{{ fmtScore(post.animal.rating_avg) }} · {{ post.animal.rating_count }}人评分</span>
        </div>
        <div class="wn-tip">{{ LIFECYCLE_LABEL[post.animal.lifecycle] }}</div>
      </div>
      <span class="a-link">查看档案 <van-icon name="arrow" size="12" /></span>
    </div>

    <div v-if="post.rating != null" class="rating">
      <div class="r-left">
        <span class="r-label">本篇评分</span>
        <span class="wn-tip">亲人性与可接近程度</span>
      </div>
      <div class="r-right">
        <RatingDots :value="post.rating" />
        <b class="r-num">{{ fmtScore(post.rating) }}</b>
      </div>
    </div>

    <!-- 评论区（PRD 4.7：二级回复、作者赞过） -->
    <div class="comments">
      <div class="c-head"><b>评论</b><span class="c-count">{{ post.comment_count }}</span></div>
      <div v-for="c in comments" :key="c.id" class="c-item">
        <img v-if="c.author.avatar_url" :src="c.author.avatar_url" class="c-avatar" />
        <span v-else class="avatar-fallback c-avatar">{{ c.author.nickname[0] }}</span>
        <div class="c-body">
          <div class="c-line1">
            <span class="c-name">{{ c.author.nickname }}</span>
            <span v-if="c.author_liked" class="author-liked">作者赞过</span>
            <span class="c-like" :class="{ on: c.is_liked }" @click="likeComment(c)">
              <van-icon :name="c.is_liked ? 'good-job' : 'good-job-o'" />{{ c.like_count || '' }}
            </span>
          </div>
          <p class="c-text">{{ c.content }}</p>
          <div class="c-line2">
            <span>{{ timeAgo(c.created_at) }}</span>
            <span class="c-act" @click="openReply(c)">回复</span>
            <span v-if="canDelete(c)" class="c-act" @click="delComment(c)">删除</span>
          </div>
          <!-- 二级回复 -->
          <div v-if="c.replies.length" class="replies">
            <div v-for="rp in c.replies" :key="rp.id" class="r-item">
              <div class="c-line1">
                <span class="c-name">{{ rp.author.nickname }}</span>
                <span v-if="rp.reply_to" class="wn-tip">回复 {{ rp.reply_to.nickname }}</span>
                <span v-if="rp.author_liked" class="author-liked">作者赞过</span>
                <span class="c-like" :class="{ on: rp.is_liked }" @click="likeComment(rp)">
                  <van-icon :name="rp.is_liked ? 'good-job' : 'good-job-o'" />{{ rp.like_count || '' }}
                </span>
              </div>
              <p class="c-text">{{ rp.content }}</p>
              <div class="c-line2">
                <span>{{ timeAgo(rp.created_at) }}</span>
                <span class="c-act" @click="openReply(rp)">回复</span>
                <span v-if="canDelete(rp)" class="c-act" @click="delComment(rp)">删除</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div v-if="!comments.length" class="c-empty">
        <van-icon name="chat-o" size="36" />
        <div>还没有评论，来说两句吧</div>
      </div>
      <div v-else-if="comments.length < commentTotal" class="load-more" @click="loadComments(true)">
        加载更多评论 <van-icon name="arrow-down" />
      </div>
    </div>
    <div class="foot-space"></div>

    <!-- 底部互动栏 -->
    <div class="bottom-bar">
      <div class="write" @click="openReply(null)">
        <van-icon name="edit" />写评论…
      </div>
      <div class="b-act" :class="{ on: post.is_liked }" @click="toggleLike">
        <van-icon :name="post.is_liked ? 'good-job' : 'good-job-o'" size="20" />
        <span>{{ post.like_count || '赞' }}</span>
      </div>
      <div class="b-act fav" :class="{ on: post.is_favorited }" @click="toggleFavorite">
        <van-icon :name="post.is_favorited ? 'star' : 'star-o'" size="20" />
        <span>{{ post.favorite_count || '收藏' }}</span>
      </div>
      <div class="b-act" @click="share">
        <van-icon name="share-o" size="20" />
        <span>分享</span>
      </div>
    </div>

    <!-- 评论输入 -->
    <van-popup v-model:show="replyVisible" position="bottom" round>
      <div class="reply-panel">
        <b>{{ replyTarget ? `回复 ${replyTarget.author.nickname}` : '写评论' }}</b>
        <van-field v-model="replyText" type="textarea" rows="3" autosize maxlength="300" show-word-limit
          :placeholder="replyTarget ? '写下你的回复…' : '说点什么…（300字内）'" />
        <van-button type="primary" block round :loading="replySubmitting" @click="submitComment">发布</van-button>
      </div>
    </van-popup>

    <van-action-sheet v-model:show="moreVisible" :actions="moreActions" cancel-text="取消" @select="onMoreSelect" />
    <van-action-sheet v-model:show="reportVisible" :actions="reportActions" cancel-text="取消"
      description="举报该帖子" @select="onReportSelect" />

    <!-- 编辑帖子 -->
    <van-popup v-model:show="editVisible" position="bottom" round :style="{ height: '82%' }">
      <div class="edit-panel">
        <div class="edit-head"><b>编辑帖子</b><van-icon name="cross" @click="editVisible = false" /></div>
        <div class="edit-body">
          <van-field v-model="editForm.title" label="标题" placeholder="选填，30字内" maxlength="30" />
          <van-field v-model="editForm.content" type="textarea" rows="6" autosize label="正文"
            placeholder="1000字内" maxlength="1000" show-word-limit />
          <van-field v-model="editTagsText" label="标签" placeholder="用空格分隔，最多5个" />
          <van-field :model-value="editForm.locationLabel" is-link readonly label="位置"
            :placeholder="post.type === 1 ? '记录Ta必选位置' : '选填'" @click="locPickerVisible = true" />
          <div class="wn-tip edit-tip">修改正文/标题后将重新审核；图片与关联档案暂不支持修改。</div>
        </div>
        <div class="edit-foot">
          <van-button type="primary" block round :loading="editSubmitting" @click="submitEdit">保存修改</van-button>
        </div>
      </div>
    </van-popup>
    <LocationPicker v-model:show="locPickerVisible" :city-id="editForm.cityId" @select="onEditLocSelect" />
    </template>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast, showImagePreview, showConfirmDialog } from 'vant';
import { request } from '../api.js';
import { store, fetchMe, isLoggedIn, timeAgo, CATEGORY_LABEL, LIFECYCLE_LABEL } from '../store.js';
import LocationPicker from '../components/LocationPicker.vue';
import RatingDots from '../components/RatingDots.vue';
import LoadError from '../components/LoadError.vue';

// 评分统一一位小数：修复「5 . 1人评分」→「5.0 · 1人评分」
const fmtScore = (v) => (v == null || isNaN(Number(v)) ? '—' : Number(v).toFixed(1));

const route = useRoute();
const router = useRouter();
const post = ref(null);
const comments = ref([]);
const commentTotal = ref(0);
const moreVisible = ref(false);
const reportVisible = ref(false);
const reportActions = ref([]);
const replyVisible = ref(false);
const replyText = ref('');
const replySubmitting = ref(false);
const replyTarget = ref(null);

const moreActions = computed(() => post.value?.is_author
  ? [...(post.value.can_edit ? [{ name: '编辑帖子', key: 'edit' }] : []), { name: '删除帖子', key: 'del', color: '#E5484D' }]
  : [{ name: '举报', key: 'report', color: '#E5484D' }]);

// ---- 编辑帖子 ----
const editVisible = ref(false);
const editSubmitting = ref(false);
const locPickerVisible = ref(false);
const editTagsText = ref('');
const editForm = ref({ title: '', content: '', locationId: null, locationLabel: '', lng: null, lat: null, cityId: null });
async function openEdit() {
  const p = post.value;
  editForm.value = { title: p.title || '', content: p.content, locationId: p.location_id, locationLabel: p.location_label || '', lng: null, lat: null, cityId: null };
  // 取当前帖子位置的城市，作为位置选择器「手动新建」的上级上下文
  if (p.location_id) {
    try {
      const full = await request(`/locations/${p.location_id}`, { silent: true });
      const c = (full.chain || []).find(x => x.level === 2) || (full.chain || []).find(x => x.level === 1);
      editForm.value.cityId = c?.id || null;
    } catch {}
  }
  editTagsText.value = p.tags.map(t => t.name).join(' ');
  editVisible.value = true;
}
function onEditLocSelect(l) {
  editForm.value.locationId = l.id;
  editForm.value.locationLabel = l.label || l.name;
  editForm.value.lng = l.lng ?? null;
  editForm.value.lat = l.lat ?? null;
  if (l.city_id) editForm.value.cityId = l.city_id;
}
async function submitEdit() {
  const content = editForm.value.content.trim();
  if (!content) { showToast('正文不能为空'); return; }
  if (post.value.type === 1 && !editForm.value.locationId) { showToast('记录Ta必须选择位置'); return; }
  editSubmitting.value = true;
  try {
    const body = {
      title: editForm.value.title.trim() || null,
      content,
      tags: editTagsText.value.split(/\s+/).filter(Boolean).slice(0, 5),
      location_id: editForm.value.locationId,
    };
    if (editForm.value.lng != null) { body.lng = editForm.value.lng; body.lat = editForm.value.lat; }
    const d = await request(`/posts/${post.value.id}`, { method: 'PATCH', body });
    post.value = d;
    editVisible.value = false;
    showToast(d.audit_status === 0 ? '已保存，内容重新审核中' : '已保存');
  } catch {}
  editSubmitting.value = false;
}

function needLogin() {
  if (isLoggedIn()) return false;
  router.push({ path: '/login', query: { redirect: route.fullPath } });
  return true;
}
const canDelete = (c) => isLoggedIn() && (c.author.id === store.user?.id || post.value?.is_author);

// 加载/错误态（审计 P1-2）：区分原因，提供重试/返回/回首页
const loadError = ref('');
async function load() {
  loadError.value = '';
  try {
    post.value = await request(`/posts/${route.params.id}`, { silent: true });
    updateOg();
  } catch (e) {
    loadError.value = e.code === 40301 ? '该内容仅作者或好友可见'
      : e.code === 40001 ? '帖子不存在或已被删除'
      : '加载失败，请检查网络后重试';
  }
}
// OG 元信息（审计 P2-2）：分享卡片有标题/摘要/封面
function updateOg() {
  const p = post.value;
  if (!p) return;
  const setMeta = (prop, content) => {
    let el = document.querySelector(`meta[property="${prop}"]`);
    if (!el) { el = document.createElement('meta'); el.setAttribute('property', prop); document.head.appendChild(el); }
    el.setAttribute('content', content);
  };
  setMeta('og:title', p.title || p.content.slice(0, 30));
  setMeta('og:description', p.content.slice(0, 80));
  const img = p.media.find(m => m.media_type !== 2);
  if (img) setMeta('og:image', new URL(img.url, location.origin).href);
  document.title = `${p.title || p.content.slice(0, 20)} · 野邻`;
}
const commentsLoading = ref(false);
async function loadComments(append = false) {
  if (commentsLoading.value) return; // 加载锁（审计 P2-15）：防连点重复
  commentsLoading.value = true;
  try {
    const d = await request(`/comments?object_type=1&object_id=${route.params.id}&offset=${append ? comments.value.length : 0}`, { silent: true });
    comments.value = append ? [...comments.value, ...d.list] : d.list;
    commentTotal.value = d.total;
  } catch {}
  commentsLoading.value = false;
}

// 操作 pending 锁（审计 P2-15）：点赞/收藏/关注防连点
const likePending = ref(false), favPending = ref(false), followPending = ref(false);
async function toggleLike() {
  if (needLogin() || likePending.value) return;
  likePending.value = true;
  try {
    const d = await request('/likes', { method: 'POST', body: { object_type: 1, object_id: post.value.id } });
    post.value.is_liked = d.liked;
    post.value.like_count = d.like_count;
  } catch {} finally { likePending.value = false; }
}
async function toggleFavorite() {
  if (needLogin() || favPending.value) return;
  favPending.value = true;
  try {
    const d = await request('/favorites', { method: 'POST', body: { object_type: 1, object_id: post.value.id } });
    post.value.is_favorited = d.favorited;
    post.value.favorite_count += d.favorited ? 1 : -1;
    showToast(d.favorited ? '已收藏，可在「我的」查看' : '已取消收藏');
  } catch {} finally { favPending.value = false; }
}
async function toggleFollowAuthor() {
  if (needLogin() || followPending.value) return;
  followPending.value = true;
  try {
    const d = await request('/follows', { method: 'POST', body: { target_type: 1, target_id: post.value.author.id } });
    post.value.author.is_followed = d.followed;
    showToast(d.followed ? (d.is_mutual ? '已互相关注，成为好友' : '已关注') : '已取消关注');
  } catch {} finally { followPending.value = false; }
}
async function likeComment(c) {
  if (needLogin() || c._pending) return;
  c._pending = true;
  try {
    const d = await request(`/comments/${c.id}/like`, { method: 'POST' });
    c.is_liked = d.liked;
    c.like_count = d.like_count;
  } catch {} finally { c._pending = false; }
}

// 图片预览只取图片（视频不进预览，审计 P1-14）
const imageList = computed(() => post.value?.media.filter(m => m.media_type !== 2).map(m => m.url) || []);
function previewImage(swipeIndex) {
  const m = post.value.media[swipeIndex];
  const idx = imageList.value.indexOf(m.url);
  showImagePreview({ images: imageList.value, startPosition: Math.max(0, idx) });
}

function openReply(target) {
  if (needLogin()) return;
  replyTarget.value = target;
  replyText.value = '';
  replyVisible.value = true;
}
async function submitComment() {
  const content = replyText.value.trim();
  if (!content) { showToast('请先写点内容'); return; }
  replySubmitting.value = true;
  try {
    const body = { object_type: 1, object_id: post.value.id, content };
    if (replyTarget.value) body.parent_id = replyTarget.value.id;
    const d = await request('/comments', { method: 'POST', body });
    replyVisible.value = false;
    showToast(d.under_review ? '已提交，审核通过后展示' : '发布成功');
    loadComments();
    load();
  } catch {}
  replySubmitting.value = false;
}
async function delComment(c) {
  try {
    await showConfirmDialog({ title: '删除评论', message: '删除后不可恢复，其下回复也会一并删除。' });
  } catch { return; }
  try {
    await request(`/comments/${c.id}`, { method: 'DELETE' });
    showToast('已删除');
    loadComments();
    load();
  } catch {}
}

// 返回：从发帖页发布后跳来的 → 回发帖页（可继续发）；其他来源 → 回上一页；直开链接 → 首页
function goBack() {
  const back = window.history.state && window.history.state.back;
  smartBack(router, typeof back === 'string' && back.startsWith('/publish') ? '/publish' : '/');
}

// 分享（审计 P1-4 / P2-2）：保留 sharecode（托管网关对新访客必需），优先系统分享
async function share() {
  const sc = new URLSearchParams(location.search).get('sharecode');
  const url = `${location.origin}/post/${post.value.id}${sc ? `?sharecode=${encodeURIComponent(sc)}` : ''}`;
  const title = post.value.title || post.value.content.slice(0, 30);
  if (navigator.share) {
    try { await navigator.share({ title: `${title} · 野邻`, text: post.value.content.slice(0, 60), url }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast(sc ? '链接已复制，可粘贴分享' : '链接已复制（缺少分享码，新访客可能无法打开）');
  } catch { showToast(url); }
}

async function onMoreSelect(a) {
  moreVisible.value = false;
  if (a.key === 'edit') { openEdit(); return; }
  if (a.key === 'del') {
    try { await showConfirmDialog({ title: '删除帖子', message: '删除后不可恢复，确认删除？' }); } catch { return; }
    try {
      await request(`/posts/${post.value.id}`, { method: 'DELETE' });
      showToast('已删除');
      smartBack(router, '/me');
    } catch {}
  }
  if (a.key === 'report') {
    if (needLogin()) return;
    if (!reportActions.value.length) {
      try {
        const d = await request('/reports/reasons', { silent: true });
        reportActions.value = d.list.map(x => ({ name: x.label, key: x.type }));
      } catch {}
    }
    reportVisible.value = true;
  }
}
async function onReportSelect(a) {
  reportVisible.value = false;
  try {
    await request('/reports', { method: 'POST', body: { object_type: 1, object_id: post.value.id, reason_type: a.key } });
    showToast('举报已提交，我们会尽快处理');
  } catch {}
}

onMounted(async () => {
  // 直接进入详情页时 store.user 可能尚未加载，否则「删除自己的评论」判据失效
  if (store.token && !store.user) fetchMe();
  await load();
  if (post.value) loadComments();
});

// 路由参数变化（同组件复用）时重新加载
watch(() => route.params.id, (id, old) => {
  if (id && id !== old && route.path.startsWith('/post/')) {
    post.value = null; comments.value = []; commentTotal.value = 0;
    load().then(() => { if (post.value) loadComments(); });
  }
});
</script>

<style scoped>
/* 图片区：全宽 hero 首屏（无左右边距），计数角标 */
.state-wrap { display: flex; justify-content: center; padding: 48px 0; }
.media-wrap { border-radius: 0; overflow: hidden; background: var(--wn-primary-light); }
.media-img { width: 100%; max-height: 420px; object-fit: cover; display: block; cursor: zoom-in; }
.media-video { object-fit: contain; background: #000; cursor: default; }
.media-count { position: absolute; right: 12px; bottom: 12px; background: rgba(0,0,0,.45); color: #fff; font-size: 12px; border-radius: var(--wn-radius-chip); padding: 2px 8px; backdrop-filter: blur(4px); }

/* 作者区：头像 32、用户名 15/600、简介 12/400，关注按钮 28px */
.author { display: flex; align-items: center; gap: 12px; padding: 12px 16px 4px; }
.avatar { width: 32px; height: 32px; border-radius: 50%; object-fit: cover; font-size: 13px; flex-shrink: 0; }
.author .info { flex: 1; min-width: 0; cursor: pointer; }
.author .avatar { cursor: pointer; }
.author .name { font-size: 15px; font-weight: 600; margin-bottom: 2px; }
.author .sign { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.follow-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 2px;
  height: 28px; min-width: 64px; padding: 0 12px; border-radius: 14px; cursor: pointer;
  font-size: 12px; font-weight: 500; border: 1px solid var(--wn-primary);
  color: var(--wn-primary); background: var(--wn-card);
  transition: background-color var(--wn-ease), color var(--wn-ease);
}
.follow-btn:active { background: var(--wn-primary-light); }
.follow-btn.on { border-color: var(--wn-line); color: var(--wn-text-weak); background: var(--wn-card); }

/* 正文：标题 20/700（大号粗体），正文 15/400，话题灰描边小标签 */
.content { padding: 12px 16px 16px; }
.badges { margin-bottom: 8px; display: flex; gap: 6px; flex-wrap: wrap; }
.wn-tag { margin-right: 0; }
.wn-tag.type { color: #fff; background: var(--wn-primary); border-radius: 999px; padding: 3px 10px; font-weight: 500; }
.wn-tag.alert { color: var(--wn-danger); background: var(--wn-danger-bg); }
.title { font-size: 20px; font-weight: 700; margin: 0 0 10px; line-height: 1.35; }
.text { font-size: 15px; line-height: 1.6; margin: 0; white-space: pre-wrap; word-break: break-word; color: var(--wn-text); }
.tags { margin-top: 12px; display: flex; gap: 6px; flex-wrap: wrap; }
.hash-tag {
  font-size: 12px; color: var(--wn-text-sub);
  border: 0.5px solid var(--wn-line); background: var(--wn-card);
  border-radius: 999px; padding: 3px 10px;
}
/* 位置 13/400 #999 最多 2 行；时间右对齐同行 */
.meta-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; font-size: 13px; color: var(--wn-text-weak); margin-top: 16px; padding-top: 12px; border-top: 0.5px solid var(--wn-line); }
.loc-chip {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  min-width: 0; line-height: 1.4; word-break: break-all;
}
.loc-chip .van-icon { margin-right: 3px; position: relative; top: 1px; }
.time { flex-shrink: 0; font-size: 12px; }

/* 关联档案卡：浅灰圆角内嵌卡（左方形缩略图 + 名称/类别胶囊 + 评分 + 查看档案） */
.animal {
  display: flex; align-items: center; gap: 12px; padding: 12px; margin: 0 16px 8px; cursor: pointer;
  border-radius: var(--wn-radius); background: var(--wn-bg);
  transition: background-color var(--wn-ease);
}
.animal:active { background: var(--wn-press); }
.animal img { width: 56px; height: 56px; border-radius: var(--wn-radius-chip); object-fit: cover; flex-shrink: 0; }
.animal .info { flex: 1; min-width: 0; }
.animal .name { font-size: 15px; font-weight: 600; margin-bottom: 4px; display: flex; align-items: center; gap: 6px; }
.animal .name .wn-tag { background: var(--wn-primary); color: #fff; border-radius: 999px; padding: 1px 8px; font-size: 11px; margin-right: 0; flex-shrink: 0; }
.a-meta { display: flex; align-items: center; gap: 6px; margin-bottom: 2px; }
.a-score { font-variant-numeric: tabular-nums; }
.a-link { flex-shrink: 0; display: inline-flex; align-items: center; gap: 2px; font-size: 12px; color: var(--wn-primary); }

/* 本篇评分：4px 圆点 + 一位小数 */
.rating { display: flex; justify-content: space-between; align-items: center; padding: 12px; margin: 0 16px 8px; background: var(--wn-card); border-radius: var(--wn-radius); box-shadow: var(--wn-shadow-card); }
.r-left { display: flex; align-items: center; gap: 6px; }
.r-label { font-size: 13px; font-weight: 600; }
.r-right { display: flex; align-items: center; gap: 8px; }
.r-num { font-size: 15px; font-weight: 600; color: var(--wn-primary-dark); }

/* 评论区 */
.comments { margin: 0 16px; padding: 16px 12px; background: var(--wn-card); border-radius: var(--wn-radius); box-shadow: var(--wn-shadow-card); }
.c-head { font-size: 15px; font-weight: 600; margin-bottom: 4px; display: flex; align-items: center; gap: 6px; }
.c-count { font-size: 12px; color: var(--wn-text-weak); font-weight: 400; }
.c-item { display: flex; gap: 12px; padding: 12px 0; border-top: 0.5px solid var(--wn-line); }
.c-item:first-of-type { border-top: none; }
.c-avatar { width: 32px; height: 32px; border-radius: 50%; object-fit: cover; font-size: 13px; flex-shrink: 0; }
.c-body { flex: 1; min-width: 0; }
.c-line1 { display: flex; align-items: center; gap: 6px; }
.c-name { font-size: 13px; font-weight: 600; color: var(--wn-text-sub); }
.author-liked { font-size: 10px; color: var(--wn-primary-dark); background: var(--wn-primary-light); border-radius: var(--wn-radius-chip); padding: 1px 8px; }
.c-like { margin-left: auto; font-size: 12px; color: var(--wn-text-weak); cursor: pointer; display: flex; align-items: center; gap: 3px; padding: 4px; transition: color var(--wn-ease); }
.c-like.on { color: var(--wn-primary); }
.c-text { font-size: 15px; line-height: 1.5; margin: 4px 0; word-break: break-word; }
.c-line2 { display: flex; align-items: center; gap: 16px; font-size: 12px; color: var(--wn-text-weak); }
.c-act { cursor: pointer; color: var(--wn-text-sub); padding: 4px 0; }
.replies { background: var(--wn-bg); border-radius: var(--wn-radius-chip); padding: 4px 12px; margin-top: 8px; }
.r-item { padding: 8px 0; }
.r-item + .r-item { border-top: 0.5px solid var(--wn-line); }
.c-empty { text-align: center; color: var(--wn-text-weak); padding: 32px 0 24px; font-size: 13px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.load-more { text-align: center; font-size: 12px; color: var(--wn-primary); padding: 12px 0 2px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 3px; }
.foot-space { height: 12px; }

/* 底部互动栏：毛玻璃 + safe-area；输入框 36px 全圆角；计数 12 tabular-nums */
.bottom-bar {
  position: sticky; bottom: 0; display: flex; align-items: center; gap: 4px;
  padding: 8px 16px calc(8px + var(--wn-safe-bottom));
  background: rgba(255,255,255,.85); -webkit-backdrop-filter: blur(20px); backdrop-filter: blur(20px);
  border-top: 0.5px solid var(--wn-line);
}
.write { flex: 1; display: flex; align-items: center; gap: 6px; height: 36px; background: var(--wn-bg); border-radius: 18px; padding: 0 16px; font-size: 13px; color: var(--wn-text-weak); cursor: pointer; margin-right: 8px; }
.b-act { display: flex; flex-direction: column; align-items: center; gap: 1px; font-size: 12px; color: var(--wn-text-sub); cursor: pointer; min-width: 44px; min-height: 44px; justify-content: center; transition: color var(--wn-ease), transform var(--wn-ease); }
.b-act:active { transform: scale(.92); }
.b-act.on { color: var(--wn-primary); font-weight: 600; }
.reply-panel { padding: 20px 16px calc(20px + var(--wn-safe-bottom)); display: flex; flex-direction: column; gap: 12px; }

/* 编辑弹层 */
.edit-panel { display: flex; flex-direction: column; height: 100%; }
.edit-head { display: flex; justify-content: space-between; align-items: center; padding: 16px; font-size: 16px; }
.edit-body { flex: 1; overflow-y: auto; }
.edit-tip { padding: 12px 16px; }
.edit-foot { padding: 12px 16px calc(12px + var(--wn-safe-bottom)); }
</style>
