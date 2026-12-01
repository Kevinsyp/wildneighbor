<template>
  <div class="page">
    <!-- 第一行：内容分类 tab（横向滚动）+ 右侧排序下拉（接已有 sort 逻辑：new/hot） -->
    <div class="forum-head">
      <van-tabs v-model:active="category" shrink class="cat-tabs" @change="onCategoryChange">
        <van-tab v-for="c in CATEGORIES" :key="c.key" :title="c.label" :name="c.key" />
      </van-tabs>
      <van-dropdown-menu class="sort-menu">
        <van-dropdown-item v-model="sort" :options="SORT_ACTIONS.map(a => ({ text: a.text, value: a.key }))" @change="reload" />
      </van-dropdown-menu>
    </div>

    <!-- 风控固定提示（PRD 4.9）：领养不收费不转卖；求助不承诺结果 -->
    <van-notice-bar v-if="category === 'adoption'" left-icon="info-o" wrapable
      text="领养须知：不收费、不用于繁殖与转卖，建议签书面协议并接受回访。警惕收费领养与活体交易。" />
    <div v-if="category === 'adoption'" class="adopt-entry" role="button" tabindex="0"
      @click="$router.push('/adoption')" @keydown.enter="$router.push('/adoption')">
      <van-icon name="like-o" /> 进入领养专区 · 结构化领养信息 <van-icon name="arrow" />
    </div>
    <!-- 审计 P2-10：领养相关 tab 聚合结构化领养（不再与帖子割裂） -->
    <div v-if="category === 'adoption' && adoptList.length" class="adopt-strip">
      <div v-for="a in adoptList" :key="a.id" class="adopt-mini wn-card" role="button" tabindex="0"
        @click="$router.push(`/adoption/${a.id}`)" @keydown.enter="$router.push(`/adoption/${a.id}`)">
        <img :src="a.animal.cover_url" :alt="a.animal.primary_name" />
        <div class="am-info">
          <div class="am-name">{{ a.animal.primary_name }}</div>
          <span class="wn-tag" :class="'st-' + a.status">{{ a.status_label }}</span>
        </div>
      </div>
    </div>
    <div v-if="category === 'help'" class="adopt-entry" @click="$router.push('/help')">
      <van-icon name="warning-o" /> 进入求助专区 · 待救助与机构名录 <van-icon name="arrow" />
    </div>
    <van-notice-bar v-if="category === 'help'" left-icon="info-o" wrapable
      text="求助信息请同步联系本地救助组织或属地管理部门，平台不承诺救助结果。" />

    <van-pull-refresh v-model="refreshing" @refresh="onRefresh">
      <van-list v-model:loading="loading" :finished="finished" finished-text="没有更多了" @load="loadMore">
        <div class="waterfall">
          <div class="waterfall-col"><PostCard v-for="p in colA" :key="p.id" :post="p" /></div>
          <div class="waterfall-col"><PostCard v-for="p in colB" :key="p.id" :post="p" /></div>
        </div>
        <div v-if="finished && !posts.length" class="wn-empty">{{ emptyText }}</div>
      </van-list>
    </van-pull-refresh>
  </div>
</template>

<script setup>
defineOptions({ name: 'Forum' });
import { ref, computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { request } from '../api.js';
import PostCard from '../components/PostCard.vue';

const route = useRoute();
const router = useRouter();

// 分类由运营维护（PRD 4.6）：只放内容分类；最新/热门是排序维度，独立 chip 切换
const CATEGORIES = [
  { key: 'all', label: '全部' },
  { key: 'science', label: '科普' },
  { key: 'help', label: '求助' },
  { key: 'adoption', label: '领养相关' },
];
const SORT_ACTIONS = [
  { text: '最新', key: 'new' },
  { text: '热门', key: 'hot' },
];
const EMPTY = {
  all: '还没有公开内容，去遇见Ta发布第一条吧',
  science: '还没有科普内容，欢迎分享你的观察经验',
  help: '还没有求助信息',
  adoption: '还没有领养相关内容',
};

// 分类/排序落 URL（审计 P2-10）：返回/刷新/分享不丢状态
const category = ref(CATEGORIES.some(c => c.key === route.query.category) ? route.query.category : 'all');
const sort = ref(route.query.sort === 'hot' ? 'hot' : 'new');
const sortVisible = ref(false);
const posts = ref([]);
const cursor = ref(0);
const loading = ref(false);
const finished = ref(false);
const refreshing = ref(false);
let loadSeq = 0; // 竞态代次：过期响应丢弃

const colA = computed(() => posts.value.filter((_, i) => i % 2 === 0));
const colB = computed(() => posts.value.filter((_, i) => i % 2 === 1));
const emptyText = computed(() => EMPTY[category.value]);

// 领养 tab 顶部聚合最新结构化领养（P2-10）
const adoptList = ref([]);
async function loadAdoptStrip() {
  try {
    const d = await request('/adoptions?city_id=0&offset=0&limit=6', { silent: true });
    adoptList.value = (d.list || []).filter(a => a.status !== 4).slice(0, 6);
  } catch { adoptList.value = []; }
}
if (category.value === 'adoption') loadAdoptStrip();

async function loadMore() {
  const seq = ++loadSeq;
  const cat = category.value, st = sort.value, cur = cursor.value;
  try {
    const d = await request(`/forum/posts?category=${cat}&sort=${st}&cursor=${cur}&limit=10`, { silent: true });
    if (seq !== loadSeq) return; // 过期响应丢弃，避免串数据
    posts.value.push(...d.list);
    cursor.value = d.next_cursor ?? cursor.value;
    finished.value = d.next_cursor == null;
  } catch { if (seq === loadSeq) finished.value = true; }
  if (seq === loadSeq) loading.value = false;
}

function reset() {
  posts.value = [];
  cursor.value = 0;
  finished.value = false;
}
function syncQuery() {
  const q = {};
  if (category.value !== 'all') q.category = category.value;
  if (sort.value !== 'new') q.sort = sort.value;
  router.replace({ query: q });
}
function reload() {
  reset();
  syncQuery();
  loading.value = true;
  loadMore();
}
function onRefresh() {
  reset();
  refreshing.value = false;
  loading.value = true;
  loadMore();
}
function onCategoryChange() {
  reload();
  if (category.value === 'adoption') loadAdoptStrip();
}
function onSortSelect(a) {
  sort.value = a.key;
  sortVisible.value = false;
  reload();
}
</script>

<style scoped>
.forum-head { display: flex; align-items: center; background: var(--wn-card); position: sticky; top: 0; z-index: 20; }
.cat-tabs { flex: 1; min-width: 0; }
.cat-tabs :deep(.van-tabs__wrap) { height: 44px; }
.sort-menu { flex-shrink: 0; --van-dropdown-menu-height: 44px; --van-dropdown-menu-box-shadow: none; --van-dropdown-menu-background: var(--wn-card); height: 44px; margin: 0 12px 0 4px; background: var(--wn-card); }
.sort-menu :deep(.van-dropdown-menu__title) {
  font-size: 13px; color: var(--wn-text-sub); padding: 0 6px;
  display: inline-flex; align-items: center;
}
.sort-menu :deep(.van-dropdown-menu__title::after) { border-color: var(--wn-text-weak); margin-left: 2px; }
.sort-menu :deep(.van-dropdown-menu__title--active) { color: var(--wn-primary); }
.adopt-entry {
  margin: 8px 16px 0; padding: 12px 16px; border-radius: var(--wn-radius);
  background: var(--wn-primary-light); color: var(--wn-primary-dark);
  font-size: 13px; display: flex; align-items: center; gap: 6px; cursor: pointer;
  transition: background-color var(--wn-ease);
}
.adopt-entry:active { background: var(--wn-press); }
.adopt-entry .van-icon:last-child { margin-left: auto; }
/* 领养聚合横条：横向滚动小卡 */
.adopt-strip { display: flex; gap: 8px; overflow-x: auto; padding: 8px 16px 0; -webkit-overflow-scrolling: touch; }
.adopt-mini { display: flex; align-items: center; gap: 8px; padding: 8px 10px; flex-shrink: 0; cursor: pointer; }
.adopt-mini img { width: 40px; height: 40px; border-radius: 8px; object-fit: cover; }
.am-info { display: flex; flex-direction: column; gap: 3px; }
.am-name { font-size: 13px; font-weight: 500; max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.am-info .wn-tag { margin: 0; font-size: 11px; }
.wn-tag.st-1 { background: var(--wn-primary-light); color: var(--wn-primary-dark); }
.wn-tag.st-2 { background: #F5EFE0; color: #A08A4F; }
.wn-tag.st-3 { background: #E8F2E4; color: #5E8A4C; }
</style>
