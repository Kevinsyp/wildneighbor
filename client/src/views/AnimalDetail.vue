<template>
  <div class="page-no-tab">
    <van-nav-bar title="动物档案" left-arrow @click-left="smartBack(router, '/')">
      <template #right>
        <van-icon name="ellipsis" size="18" @click="moreVisible = true" />
      </template>
    </van-nav-bar>

    <!-- 加载/错误态（审计 P1-2）：失败不再整页空白 -->
    <div v-if="loadError" class="state-wrap">
      <LoadError :message="loadError" @retry="load" @back="smartBack(router, '/')" />
    </div>
    <div v-else-if="!animal" class="state-wrap"><van-loading size="24" color="#1FA67A" vertical>加载中…</van-loading></div>

    <template v-else>
    <!-- 已合并跳转提示（PRD 4.5.6：原链接自动跳主档） -->
    <van-notice-bar v-if="redirectedFrom" left-icon="info-o"
      :text="`原档案已合并，当前展示主档案「${animal.primary_name}」`" />

    <!-- 生命周期横幅（PRD 4.5.7） -->
    <div v-if="animal.lifecycle === 5" class="lifecycle-banner memorial">
      <van-icon name="flower-o" /> 它已离世，此页为纪念页，历史内容永久保留
    </div>
    <div v-else-if="animal.lifecycle === 4" class="lifecycle-banner adopted">
      <van-icon name="like-o" /> 它已找到家，被好心人领养啦
    </div>
    <div v-else-if="animal.lifecycle === 3" class="lifecycle-banner left">
      <van-icon name="warning-o" /> 多位邻居上报它已不在这里，如果你见到它请点「偶遇了！」
    </div>
    <div v-else-if="animal.lifecycle === 2" class="lifecycle-banner pending">
      <van-icon name="clock-o" /> 超过90天没有新记录，状态待确认
    </div>

    <!-- 头部：大头照 + 名字 + 别名 -->
    <div class="header wn-card">
      <img class="cover" :src="animal.cover_url" @click="previewCover" />
      <div class="head-info">
        <div class="name-row">
          <h1 class="name">{{ animal.primary_name }}</h1>
          <span class="cat-badge">{{ CATEGORY_LABEL[animal.category] }}{{ animal.custom_species ? ' · ' + animal.custom_species : '' }}</span>
        </div>
        <div v-if="animal.aliases.length" class="aliases wn-tip">也叫：{{ animal.aliases.join('、') }}</div>
        <div class="badges">
          <span class="wn-tag" :class="'lc-' + animal.lifecycle">{{ LIFECYCLE_LABEL[animal.lifecycle] }}</span>
          <span v-if="animal.is_neutered" class="wn-tag tnr">已绝育</span>
          <span v-if="animal.sensitive_level > 0" class="wn-tag protect">保护物种 · 位置已降级</span>
        </div>
        <div class="wn-tip loc"><van-icon name="location-o" /> {{ animal.location_label || '位置未知' }}</div>
        <div class="wn-tip">发现于 {{ dateText(animal.first_record_at) }} · 由 {{ animal.creator?.nickname }} 建档</div>
      </div>
    </div>

    <!-- 性格 / 健康提示（PRD 附录B 提示语由服务端下发） -->
    <div class="traits">
      <div class="trait wn-card">
        <div class="trait-head"><van-icon name="smile-o" color="#1FA67A" /><b>{{ TEMPER_LABEL[animal.dominant_temper] }}</b></div>
        <p class="wn-tip">{{ animal.temper_tip }}</p>
      </div>
      <div class="trait wn-card" :class="{ alert: animal.current_health === 2 }">
        <div class="trait-head">
          <van-icon :name="animal.current_health === 2 ? 'warning-o' : 'shield-o'" :color="animal.current_health === 2 ? '#E5484D' : '#1FA67A'" />
          <b>{{ HEALTH_LABEL[animal.current_health] }}</b>
        </div>
        <p class="wn-tip">{{ animal.health_tip }}</p>
      </div>
    </div>

    <!-- 评分区（PRD 4.5.4）：豆瓣式均分 + 星级占比 -->
    <div class="rating-block wn-card">
      <div class="rating-head">
        <div class="score-col">
          <b class="score-num">{{ fmtScore(animal.rating_avg) }}</b>
          <RatingDots :value="Number(animal.rating_avg) || 0" />
          <span class="wn-tip">{{ animal.rating_count }} 人评分</span>
        </div>
        <div class="dist">
          <div v-for="s in [5, 4, 3, 2, 1]" :key="s" class="dist-row">
            <span class="dist-label">{{ s }}星</span>
            <div class="dist-bar"><div class="dist-fill" :style="{ width: distPct(s) }"></div></div>
            <span class="dist-pct">{{ distPct(s) }}</span>
          </div>
        </div>
      </div>
      <div class="rating-foot">
        <span class="wn-tip">评分含义：亲人性与可接近程度</span>
        <van-button v-if="animal.lifecycle !== 5" size="small" type="primary" plain @click="openRating">
          {{ animal.my_rating ? '修改我的评分' : '我来评分' }}
        </van-button>
      </div>
      <div v-if="animal.rating_low_sample && animal.rating_count > 0" class="low-sample">评分人数较少，仅供参考</div>
    </div>

    <!-- 评价区：评分附言（带星级）与评论混排，均可点赞 -->
    <div class="reviews wn-card">
      <div class="reviews-head">
        <b>评价 {{ reviewTotal }}</b>
        <span class="write-btn" @click="openComment"><van-icon name="edit" /> 写评价</span>
      </div>
      <div v-for="r in reviews" :key="r.kind + r.id" class="review">
        <div class="review-head">
          <img v-if="r.user.avatar_url" :src="r.user.avatar_url" class="r-avatar" />
          <span v-else class="avatar-fallback r-avatar">{{ r.user.nickname[0] }}</span>
          <span class="review-name">{{ r.user.nickname }}</span>
          <RatingDots v-if="r.score != null" :value="r.score" />
          <span class="wn-tip">{{ timeAgo(r.created_at) }}</span>
          <span v-if="r.can_delete" class="r-del" @click="deleteReview(r)">删除</span>
          <span class="r-like" :class="{ on: r.is_liked }" @click="likeReview(r)">
            <van-icon :name="r.is_liked ? 'good-job' : 'good-job-o'" />{{ r.like_count || '' }}
          </span>
        </div>
        <p class="review-text">{{ r.content }}</p>
      </div>
      <div v-if="reviewsFailed" class="load-more" @click="loadReviews()">评价加载失败，点击重试</div>
      <div v-else-if="!reviews.length && !reviewsLoading" class="wn-empty">还没有评价，来说说你眼中的它</div>
      <div v-else-if="reviews.length < reviewTotal" class="load-more" @click="loadReviews(true)">{{ reviewsLoading ? '加载中…' : '加载更多' }}</div>
    </div>

    <!-- 互动栏（PRD 4.5.5：与帖子互动独立计数） -->
    <div class="actions wn-card">
      <div class="action" :class="{ on: animal.is_liked }" @click="toggleLike">
        <van-icon :name="animal.is_liked ? 'good-job' : 'good-job-o'" />{{ animal.like_count }}
      </div>
      <div class="action" :class="{ on: animal.is_favorited }" @click="toggleFavorite">
        <van-icon :name="animal.is_favorited ? 'star' : 'star-o'" />{{ animal.favorite_count }}
      </div>
      <div class="action" :class="{ on: animal.is_followed }" @click="toggleFollow">
        <van-icon :name="animal.is_followed ? 'eye' : 'eye-o'" />{{ animal.is_followed ? '已订阅' : '订阅' }} {{ animal.follower_count }}
      </div>
      <div v-if="animal.lifecycle !== 5" class="action primary" @click="checkin">
        <van-icon name="records" />偶遇了！
      </div>
    </div>

    <!-- 内容 Tabs：帖子集 / 图片集 / 时间线 -->
    <van-tabs v-model:active="tab" sticky @change="onTabChange">
      <van-tab :title="`记录 ${animal.post_count}`" name="posts" />
      <van-tab :title="`图片 ${animal.media_count}`" name="media" />
      <van-tab :title="`时间线 ${timelineTotal}`" name="timeline" />
    </van-tabs>

    <!-- 帖子集 -->
    <div v-if="tab === 'posts'" class="waterfall">
      <div class="waterfall-col"><PostCard v-for="p in postsA" :key="p.id" :post="p" /></div>
      <div class="waterfall-col"><PostCard v-for="p in postsB" :key="p.id" :post="p" /></div>
      <div v-if="!posts.length && !tabLoading" class="wn-empty" style="width:100%;">还没有公开记录</div>
    </div>

    <!-- 图片集（含同框标注，PRD 4.5.3：只由帖子汇入） -->
    <div v-if="tab === 'media'" class="media-grid">
      <div v-for="(m, i) in mediaList" :key="m.id + '-' + i" class="media-item" @click="previewMedia(i)">
        <!-- 视频占位封面（审计 P1-14：不再把视频地址当图片渲染） -->
        <img v-if="m.media_type !== 2 || m.cover_url" :src="m.media_type === 2 ? m.cover_url : (m.cover_url || m.url)" loading="lazy" />
        <div v-else class="video-ph"><van-icon name="video-o" size="24" color="#8A8F82" /></div>
        <span v-if="m.is_cotag" class="cotag-badge">同框</span>
        <van-icon v-if="m.media_type === 2" name="play-circle-o" class="video-icon" />
      </div>
      <div v-if="!mediaList.length && !tabLoading" class="wn-empty" style="grid-column:1/-1;">还没有图片</div>
    </div>

    <!-- 时间线：按天分组吸顶；记录用紧凑卡片，偶遇降级为细行 -->
    <div v-if="tab === 'timeline'" class="timeline">
      <div class="tl-summary wn-tip">共 {{ timelineTotal }} 条 · 记录 {{ tlPostCount }} · 偶遇 {{ tlSightCount }}</div>
      <div v-for="g in timelineGroups" :key="g.day" class="tl-group">
        <div class="tl-day">{{ g.label }}</div>
        <template v-for="it in g.items" :key="it.kind + it.id">
          <!-- 同日同人连续偶遇合并 -->
          <div v-if="it.kind === 'burst'" class="tl-line burst" @click="toggleBurst(it.id)">
            <span class="tl-dot-sm"></span>
            <span class="tl-burst-txt">{{ it.user.nickname }} 偶遇 {{ it.count }} 次</span>
            <van-icon :name="burstOpen.has(it.id) ? 'arrow-up' : 'arrow-down'" size="12" />
          </div>
          <template v-if="it.kind === 'burst' && burstOpen.has(it.id)">
            <div v-for="s in it.items" :key="'b' + s.id" class="tl-line">
              <span class="tl-dot-sm"></span>
              <span class="tl-line-txt">{{ s.user.nickname }} 偶遇了它</span>
              <span class="tl-time">{{ clock(s.ts) }}</span>
            </div>
          </template>
          <!-- 单条偶遇：圆点 + 细行，不画卡片 -->
          <div v-else-if="it.kind === 'sighting'" class="tl-line">
            <span class="tl-dot-sm"></span>
            <span class="tl-line-txt">{{ it.user.nickname }} 偶遇了它</span>
            <span class="tl-time">{{ clock(it.ts) }}</span>
          </div>
          <!-- 记录：整卡可点 -->
          <div v-else class="tl-card" @click="$router.push(`/post/${it.id}`)">
            <div class="tl-row1">
              <img v-if="it.user.avatar_url" :src="it.user.avatar_url" class="tl-avatar" />
              <span v-else class="avatar-fallback tl-avatar">{{ it.user.nickname[0] }}</span>
              <b class="tl-name">{{ it.user.nickname }}</b>
              <span class="tl-badge">记录</span>
              <van-icon v-if="it.has_photo" name="photograph" size="12" color="#666666" />
              <van-icon name="arrow" size="12" color="#999999" class="tl-arrow" />
            </div>
            <div class="tl-row2">
              <span class="tl-place">{{ placeText(g, it) }}</span>
              <span class="tl-time">{{ clock(it.ts) }}</span>
            </div>
          </div>
        </template>
      </div>
      <div v-if="!timeline.length && !tabLoading" class="wn-empty">还没有时间线</div>
    </div>

    <!-- 领养信息（PRD 4.9：依附档案的结构化送养；审计 P1-22/P2-12：审核标识 + 详情入口） -->
    <div v-if="adoption && (adoption.status !== 4 || adoption.is_mine)" class="wn-card adopt-card" @click="$router.push(`/adoption/${adoption.id}`)">
      <div class="adopt-head">
        <b><van-icon name="like-o" color="#1FA67A" /> 领养信息</b>
        <span class="wn-tag" :class="'st-' + adoption.status">{{ adoption.status_label }}</span>
        <span v-if="adoption.audit_label" class="wn-tag audit">{{ adoption.audit_label }}</span>
      </div>
      <div class="adopt-meta wn-tip">
        <span v-if="adoption.gender === 1">弟弟</span><span v-else-if="adoption.gender === 2">妹妹</span>
        <span v-if="adoption.age_range">{{ adoption.age_range }}</span>
        <span v-if="adoption.is_neutered === 1">已绝育</span>
        <span v-if="adoption.is_vaccinated === 1">已免疫</span>
        <span v-if="adoption.same_city">限同城</span>
        <span v-if="adoption.accept_visit">接受回访</span>
      </div>
      <div v-if="adoption.requirement" class="adopt-req">{{ adoption.requirement }}</div>
      <div class="adopt-foot" @click.stop>
        <span class="wn-tip">发布人：{{ adoption.publisher?.nickname }}</span>
        <van-button v-if="adoption.is_mine && adoption.status !== 3" size="mini" round plain @click="$router.push(`/adoption/${adoption.id}`)">管理状态</van-button>
        <van-button v-else-if="!adoption.is_mine && adoption.status !== 3" size="mini" round type="primary"
          :disabled="adoption.contact_state === 'pending'" @click="contactAdoption">
          {{ adoption.contact_state === 'pending' ? '申请待同意' : adoption.contact_state === 'chat' ? '私信送养人' : '联系送养人' }}
        </van-button>
      </div>
    </div>
    <div v-else-if="canPublishAdoption" class="adopt-publish-entry" @click="$router.push(`/adoption/publish?animal_id=${animal.id}`)">
      <van-icon name="like-o" /> 为Ta发布领养信息，帮它找个家 <van-icon name="arrow" />
    </div>

    <!-- 底部：记录Ta -->
    <div v-if="animal.lifecycle !== 5" class="bottom-cta">
      <van-button type="primary" block round @click="goRecord">
        <van-icon name="photograph" style="margin-right:6px;" />记录Ta的新动态
      </van-button>
    </div>

    <!-- 评分弹窗：点星星，支持半星 -->
    <van-popup v-model:show="ratingVisible" position="bottom" round>
      <div class="rate-panel">
        <b>给「{{ animal.primary_name }}」评分</b>
        <p class="wn-tip">评分含义：亲人性与可接近程度。每人保留一次有效评分，可随时修改；仅公开记录计入均分。</p>
        <div class="rate-row">
          <van-rate v-model="rateScore" allow-half :size="32" color="#F5A623" void-color="#ECECEC" />
          <b class="rate-num">{{ rateScore }} 分</b>
        </div>
        <van-field v-model="rateContent" type="textarea" rows="2" maxlength="200" show-word-limit
          placeholder="补充一句评价（可选），如：会主动蹭腿，可以摸头" />
        <van-button type="primary" block round :loading="rateSubmitting" @click="submitRating">提交评分</van-button>
      </div>
    </van-popup>

    <!-- 写评价弹窗 -->
    <van-popup v-model:show="commentVisible" position="bottom" round>
      <div class="rate-panel">
        <b>写评价</b>
        <p class="wn-tip">说说你和它的相处经历，帮助其他邻居了解它。</p>
        <van-field v-model="commentText" type="textarea" rows="3" autosize maxlength="300" show-word-limit
          placeholder="写下你的评价（300字内）" />
        <van-button type="primary" block round :loading="commentSubmitting" @click="submitComment">发布</van-button>
      </div>
    </van-popup>

    <!-- 更多操作 -->
    <van-action-sheet v-model:show="moreVisible" :actions="moreActions" cancel-text="取消" @select="onMoreSelect" />

    <!-- 别名弹窗 -->
    <van-dialog v-model:show="aliasVisible" title="追加别名" show-cancel-button :before-close="submitAlias">
      <van-field v-model="aliasName" maxlength="12" placeholder="它还有什么名字？（12字内）" />
      <p class="wn-tip" style="padding:0 16px 12px;">重复名称自动合并；单档案最多10个名字</p>
    </van-dialog>

    <!-- 疑似重复弹窗 -->
    <van-dialog v-model:show="dupVisible" title="疑似重复档案" show-cancel-button :before-close="submitDup">
      <van-field v-model="dupId" type="digit" placeholder="输入重复档案的 ID" />
      <p class="wn-tip" style="padding:0 16px 12px;">提交后由运营核实合并，保留更早创建的为主档</p>
    </van-dialog>

    <!-- 失效上报（审计 P1-13：文案与实际逻辑对齐） -->
    <van-action-sheet v-model:show="reportVisible" :actions="reportActions" cancel-text="取消"
      description="「已不在这里」30天内2位邻居上报后标记为已离开；「疑似离世」将提交运营核实" @select="onReportSelect" />

    <!-- 举报 -->
    <van-action-sheet v-model:show="abuseVisible" :actions="abuseActions" cancel-text="取消"
      description="举报档案内容" @select="onAbuseSelect" />

    <!-- 视频播放弹窗（审计 P1-14） -->
    <van-popup v-model:show="videoVisible" position="bottom" round :style="{ background: '#000' }">
      <video v-if="videoVisible" :src="videoUrl" class="video-player" controls autoplay playsinline />
    </van-popup>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast, showImagePreview, showConfirmDialog } from 'vant';
import { request } from '../api.js';
import { store, fetchMe, isLoggedIn, timeAgo, CATEGORY_LABEL, TEMPER_LABEL, HEALTH_LABEL, LIFECYCLE_LABEL } from '../store.js';
import PostCard from '../components/PostCard.vue';
import RatingDots from '../components/RatingDots.vue';
import LoadError from '../components/LoadError.vue';
import { contactFlow } from '../contact.js';

// 评分统一一位小数展示
const fmtScore = (v) => (v == null || isNaN(Number(v)) ? '—' : Number(v).toFixed(1));

const route = useRoute();
const router = useRouter();
const animal = ref(null);
const redirectedFrom = ref(null);
const tab = ref('posts');
const posts = ref([]);
const mediaList = ref([]);
const timeline = ref([]);
const tlPostCount = ref(0);
const tlSightCount = ref(0);
const burstOpen = ref(new Set());
const toggleBurst = (id) => {
  const s = new Set(burstOpen.value);
  s.has(id) ? s.delete(id) : s.add(id);
  burstOpen.value = s;
};
const tabLoading = ref(false);

const ratingVisible = ref(false);
const rateScore = ref(4);
const rateContent = ref('');
const rateSubmitting = ref(false);
const moreVisible = ref(false);
const aliasVisible = ref(false);
const aliasName = ref('');
const dupVisible = ref(false);
const dupId = ref('');
const reportVisible = ref(false);
const abuseVisible = ref(false);
const reviews = ref([]);
const reviewTotal = ref(0);
const reviewsLoading = ref(false);
const reviewsFailed = ref(false);
const commentVisible = ref(false);
const commentText = ref('');
const commentSubmitting = ref(false);

const postsA = computed(() => posts.value.filter((_, i) => i % 2 === 0));
const postsB = computed(() => posts.value.filter((_, i) => i % 2 === 1));

// tab 计数口径统一：时间线总数 = 记录 + 偶遇，标题内注明构成
const timelineTotal = computed(() => tlPostCount.value + tlSightCount.value);

const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const clock = (ts) => new Date(ts).toTimeString().slice(0, 5);
function dayLabel(ts) {
  const d = new Date(ts), t = new Date();
  const diff = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400_000);
  if (diff === 0) return '今天';
  if (diff === 1) return '昨天';
  if (diff === 2) return '前天';
  return d.getFullYear() === t.getFullYear() ? `${d.getMonth() + 1}月${d.getDate()}日` : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

// 按天分组；同日同人的连续偶遇合并为可展开的「偶遇 N 次」
const timelineGroups = computed(() => {
  const groups = [];
  for (const it of timeline.value) {
    const k = dayKey(it.ts);
    let g = groups[groups.length - 1];
    if (!g || g.day !== k) { g = { day: k, label: dayLabel(it.ts), items: [], lastPlace: null }; groups.push(g); }
    if (it.kind !== 'sighting') { g.items.push(it); continue; }
    const prev = g.items[g.items.length - 1];
    if (prev?.kind === 'sighting' && prev.user.id === it.user.id) {
      g.items[g.items.length - 1] = { kind: 'burst', id: prev.id, user: it.user, count: 2, items: [prev, it] };
    } else if (prev?.kind === 'burst' && prev.user.id === it.user.id) {
      prev.count += 1; prev.items.push(it);
    } else g.items.push(it);
  }
  // 地名只显示末级；与同组上一条相同则显示「同上」
  for (const g of groups) {
    for (const it of g.items) {
      if (it.kind !== 'post') continue;
      it.sameAsAbove = !!it.place && it.place === g.lastPlace;
      if (it.place) g.lastPlace = it.place;
    }
  }
  return groups;
});
const placeText = (g, it) => !it.place ? '' : (it.sameAsAbove ? '同上' : it.place);

const moreActions = [
  { name: '追加别名', key: 'alias' },
  { name: '上报它不在这里 / 状态变化', key: 'report' },
  { name: '疑似重复档案', key: 'dup' },
  { name: '举报档案', key: 'abuse', color: '#E5484D' },
];
const reportActions = [
  { name: '它已不在这里', key: 2 },
  { name: '疑似离世（需运营核实）', key: 3 },
];
const abuseActions = [
  { name: '虚假信息', key: 4 },
  { name: '血腥虐待', key: 3 },
  { name: '侵权', key: 5 },
  { name: '其他违法违规', key: 1 },
];

const dateText = (ts) => new Date(ts).toLocaleDateString('zh-CN');
const distPct = (s) => {
  const total = animal.value?.rating_dist_total || 0;
  if (!total) return '0%';
  return Math.round(((animal.value.rating_dist[s] || 0) / total) * 100) + '%';
};

function needLogin() {
  if (isLoggedIn()) return false;
  router.push({ path: '/login', query: { redirect: route.fullPath } });
  return true;
}

const loadError = ref('');
async function load() {
  loadError.value = '';
  try {
    const d = await request(`/animals/${route.params.id}`, { silent: true });
    animal.value = d;
    redirectedFrom.value = d.redirected_from || null;
    if (d.redirected_from) router.replace(`/animal/${d.id}`);
    loadAdoption();
    return true;
  } catch (e) {
    loadError.value = e.code === 40001 ? '档案不存在或已被移除' : '加载失败，请检查网络后重试';
    return false;
  }
}

// ---- 领养 ----
const adoption = ref(null);
const canPublishAdoption = computed(() =>
  isLoggedIn() && animal.value && animal.value.creator?.id === store.user?.id
  && [1, 2, 3].includes(animal.value.lifecycle) && (!adoption.value || adoption.value.status === 4));
async function loadAdoption() {
  try { adoption.value = (await request(`/animals/${animal.value.id}/adoption`, { silent: true })).adoption; } catch {}
}
async function contactAdoption() {
  const a = adoption.value;
  const sent = await contactFlow({
    scene: 1, objectId: a.id, publisherId: a.publisher.id,
    contactState: a.contact_state, contact: a.contact, router, redirect: route.fullPath,
  });
  if (sent) a.contact_state = 'pending';
}

async function loadReviews(append = false) {
  if (reviewsLoading.value) return;   // 加载锁（审计 P2-15）
  reviewsLoading.value = true;
  reviewsFailed.value = false;
  try {
    const d = await request(`/animals/${animal.value.id}/reviews?offset=${append ? reviews.value.length : 0}`, { silent: true });
    reviews.value = append ? [...reviews.value, ...d.list] : d.list;
    reviewTotal.value = d.total;
  } catch { reviewsFailed.value = true; }
  reviewsLoading.value = false;
}

// 删除自己的评价（审计 P2-15：按 can_delete 展示）
async function deleteReview(r) {
  try { await showConfirmDialog({ title: '删除评价', message: '确定删除这条评价吗？删除后不可恢复。' }); } catch { return; }
  try {
    await request(`/comments/${r.id}`, { method: 'DELETE' });
    showToast('已删除');
    loadReviews();
    load();
  } catch {}
}

function openComment() {
  if (needLogin()) return;
  commentText.value = '';
  commentVisible.value = true;
}
async function submitComment() {
  if (!commentText.value.trim()) { showToast('请先写点内容'); return; }
  commentSubmitting.value = true;
  try {
    const d = await request('/comments', { method: 'POST', body: { object_type: 2, object_id: animal.value.id, content: commentText.value.trim() } });
    commentVisible.value = false;
    showToast(d.under_review ? '已提交，审核通过后展示' : '评价已发布');
    loadReviews();
    load();
  } catch {}
  commentSubmitting.value = false;
}

async function likeReview(r) {
  if (needLogin() || r._pending) return;   // 操作锁（审计 P2-15）
  r._pending = true;
  try {
    const d = await request('/likes', { method: 'POST', body: { object_type: r.kind === 'rating' ? 4 : 3, object_id: r.id } });
    r.is_liked = d.liked;
    r.like_count = d.like_count;
  } catch {} finally { r._pending = false; }
}

async function loadTab() {
  tabLoading.value = true;
  try {
    if (tab.value === 'posts') {
      const d = await request(`/animals/${animal.value.id}/posts`, { silent: true });
      posts.value = d.list;
    } else if (tab.value === 'media') {
      const d = await request(`/animals/${animal.value.id}/media`, { silent: true });
      mediaList.value = [...d.list, ...d.cotag_list];
    } else {
      const d = await request(`/animals/${animal.value.id}/timeline`, { silent: true });
      timeline.value = d.list;
      tlPostCount.value = d.post_count;
      tlSightCount.value = d.sighting_count;
    }
  } catch {}
  tabLoading.value = false;
}
function onTabChange() { loadTab(); }

function previewCover() { showImagePreview([animal.value.cover_url]); }

// 视频播放弹窗（审计 P1-14：视频不再混入图片预览）
const videoVisible = ref(false);
const videoUrl = ref('');
function playVideo(m) { videoUrl.value = m.url; videoVisible.value = true; }
function previewMedia(i) {
  const m = mediaList.value[i];
  if (m.media_type === 2) { playVideo(m); return; }
  const images = mediaList.value.filter(x => x.media_type !== 2);
  const pos = images.findIndex(x => x.id === m.id);
  showImagePreview({ images: images.map(x => x.url), startPosition: Math.max(pos, 0) });
}

// 操作 pending 锁（审计 P2-15）：点赞/收藏/订阅/偶遇防连点
const likePending = ref(false), favPending = ref(false), followPending = ref(false), checkinPending = ref(false);
async function toggleLike() {
  if (needLogin() || likePending.value) return;
  likePending.value = true;
  try {
    const d = await request('/likes', { method: 'POST', body: { object_type: 2, object_id: animal.value.id } });
    animal.value.is_liked = d.liked;
    animal.value.like_count += d.liked ? 1 : -1;
  } catch {} finally { likePending.value = false; }
}
async function toggleFavorite() {
  if (needLogin() || favPending.value) return;
  favPending.value = true;
  try {
    const d = await request('/favorites', { method: 'POST', body: { object_type: 2, object_id: animal.value.id } });
    animal.value.is_favorited = d.favorited;
    animal.value.favorite_count += d.favorited ? 1 : -1;
    showToast(d.favorited ? '已收藏，可在「我的」查看' : '已取消收藏');
  } catch {} finally { favPending.value = false; }
}
async function toggleFollow() {
  if (needLogin() || followPending.value) return;
  followPending.value = true;
  try {
    const d = await request('/follows', { method: 'POST', body: { target_type: 2, target_id: animal.value.id } });
    animal.value.is_followed = d.followed;
    animal.value.follower_count += d.followed ? 1 : -1;
    showToast(d.followed ? '已订阅，它有新记录会通知你' : '已取消订阅');
  } catch {} finally { followPending.value = false; }
}

async function checkin() {
  if (needLogin() || checkinPending.value) return;
  try {
    await showConfirmDialog({ title: '偶遇了！', message: '偶遇它了吗？确认后将自动记录您的偶遇记录！' });
  } catch { return; }
  checkinPending.value = true;
  try {
    await request(`/animals/${animal.value.id}/sightings`, { method: 'POST', body: { type: 1 } });
    showToast('已记录你的偶遇，谢谢你更新它的动态');
    load();
    if (tab.value === 'timeline') loadTab();
  } catch {} finally { checkinPending.value = false; }
}

function openRating() {
  if (needLogin()) return;
  rateScore.value = animal.value.my_rating?.score ?? 4;
  rateContent.value = animal.value.my_rating?.content ?? '';
  ratingVisible.value = true;
}
async function submitRating() {
  rateSubmitting.value = true;
  try {
    const d = await request('/ratings', { method: 'POST', body: { animal_id: animal.value.id, score: rateScore.value, content: rateContent.value || null } });
    animal.value.rating_avg = d.rating_avg;
    animal.value.rating_count = d.rating_count;
    animal.value.my_rating = { score: rateScore.value, content: rateContent.value };
    ratingVisible.value = false;
    showToast('评分已提交');
    load();
    loadReviews();
  } catch {}
  rateSubmitting.value = false;
}

function onMoreSelect(a) {
  moreVisible.value = false;
  if (a.key === 'alias') { if (needLogin()) return; aliasName.value = ''; aliasVisible.value = true; }
  if (a.key === 'report') { if (needLogin()) return; reportVisible.value = true; }
  if (a.key === 'dup') { if (needLogin()) return; dupId.value = ''; dupVisible.value = true; }
  if (a.key === 'abuse') { if (needLogin()) return; abuseVisible.value = true; }
}

async function submitAlias(action) {
  if (action !== 'confirm') return true;
  if (!aliasName.value.trim()) { showToast('请输入别名'); return false; }
  try {
    const d = await request(`/animals/${animal.value.id}/names`, { method: 'POST', body: { name: aliasName.value.trim() } });
    showToast(d.merged ? '这个名字已有记录，已合并计数' : d.full ? '名字已达上限' : '别名已添加');
    load();
    return true;
  } catch { return false; }
}

async function submitDup(action) {
  if (action !== 'confirm') return true;
  if (!dupId.value || Number(dupId.value) === animal.value.id) { showToast('请输入有效的档案ID'); return false; }
  try {
    await request(`/animals/${animal.value.id}/merge-apply`, { method: 'POST', body: { duplicate_of: Number(dupId.value) } });
    showToast('已提交，运营核实后会合并');
    return true;
  } catch { return false; }
}

async function onReportSelect(a) {
  reportVisible.value = false;
  try {
    const d = await request(`/animals/${animal.value.id}/sightings`, { method: 'POST', body: { type: a.key } });
    showToast(d.need_review ? '已提交运营核实，感谢你守护它' : '上报成功，等待其他邻居确认');
    load();
  } catch {}
}

async function onAbuseSelect(a) {
  abuseVisible.value = false;
  try {
    await request('/reports', { method: 'POST', body: { object_type: 3, object_id: animal.value.id, reason_type: a.key } });
    showToast('举报已提交，我们会尽快处理');
  } catch {}
}

function goRecord() {
  if (needLogin()) return;
  router.push({ path: '/publish', query: { animal_id: animal.value.id, type: 1 } });
}

onMounted(async () => {
  // 深链/刷新后恢复登录用户（审计 P1-12），否则创建者判断失效
  if (store.token && !store.user) await fetchMe();
  const okLoad = await load();
  if (okLoad && animal.value) { loadTab(); loadReviews(); }
});
</script>

<style scoped>
.header { display: flex; gap: 12px; margin: 8px; padding: 12px; }
.cover { width: 108px; height: 108px; border-radius: 12px; object-fit: cover; flex-shrink: 0; cursor: pointer; }
.head-info { flex: 1; min-width: 0; }
.name-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.name { font-size: 20px; margin: 0; }
.cat-badge { font-size: 11px; color: var(--wn-primary-dark); background: var(--wn-primary-light); border-radius: 4px; padding: 2px 6px; }
.aliases { margin: 2px 0; }
.badges { margin: 6px 0; display: flex; gap: 4px; flex-wrap: wrap; }
.wn-tag.lc-2, .wn-tag.lc-3 { background: #F5EFE0; color: #A08A4F; }
.wn-tag.lc-4 { background: #E8F2E4; color: #5E8A4C; }
.wn-tag.lc-5 { background: #ECECEC; color: #666666; }
.wn-tag.tnr { background: #E4EEF2; color: #4F7A8A; }
.wn-tag.protect { background: #FDECEE; color: #E5484D; }
.loc { margin-bottom: 2px; }
.lifecycle-banner { margin: 8px; padding: 10px 14px; border-radius: 10px; font-size: 13px; display: flex; align-items: center; gap: 6px; }
.lifecycle-banner.memorial { background: #ECECEC; color: #6A6F60; }
.lifecycle-banner.adopted { background: #E8F2E4; color: #5E8A4C; }
.lifecycle-banner.left { background: #F5EFE0; color: #A08A4F; }
.lifecycle-banner.pending { background: #F5EFE0; color: #A08A4F; }
.traits { display: flex; gap: 8px; margin: 8px; }
.trait { flex: 1; padding: 10px 12px; }
.trait.alert { border: 1px solid #F2C4BE; }
.trait-head { display: flex; align-items: center; gap: 6px; font-size: 14px; margin-bottom: 4px; }
.trait p { margin: 0; }
.rating-block { margin: 8px; padding: 14px; }
.rating-head { display: flex; align-items: center; gap: 16px; }
.score-col { display: flex; flex-direction: column; align-items: center; gap: 3px; flex-shrink: 0; width: 92px; }
.score-num { font-size: 34px; line-height: 1.1; color: #1A1A1A; }
.rating-foot { display: flex; justify-content: space-between; align-items: center; margin-top: 12px; }
.low-sample { font-size: 11px; color: #A08A4F; background: #F5EFE0; border-radius: 6px; padding: 4px 8px; margin-top: 8px; display: inline-block; }
.dist { flex: 1; min-width: 0; }
.dist-row { display: flex; align-items: center; gap: 6px; margin-bottom: 3px; }
.dist-label { font-size: 11px; color: var(--wn-text-sub); width: 26px; flex-shrink: 0; }
.dist-bar { flex: 1; height: 7px; background: #EDEEE7; border-radius: 4px; overflow: hidden; }
.dist-fill { height: 100%; background: var(--wn-primary); border-radius: 4px; transition: width var(--wn-ease); }
.dist-pct { font-size: 11px; color: var(--wn-text-sub); width: 32px; text-align: right; flex-shrink: 0; }
.reviews { margin: 8px; padding: 12px 14px; }
.reviews-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; font-size: 14px; }
.write-btn { font-size: 13px; color: var(--wn-primary-dark); cursor: pointer; display: flex; align-items: center; gap: 4px; }
.review { padding: 10px 0; border-top: 1px solid #ECECEC; }
.review-head { display: flex; align-items: center; gap: 6px; }
.r-avatar { width: 22px; height: 22px; border-radius: 50%; object-fit: cover; font-size: 11px; flex-shrink: 0; }
.review-name { font-size: 12px; font-weight: 600; }
.r-like { margin-left: auto; font-size: 12px; color: var(--wn-text-sub); cursor: pointer; display: flex; align-items: center; gap: 3px; }
.r-like.on { color: var(--wn-primary-dark); }
.r-del { margin-left: auto; font-size: 11px; color: #999999; cursor: pointer; }
.r-del + .r-like { margin-left: 10px; }
.review-text { font-size: 13px; margin: 6px 0 0 28px; line-height: 1.6; word-break: break-word; }
.load-more { text-align: center; font-size: 12px; color: var(--wn-primary-dark); padding: 10px 0 2px; cursor: pointer; }
.actions { display: flex; margin: 8px; padding: 10px 4px; }
.action { flex: 1; display: flex; align-items: center; justify-content: center; gap: 4px; font-size: 13px; color: var(--wn-text-sub); cursor: pointer; }
.action.on { color: var(--wn-primary-dark); font-weight: 600; }
.action.primary { color: var(--wn-primary-dark); font-weight: 600; }
.media-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; padding: 8px; }
.media-item { position: relative; aspect-ratio: 1; cursor: pointer; border-radius: 6px; overflow: hidden; }
.media-item img { width: 100%; height: 100%; object-fit: cover; display: block; }
.cotag-badge { position: absolute; left: 4px; top: 4px; font-size: 10px; background: rgba(46,51,39,0.65); color: #fff; border-radius: 4px; padding: 1px 5px; }
.video-icon { position: absolute; right: 6px; bottom: 6px; color: #fff; font-size: 20px; }
.video-ph { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; background: #EDEEE7; }
.video-player { width: 100%; max-height: 70vh; display: block; background: #000; }
.state-wrap { padding: 24px 16px; }
.timeline { padding: 0 8px 12px; }
.tl-summary { padding: 8px 4px 4px; }
.tl-group { position: relative; }
.tl-day { position: sticky; top: 44px; z-index: 2; background: var(--wn-bg); font-size: 12px; font-weight: 500; color: var(--wn-text-sub); padding: 6px 4px; }
.tl-card { background: var(--wn-card); border-radius: 10px; padding: 8px 10px; margin-bottom: 6px; cursor: pointer; }
.tl-row1 { display: flex; align-items: center; gap: 6px; }
.tl-avatar { width: 20px; height: 20px; border-radius: 50%; object-fit: cover; font-size: 10px; flex-shrink: 0; }
.tl-name { font-size: 13px; font-weight: 500; }
.tl-badge { font-size: 10px; color: var(--wn-primary-dark); border: 1px solid var(--wn-primary); border-radius: 3px; padding: 0 4px; line-height: 15px; }
.tl-arrow { margin-left: auto; }
.tl-row2 { display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin-top: 3px; }
.tl-place { font-size: 11px; color: var(--wn-text-sub); }
.tl-time { font-size: 11px; color: #999999; flex-shrink: 0; }
.tl-line { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 10px; font-size: 12px; color: var(--wn-text-sub); }
.tl-line.burst { cursor: pointer; }
.tl-dot-sm { width: 6px; height: 6px; border-radius: 50%; background: #C9A86A; flex-shrink: 0; margin-left: 7px; }
.tl-line-txt { flex: 1; }
.tl-burst-txt { flex: 1; color: var(--wn-primary-dark); }
.bottom-cta { position: sticky; bottom: 0; padding: 10px 16px calc(10px + env(safe-area-inset-bottom)); background: linear-gradient(transparent, var(--wn-bg) 30%); }

.adopt-card { margin: 8px; padding: 12px 14px; cursor: pointer; }
.adopt-head { display: flex; align-items: center; gap: 6px; font-size: 14px; }
.adopt-head b { flex: 1; }
.adopt-head .wn-tag { margin: 0; }
.wn-tag.st-1 { background: var(--wn-primary-light); color: var(--wn-primary-dark); }
.wn-tag.st-2 { background: #F5EFE0; color: #A08A4F; }
.wn-tag.st-3 { background: #E8F2E4; color: #5E8A4C; }
.wn-tag.st-4 { background: #ECECEC; color: #666666; }
.wn-tag.audit { background: #F5EFE0; color: #A08A4F; }
.adopt-meta { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
.adopt-meta span:not(:last-child)::after { content: '·'; margin-left: 6px; color: #CCCCCC; }
.adopt-req { font-size: 13px; line-height: 1.6; margin-top: 6px; }
.adopt-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 8px; }
.adopt-publish-entry { margin: 8px; padding: 12px 14px; border-radius: 10px; background: var(--wn-primary-light); color: var(--wn-primary-dark); font-size: 13px; display: flex; align-items: center; gap: 6px; cursor: pointer; }
.adopt-publish-entry .van-icon:last-child { margin-left: auto; }
.rate-panel { padding: 20px 16px calc(20px + env(safe-area-inset-bottom)); display: flex; flex-direction: column; gap: 12px; }
.rate-row { display: flex; align-items: center; justify-content: center; gap: 16px; padding: 8px 4px; }
.rate-num { font-size: 18px; color: #0E5A3C; width: 56px; flex-shrink: 0; }
</style>