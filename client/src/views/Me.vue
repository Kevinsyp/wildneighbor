<template>
  <div class="page">
    <!-- 网络/服务异常时的重试入口（不弹回登录） -->
    <div v-if="loadError" class="wn-card" style="margin:8px;padding:24px;text-align:center;">
      <div class="wn-tip" style="margin-bottom:12px;">资料加载失败，请检查网络后重试</div>
      <van-button size="small" round type="primary" @click="loadMe">重新加载</van-button>
    </div>
    <!-- 资料区：头像 + 大号昵称 + meta + 签名，右上编辑铅笔 -->
    <div class="profile wn-card">
      <div class="p-top">
        <img v-if="me?.avatar_url" :src="me.avatar_url" class="p-avatar" />
        <span v-else class="avatar-fallback p-avatar">{{ (me?.nickname || '邻')[0] }}</span>
        <div class="p-info">
          <div class="p-name">{{ me?.nickname || '加载中…' }}</div>
          <div class="p-meta">
            <span v-if="me?.gender === 1" class="gender male">♂</span>
            <span v-else-if="me?.gender === 2" class="gender female">♀</span>
            <span v-if="me?.age != null" class="age">{{ me.age }}岁</span>
            <span class="wn-tip">野邻号 {{ me?.user_no }}</span>
          </div>
          <div class="p-sign">{{ me?.signature || '这位邻居还没有签名' }}</div>
        </div>
        <van-icon name="edit" class="p-edit" @click="$router.push('/profile-edit')" />
      </div>
      <!-- 统计行：4 列数字在上标签在下，列间细分隔线 -->
      <div class="stats">
        <div class="stat" v-for="s in statItems" :key="s.label">
          <div class="num">{{ s.value }}</div>
          <div class="lbl">{{ s.label }}</div>
        </div>
      </div>
      <!-- 社交行：左关注/粉丝，右消息按钮带红点 -->
      <div class="social wn-hairline-top">
        <div class="s-left">
          <span class="s-item" @click="openRelation('following')">关注 <b>{{ me?.stats?.following || 0 }}</b></span>
          <span class="s-div"></span>
          <span class="s-item" @click="openRelation('followers')">粉丝 <b>{{ me?.stats?.followers || 0 }}</b></span>
        </div>
        <button class="msg-btn" @click="$router.push('/messages')">
          <van-icon name="chat-o" size="14" />消息
          <span v-if="unreadTotal" class="msg-dot"></span>
        </button>
      </div>
    </div>

    <!-- PWA 安装到桌面入口（已安装状态由组件内部隐藏，页脚小字呈现） -->
    <InstallPrompt />

    <!-- 成就勋章：佩戴展示 + 跳转勋章集 -->
    <div class="wn-section-title">
      成就勋章
      <span class="more-link" @click="$router.push('/badges')">勋章集 <van-icon name="arrow" /></span>
    </div>
    <div class="badge-panel">
      <div class="bp-main" @click="$router.push('/badges')">
        <div v-if="me?.badge_worn" class="medal-circle">
          <img v-if="me.badge_worn.icon_url" :src="me.badge_worn.icon_url" class="medal-photo" />
          <van-icon v-else :name="me.badge_worn.icon" size="24" />
        </div>
        <van-icon v-else name="medal-o" size="24" class="medal-circle medal-empty" />
        <div class="worn-info">
          <template v-if="me?.badge_worn">
            <div class="worn-name">{{ me.badge_worn.name }}<span class="wn-tag">佩戴中</span></div>
            <div class="wn-tip">{{ me.badge_worn.desc }}</div>
          </template>
          <template v-else>
            <div class="worn-name">还没有佩戴勋章</div>
            <div class="wn-tip">去勋章集选一枚展示在主页吧</div>
          </template>
          <div class="badge-count">已解锁 {{ me?.badge_unlocked_count || 0 }} 枚</div>
        </div>
        <span class="pill" @click.stop="$router.push('/badges')">{{ me?.badge_worn ? '佩戴中' : '选择勋章' }}</span>
      </div>
    </div>

    <!-- 内容管理 -->
    <div class="wn-section-title">内容管理</div>
    <van-tabs v-model:active="contentTab" sticky shrink @change="onContentTab" class="content-tabs">
      <van-tab title="发布" name="posts" />
      <van-tab title="收藏" name="favorites" />
      <van-tab title="点赞" name="likes" />
      <van-tab title="评论" name="comments" />
      <van-tab :title="`草稿${draftCount ? ' ' + draftCount : ''}`" name="drafts" />
    </van-tabs>

    <div class="content-body">
      <!-- 发布 -->
      <template v-if="contentTab === 'posts'">
        <div v-if="myPosts.length" class="waterfall">
          <div class="waterfall-col"><PostCard v-for="p in colA" :key="p.id" :post="p" /></div>
          <div class="waterfall-col"><PostCard v-for="p in colB" :key="p.id" :post="p" /></div>
        </div>
        <div v-else class="empty">
          <van-icon name="notes-o" size="40" class="e-icon" />
          <div class="e-text">暂无发布内容</div>
          <span class="wn-empty-chip" @click="$router.push('/publish')"><van-icon name="add-o" size="14" />去遇见Ta</span>
        </div>
      </template>

      <!-- 收藏 / 点赞 独立列表（审计 P1-15：不再共用缓存串数据） -->
      <template v-else-if="contentTab === 'favorites' || contentTab === 'likes'">
        <div v-if="(contentTab === 'favorites' ? favList : likeList).length" class="obj-list">
          <div v-for="o in (contentTab === 'favorites' ? favList : likeList)" :key="o.object_type + '-' + o.id" class="obj-row wn-card" @click="goObject(o)">
            <img v-if="o.cover" :src="o.cover" class="obj-cover" />
            <div v-else class="obj-cover no-img"><van-icon name="photo-o" /></div>
            <div class="obj-info">
              <div class="obj-title">{{ o.title || o.content }}</div>
              <div class="wn-tip">
                <template v-if="o.object_type === 1">{{ o.author?.nickname }} · {{ o.like_count }}赞</template>
                <template v-else-if="o.object_type === 2">档案 · {{ o.rating_avg || '暂无' }}分</template>
                <template v-else>评论 · {{ o.author?.nickname }}</template>
              </div>
            </div>
            <van-icon :name="contentTab === 'favorites' ? 'star' : 'good-job'" :color="contentTab === 'favorites' ? '#F5A623' : '#1FA67A'" />
          </div>
        </div>
        <div v-else class="empty">
          <van-icon :name="contentTab === 'favorites' ? 'star-o' : 'good-job-o'" size="40" class="e-icon" />
          <div class="e-text">{{ contentTab === 'favorites' ? '暂无收藏内容' : '暂无点赞内容' }}</div>
        </div>
      </template>

      <!-- 评论 -->
      <template v-else-if="contentTab === 'comments'">
        <div v-if="myComments.length" class="cmt-list">
          <div v-for="c in myComments" :key="c.id" class="cmt-row wn-card">
            <div class="cmt-content">{{ c.content }}</div>
            <div class="cmt-meta">
              <span class="wn-tip">{{ timeAgo(c.created_at) }} · {{ c.like_count }}赞</span>
              <span v-if="c.is_reply" class="wn-tag">回复</span>
            </div>
            <div v-if="c.target" class="cmt-target" @click="goTarget(c)">
              <van-icon name="link-o" size="12" />
              {{ c.target.type === 1 ? '帖子' : '档案' }}：{{ c.target.title }}
            </div>
            <div v-else class="wn-tip">原内容已删除</div>
          </div>
        </div>
        <div v-else class="empty">
          <van-icon name="chat-o" size="40" class="e-icon" />
          <div class="e-text">暂无评论内容</div>
        </div>
      </template>

      <!-- 草稿箱 -->
      <template v-else-if="contentTab === 'drafts'">
        <div v-if="drafts.length" class="draft-list">
          <div v-for="d in drafts" :key="d.id" class="draft-row wn-card">
            <div class="draft-main" @click="$router.push(`/publish?draft=${d.id}`)">
              <div class="draft-title">{{ draftTitle(d) }}</div>
              <div class="wn-tip">{{ d.type === 1 ? '记录Ta' : '随手记' }} · 更新于 {{ timeAgo(d.updated_at) }} · 保留7天</div>
            </div>
            <van-icon name="delete-o" class="draft-del" @click="delDraft(d)" />
          </div>
        </div>
        <div v-else class="empty">
          <van-icon name="edit" size="40" class="e-icon" />
          <div class="e-text">暂无草稿</div>
          <div class="wn-tip">发帖时会自动保存草稿</div>
        </div>
      </template>
    </div>

    <!-- 我发现的小动物：本人首次发现并建档的全部档案 -->
    <div class="wn-section-title">
      我发现的小动物
      <span v-if="myAnimals.length" class="more-link">{{ myAnimals.length }} 只</span>
    </div>
    <div v-if="myAnimals.length" class="my-animals">
      <div v-for="a in myAnimals" :key="a.id" class="ma-card wn-card" @click="$router.push(`/animal/${a.id}`)">
        <img :src="a.cover_url" class="ma-cover" />
        <div class="ma-body">
          <div class="ma-name">{{ a.primary_name }}</div>
          <div class="wn-tip">{{ CATEGORY_LABEL[a.category] || '其他' }} · {{ a.post_count }}条记录</div>
          <div class="ma-first">首次发现 {{ formatDate(a.created_at) }}</div>
        </div>
        <span class="ma-life" :class="'life-' + a.lifecycle">{{ LIFECYCLE_LABEL[a.lifecycle] }}</span>
      </div>
    </div>
    <div v-else class="empty">
      <van-icon name="eye-o" size="40" class="e-icon" />
      <div class="e-text">暂无发现并建档的小动物</div>
      <div class="wn-tip">去「遇见Ta」认识新朋友吧</div>
      <span class="wn-empty-chip" @click="$router.push('/publish')"><van-icon name="add-o" size="14" />去遇见Ta</span>
    </div>

    <!-- 已安装状态：页脚一行小字（信息价值低，不占横条） -->
    <div v-if="pwaInstalled" class="pwa-foot"><van-icon name="passed" size="12" />已安装为桌面应用</div>

    <!-- 关系管理 / 设置 / 关于 入口 -->
    <div class="menu wn-card">
      <van-cell title="领养专区" icon="like-o" is-link @click="$router.push('/adoption')" />
      <van-cell title="我的领养" icon="orders-o" is-link @click="$router.push('/adoption/mine')" />
      <van-cell title="求助专区" icon="warning-o" is-link @click="$router.push('/help')" />
      <van-cell title="黑名单管理" icon="shield-o" is-link @click="openRelation('blocks')" />
      <van-cell title="设置" icon="setting-o" is-link @click="$router.push('/settings')" />
      <van-cell title="关于野邻" icon="info-o" is-link @click="aboutVisible = true" />
    </div>

    <!-- 关系管理弹窗 -->
    <van-popup v-model:show="relationVisible" position="bottom" round :style="{ height: '70%' }">
      <div class="rel-popup">
        <div class="rel-head">
          <van-tabs v-model:active="relationTab" @change="loadRelation">
            <van-tab title="关注" name="following" />
            <van-tab title="粉丝" name="followers" />
            <van-tab title="黑名单" name="blocks" />
          </van-tabs>
        </div>
        <div class="rel-body">
          <!-- 关注：用户 + 档案 -->
          <template v-if="relationTab === 'following'">
            <div v-if="followingAnimals.length" class="rel-sub">关注的档案</div>
            <div v-for="a in followingAnimals" :key="'a' + a.id" class="u-row" @click="goAnimal(a)">
              <img v-if="a.cover_url" :src="a.cover_url" class="u-avatar" />
              <span v-else class="avatar-fallback u-avatar">{{ a.primary_name[0] }}</span>
              <div class="u-info"><div class="u-name">{{ a.primary_name }}</div><div class="wn-tip">档案 · 最近记录 {{ timeAgo(a.last_record_at) || '暂无' }}</div></div>
              <van-button size="mini" plain @click.stop="unfollowAnimal(a)">已关注</van-button>
            </div>
            <div v-if="followingUsers.length" class="rel-sub">关注的邻居</div>
            <div v-for="u in followingUsers" :key="'u' + u.id" class="u-row" @click="goUser(u.id)">
              <img v-if="u.avatar_url" :src="u.avatar_url" class="u-avatar" />
              <span v-else class="avatar-fallback u-avatar">{{ u.nickname[0] }}</span>
              <div class="u-info"><div class="u-name">{{ u.nickname }}<span v-if="u.is_friend" class="wn-tag">好友</span></div><div class="wn-tip">{{ u.signature || '这位邻居很低调' }}</div></div>
              <van-button size="mini" plain @click.stop="unfollowUser(u)">已关注</van-button>
            </div>
            <div v-if="!followingUsers.length && !followingAnimals.length" class="wn-empty">还没有关注任何人或档案</div>
          </template>
          <!-- 粉丝 -->
          <template v-else-if="relationTab === 'followers'">
            <div v-for="u in followers" :key="u.id" class="u-row" @click="goUser(u.id)">
              <img v-if="u.avatar_url" :src="u.avatar_url" class="u-avatar" />
              <span v-else class="avatar-fallback u-avatar">{{ u.nickname[0] }}</span>
              <div class="u-info"><div class="u-name">{{ u.nickname }}<span v-if="u.is_friend" class="wn-tag">好友</span></div><div class="wn-tip">{{ u.signature || '这位邻居很低调' }}</div></div>
              <van-button size="mini" plain type="danger" @click.stop="removeFollower(u)">移除</van-button>
            </div>
            <div v-if="!followers.length" class="wn-empty">还没有粉丝</div>
          </template>
          <!-- 黑名单 -->
          <template v-else>
            <div v-for="u in blocks" :key="u.id" class="u-row">
              <img v-if="u.avatar_url" :src="u.avatar_url" class="u-avatar" />
              <span v-else class="avatar-fallback u-avatar">{{ u.nickname[0] }}</span>
              <div class="u-info"><div class="u-name">{{ u.nickname }}</div><div class="wn-tip">{{ u.signature || '这位邻居很低调' }}</div></div>
              <van-button size="mini" plain @click.stop="unblock(u)">解除</van-button>
            </div>
            <div v-if="!blocks.length" class="wn-empty">黑名单是空的</div>
          </template>
        </div>
      </div>
    </van-popup>

    <!-- 关于 -->
    <van-popup v-model:show="aboutVisible" position="bottom" round :style="{ height: '50%' }">
      <div class="about">
        <div class="about-logo">🌿</div>
        <div class="about-name">野邻 WildNeighbor</div>
        <div class="wn-tip" style="text-align:center;">记录身边的流浪动物，让每一次遇见都被温柔以待。</div>
        <van-cell-group inset style="margin-top:16px;">
          <van-cell title="用户协议" is-link @click="showDoc('用户协议')" />
          <van-cell title="隐私政策" is-link @click="showDoc('隐私政策')" />
          <van-cell title="协议同意记录" :value="agreedText" />
          <van-cell title="意见反馈" is-link @click="feedbackVisible = true" />
          <van-cell title="版本" :value="APP_VERSION" />
        </van-cell-group>
      </div>
    </van-popup>

    <!-- 协议正文（审计 P2-6：与注册页同一份文本） -->
    <van-popup v-model:show="docVisible" position="bottom" round :style="{ height: '75%' }">
      <div class="doc-panel">
        <div class="doc-title">{{ docTitle }}<van-icon name="cross" @click="docVisible = false" /></div>
        <div class="doc-body">
          <div class="wn-tip doc-ver">版本：{{ LEGAL_VERSION }}</div>
          <template v-for="(sec, i) in LEGAL_DOCS[docTitle] || []" :key="i">
            <p class="doc-h">{{ sec.h }}</p>
            <p>{{ sec.p }}</p>
          </template>
        </div>
      </div>
    </van-popup>

    <!-- 意见反馈：站内留言直达运营 -->
    <van-dialog v-model:show="feedbackVisible" title="意见反馈" show-cancel-button confirm-button-text="提交" :before-close="submitFeedback">
      <van-field v-model="feedbackText" rows="4" autosize type="textarea" maxlength="500" show-word-limit
        placeholder="说说你的建议或遇到的问题…" style="margin:8px 0;" />
    </van-dialog>
  </div>
</template>

<script setup>
defineOptions({ name: 'Me' });
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { showToast, showConfirmDialog } from 'vant';
import { request } from '../api.js';
import { fetchMe, timeAgo, CATEGORY_LABEL, LIFECYCLE_LABEL } from '../store.js';
import PostCard from '../components/PostCard.vue';
import InstallPrompt from '../components/InstallPrompt.vue';
import { usePwaInstall } from '../composables/usePwaInstall.js';
import { LEGAL_DOCS, LEGAL_VERSION, APP_VERSION } from '../legal.js';

const route = useRoute();
const router = useRouter();
const me = ref(null);
const unreadTotal = ref(0);
const { installed: pwaInstalled } = usePwaInstall();

const statItems = computed(() => [
  { label: '记录', value: me.value?.stats?.record_count || 0 },
  { label: '获赞', value: me.value?.stats?.like_received || 0 },
  { label: '评论', value: me.value?.stats?.comment_count || 0 },
  { label: '点位', value: me.value?.stats?.location_count || 0 },
]);

// 我发现的小动物（本人建档）
const myAnimals = ref([]);
function formatDate(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
}

// ---- 内容管理（tab 落 URL，返回不丢；收藏/点赞独立维护）----
const CONTENT_TABS = ['posts', 'favorites', 'likes', 'comments', 'drafts'];
const contentTab = ref(CONTENT_TABS.includes(route.query.tab) ? route.query.tab : 'posts');
const myPosts = ref([]);
const favList = ref([]);
const likeList = ref([]);
const myComments = ref([]);
const drafts = ref([]);
const draftCount = ref(0);
const loaded = ref({});

const colA = computed(() => myPosts.value.filter((_, i) => i % 2 === 0));
const colB = computed(() => myPosts.value.filter((_, i) => i % 2 === 1));

async function loadContent(tab) {
  if (loaded.value[tab]) return;
  try {
    if (tab === 'posts') {
      const d = await request(`/users/${me.value.id}/posts?limit=50`, { silent: true });
      myPosts.value = d.list;
    } else if (tab === 'favorites') {
      favList.value = (await request('/favorites', { silent: true })).list;
    } else if (tab === 'likes') {
      likeList.value = (await request('/likes', { silent: true })).list;
    } else if (tab === 'comments') {
      myComments.value = (await request('/comments/mine?limit=50', { silent: true })).list;
    } else if (tab === 'drafts') {
      drafts.value = (await request('/drafts', { silent: true })).list;
      draftCount.value = drafts.value.length;
    }
    loaded.value[tab] = true;
  } catch { /* 静默 */ }
}
function onContentTab(name) {
  router.replace({ query: { ...route.query, tab: name === 'posts' ? undefined : name } });
  loadContent(name);
}
// KeepAlive 返回时按 URL 恢复 tab
watch(() => route.query.tab, (t) => {
  if (route.path !== '/me') return;
  const v = CONTENT_TABS.includes(t) ? t : 'posts';
  if (v !== contentTab.value) { contentTab.value = v; loadContent(v); }
});

function draftTitle(d) {
  const p = d.payload || {};
  return p.form?.content?.slice(0, 30) || p.form?.title || '（无文字内容）';
}
async function delDraft(d) {
  try {
    await showConfirmDialog({ title: '删除草稿', message: '删除后不可恢复，确定删除这条草稿吗？' });
  } catch { return; }
  await request(`/drafts/${d.id}`, { method: 'DELETE' });
  drafts.value = drafts.value.filter(x => x.id !== d.id);
  draftCount.value = drafts.value.length;
  showToast('已删除');
}

function goObject(o) {
  if (o.object_type === 1) router.push(`/post/${o.id}`);
  else if (o.object_type === 2) router.push(`/animal/${o.id}`);
  else if (o.object_type === 3) router.push(o.target_type === 1 ? `/post/${o.object_id}` : `/animal/${o.object_id}`);
}
function goTarget(c) {
  router.push(c.target.type === 1 ? `/post/${c.target.id}` : `/animal/${c.target.id}`);
}
function goAnimal(a) {
  relationVisible.value = false;
  router.push(`/animal/${a.id}`);
}
function goUser(id) {
  relationVisible.value = false;
  router.push(`/user/${id}`);
}

// ---- 关系管理 ----
const relationVisible = ref(false);
const relationTab = ref('following');
const followingUsers = ref([]);
const followingAnimals = ref([]);
const followers = ref([]);
const blocks = ref([]);

function openRelation(tab) {
  relationTab.value = tab;
  relationVisible.value = true;
  loadRelation(tab);
}
async function loadRelation(tab) {
  try {
    if (tab === 'following') {
      const d = await request('/follows/following', { silent: true });
      followingUsers.value = d.users; followingAnimals.value = d.animals;
    } else if (tab === 'followers') {
      followers.value = (await request('/follows/followers', { silent: true })).list;
    } else {
      blocks.value = (await request('/blocks', { silent: true })).list;
    }
  } catch { /* 静默 */ }
}
async function unfollowUser(u) {
  await request('/follows', { method: 'POST', body: { target_type: 1, target_id: u.id } });
  followingUsers.value = followingUsers.value.filter(x => x.id !== u.id);
  me.value.stats.following = Math.max(0, me.value.stats.following - 1);
  showToast('已取消关注');
}
async function unfollowAnimal(a) {
  await request('/follows', { method: 'POST', body: { target_type: 2, target_id: a.id } });
  followingAnimals.value = followingAnimals.value.filter(x => x.id !== a.id);
  showToast('已取消关注');
}
async function removeFollower(u) {
  try {
    await showConfirmDialog({ title: '移除粉丝', message: `移除后 ${u.nickname} 将不再关注你，确定吗？` });
  } catch { return; }
  await request('/follows/remove-follower', { method: 'POST', body: { user_id: u.id } });
  followers.value = followers.value.filter(x => x.id !== u.id);
  me.value.stats.followers = Math.max(0, me.value.stats.followers - 1);
  showToast('已移除');
}
async function unblock(u) {
  // 审计 P1-19：解除走专用 DELETE，按服务端结果提示
  const d = await request(`/blocks/${u.id}`, { method: 'DELETE' });
  if (d.blocked === false) {
    blocks.value = blocks.value.filter(x => x.id !== u.id);
    showToast('已解除拉黑');
  } else showToast('操作未生效，请重试');
}

// ---- 关于 / 协议 / 反馈（审计 P2-5/6）----
const aboutVisible = ref(false);
const docVisible = ref(false);
const docTitle = ref('');
function showDoc(title) { docTitle.value = title; docVisible.value = true; }
const agreedText = computed(() => me.value?.agreed_at
  ? `${LEGAL_VERSION} 版 · ${new Date(me.value.agreed_at).toLocaleDateString('zh-CN')} 同意`
  : '暂无记录');
const feedbackVisible = ref(false);
const feedbackText = ref('');
const feedbackPending = ref(false);
async function submitFeedback(action) {
  if (action !== 'confirm') return true;
  const content = feedbackText.value.trim();
  if (content.length < 5) { showToast('请至少填写 5 个字'); return false; }
  if (feedbackPending.value) return false;
  feedbackPending.value = true;
  try {
    await request('/feedback', { method: 'POST', body: { content } });
    showToast('感谢反馈，我们会认真查看');
    feedbackText.value = '';
    return true;
  } catch { return false; }
  finally { feedbackPending.value = false; }
}

const loadError = ref(false);
async function loadMe() {
  loadError.value = false;
  const { user, status } = await fetchMe();
  if (status === 'unauth') { router.replace({ path: '/login', query: { redirect: '/me' } }); return; }
  if (!user) { loadError.value = true; return; } // 网络/服务异常：留在本页提供重试，不误判未登录
  me.value = user;
  loadContent(contentTab.value);
  // 黑名单深链（审计 P1-6）：/me?relation=blocks 自动打开黑名单弹层
  if (['following', 'followers', 'blocks'].includes(route.query.relation)) {
    openRelation(route.query.relation);
    router.replace({ query: { ...route.query, relation: undefined } });
  }
  try {
    myAnimals.value = (await request('/users/me/animals', { silent: true })).list;
  } catch { /* 静默 */ }
  // 草稿数与消息未读（轻量预取）
  try {
    const d = await request('/drafts', { silent: true });
    draftCount.value = d.list.length;
    drafts.value = d.list; loaded.value.drafts = true;
  } catch { /* 静默 */ }
  try {
    const m = await request('/messages', { silent: true });
    unreadTotal.value = Object.values(m.unread || {}).reduce((s, n) => s + n, 0);
  } catch { /* 静默 */ }
}
onMounted(loadMe);
</script>

<style scoped>
/* 资料卡：昵称 20/600，meta 与签名 12/400 弱灰 */
.profile { margin: 8px 16px; padding: 16px; }
.p-top { display: flex; align-items: flex-start; gap: 12px; position: relative; }
.p-avatar { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; font-size: 24px; flex-shrink: 0; }
.p-info { flex: 1; min-width: 0; padding-right: 28px; }
.p-name { font-size: 20px; font-weight: 600; line-height: 1.3; }
.p-meta { display: flex; align-items: center; gap: 6px; margin: 4px 0; font-size: 12px; color: var(--wn-text-weak); }
.gender { font-weight: 700; }
.gender.male { color: var(--wn-gender-male); }
.gender.female { color: var(--wn-gender-female); }
.age { color: var(--wn-text-weak); }
.p-sign { font-size: 12px; color: var(--wn-text-weak); line-height: 1.5; }
.p-edit { position: absolute; right: 0; top: 0; font-size: 18px; color: var(--wn-primary); padding: 4px; }

/* 统计行：白卡内 4 列，数字在上标签在下，列间细分隔线 */
.stats { display: flex; margin-top: 16px; }
.stat { flex: 1; text-align: center; }
.stat + .stat { border-left: 0.5px solid var(--wn-line); }
.stat .num { font-size: 18px; font-weight: 600; color: var(--wn-text); line-height: 1.3; font-variant-numeric: tabular-nums; }
.stat .lbl { font-size: 11px; color: var(--wn-text-weak); margin-top: 2px; }

/* 社交行：左关注/粉丝，右消息按钮带红点 */
.social { display: flex; align-items: center; justify-content: space-between; margin-top: 16px; padding-top: 12px; }
.s-left { display: flex; align-items: center; gap: 12px; font-size: 13px; color: var(--wn-text-sub); }
.s-item { cursor: pointer; }
.s-item b { color: var(--wn-text); font-weight: 600; }
.s-div { width: 1px; height: 12px; background: var(--wn-line); }
.msg-btn {
  position: relative; display: inline-flex; align-items: center; gap: 4px; cursor: pointer;
  height: 32px; padding: 0 16px; border-radius: 16px;
  border: 1px solid var(--wn-primary); background: var(--wn-card); color: var(--wn-primary);
  font-size: 13px; font-weight: 500; transition: background-color var(--wn-ease);
}
.msg-btn:active { background: var(--wn-primary-light); }
.msg-dot {
  position: absolute; top: -3px; right: -3px; width: 8px; height: 8px; border-radius: 50%;
  background: var(--wn-danger); border: 1.5px solid var(--wn-card);
}

/* 板块间距 24px；板块标题右侧「更多 >」12/400 #999 */
.page > .wn-section-title { padding-top: 24px; }
.more-link { font-size: 12px; font-weight: 400; color: var(--wn-text-weak); display: flex; align-items: center; gap: 2px; cursor: pointer; }

/* 成就勋章：浅灰圆角卡 + 绿描边 pill */
.badge-panel { margin: 0 16px; padding: 12px; background: var(--wn-press); border-radius: var(--wn-radius); }
.bp-main { display: flex; align-items: center; gap: 12px; cursor: pointer; }
.medal-circle { width: 48px; height: 48px; border-radius: 50%; background: var(--wn-primary); color: #fff; display: flex; align-items: center; justify-content: center; flex-shrink: 0; overflow: hidden; }
.medal-photo { width: 100%; height: 100%; object-fit: cover; }
.medal-empty { background: var(--wn-card); color: var(--wn-text-weak); }
.worn-info { flex: 1; min-width: 0; }
.worn-name { font-size: 15px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.worn-name .wn-tag { margin: 0; }
.badge-count { font-size: 12px; color: var(--wn-text-weak); margin-top: 2px; }
.pill {
  flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center;
  height: 28px; padding: 0 14px; border-radius: 14px; cursor: pointer;
  border: 1px solid var(--wn-primary); color: var(--wn-primary); background: var(--wn-card);
  font-size: 12px; font-weight: 500; transition: background-color var(--wn-ease);
}
.pill:active { background: var(--wn-primary-light); }

/* 内容管理空态：灰图标 + 文案 + 绿描边 chip */
.empty { text-align: center; color: var(--wn-text-weak); padding: 48px 16px; font-size: 13px; line-height: 1.5; }
.e-icon { color: var(--wn-text-weak); display: block; margin-bottom: 8px; }
.e-text { font-size: 13px; }
.empty .wn-tip { margin-top: 4px; }

.my-animals { padding: 0 16px; display: flex; flex-direction: column; gap: 8px; }
.ma-card { display: flex; align-items: center; gap: 12px; padding: 12px; cursor: pointer; position: relative; transition: background-color var(--wn-ease); }
.ma-card:active { background: var(--wn-press); }
.ma-cover { width: 52px; height: 52px; border-radius: var(--wn-radius); object-fit: cover; flex-shrink: 0; }
.ma-body { flex: 1; min-width: 0; }
.ma-name { font-size: 15px; font-weight: 600; }
.ma-first { font-size: 12px; color: var(--wn-primary-dark); margin-top: 4px; }
.ma-life { position: absolute; right: 12px; top: 12px; font-size: 10px; padding: 2px 8px; border-radius: var(--wn-radius-chip); background: var(--wn-primary-light); color: var(--wn-primary-dark); }
.ma-life.life-3, .ma-life.life-5 { background: var(--wn-press); color: var(--wn-text-sub); }
.ma-life.life-4 { background: #FDF3E3; color: #F5A623; }

.content-tabs { margin-top: 4px; }
.content-body { min-height: 200px; }

.obj-list, .cmt-list, .draft-list { padding: 8px 16px; display: flex; flex-direction: column; gap: 8px; }
.obj-row { display: flex; align-items: center; gap: 12px; padding: 12px; cursor: pointer; transition: background-color var(--wn-ease); }
.obj-row:active { background: var(--wn-press); }
.obj-cover { width: 48px; height: 48px; border-radius: var(--wn-radius-chip); object-fit: cover; flex-shrink: 0; }
.obj-cover.no-img { display: flex; align-items: center; justify-content: center; background: var(--wn-primary-light); color: var(--wn-primary); }
.obj-info { flex: 1; min-width: 0; }
.obj-title { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.cmt-row { padding: 12px; }
.cmt-content { font-size: 15px; line-height: 1.5; }
.cmt-meta { display: flex; align-items: center; gap: 6px; margin-top: 6px; }
.cmt-target { display: flex; align-items: center; gap: 4px; margin-top: 8px; padding: 6px 8px; background: var(--wn-bg); border-radius: var(--wn-radius-chip); font-size: 12px; color: var(--wn-primary-dark); cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.draft-row { display: flex; align-items: center; padding: 12px; }
.draft-main { flex: 1; min-width: 0; cursor: pointer; }
.draft-title { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-bottom: 4px; }
.draft-del { font-size: 18px; color: var(--wn-text-sub); padding: 6px; }

/* 已安装状态：页脚一行小字 */
.pwa-foot { display: flex; align-items: center; justify-content: center; gap: 4px; padding: 16px 16px 0; font-size: 12px; color: var(--wn-text-weak); }

.menu { margin: 16px; }

.rel-popup { display: flex; flex-direction: column; height: 100%; }
.rel-body { flex: 1; overflow-y: auto; padding: 8px 16px; }
.rel-sub { font-size: 12px; color: var(--wn-text-weak); padding: 12px 0 6px; }
.u-row { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-bottom: 0.5px solid var(--wn-line); cursor: pointer; }
.u-avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; font-size: 16px; flex-shrink: 0; }
.u-info { flex: 1; min-width: 0; }
.u-name { font-size: 14px; display: flex; align-items: center; gap: 6px; }
.u-name .wn-tag { margin: 0; }

.about { padding: 24px 16px; }
.about-logo { text-align: center; font-size: 40px; }
.about-name { text-align: center; font-size: 18px; font-weight: 600; margin: 8px 0 6px; }
.doc-panel { display: flex; flex-direction: column; height: 100%; }
.doc-title { display: flex; align-items: center; justify-content: space-between; font-size: 15px; font-weight: 600; padding: 14px 16px; }
.doc-body { flex: 1; overflow-y: auto; padding: 0 16px 24px; font-size: 13px; line-height: 1.8; color: var(--wn-text-sub); }
.doc-ver { margin-bottom: 8px; }
.doc-h { font-weight: 600; color: var(--wn-text); margin-top: 10px; }
</style>
