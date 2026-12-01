<template>
  <div class="page-no-tab">
    <van-search v-model="keyword" shape="round" show-action placeholder="搜索动物、帖子、用户、标签"
      @search="doSearch" @clear="onClear" autofocus>
      <template #left>
        <!-- 审计 P2-9：结果页可返回 -->
        <van-icon v-if="searched" name="arrow-left" class="s-back" @click="backToSuggest" />
      </template>
      <template #action>
        <span class="s-action" @click="keyword ? doSearch() : smartBack(router, '/')">{{ keyword ? '搜索' : '取消' }}</span>
      </template>
    </van-search>

    <!-- 未搜索：建议词（PRD 4.10 历史/热门/附近热门动物） -->
    <div v-if="!searched" class="suggest">
      <div v-if="suggest.history.length" class="s-block">
        <div class="s-head">历史搜索<van-icon name="delete-o" size="14" @click="clearHistory" /></div>
        <div class="chips">
          <span v-for="h in suggest.history" :key="h" class="chip" @click="pick(h)">{{ h }}</span>
        </div>
      </div>
      <div v-if="suggest.hot_tags.length" class="s-block">
        <div class="s-head">热门搜索</div>
        <div class="chips">
          <span v-for="t in suggest.hot_tags" :key="t" class="chip hot" @click="pick(t)">{{ t }}</span>
        </div>
      </div>
      <div v-if="suggest.hot_animals.length" class="s-block">
        <div class="s-head">近期活跃的动物</div>
        <div class="chips">
          <span v-for="a in suggest.hot_animals" :key="a.id" class="chip" @click="$router.push(`/animal/${a.id}`)">{{ a.primary_name }}</span>
        </div>
      </div>
    </div>

    <!-- 已搜索：四类结果切换（审计 P2-9：真实 total 计数 + 分类分页） -->
    <template v-else>
      <van-tabs v-model:active="tab" sticky>
        <van-tab v-for="t in TABS" :key="t.key" :name="t.key"
          :title="`${t.label} ${totals[t.key] || 0}`" />
      </van-tabs>

      <LoadError v-if="loadErr" @retry="reloadTab" />
      <van-list v-else v-model:loading="loading" :finished="finished" finished-text="" @load="loadMore">
        <!-- 帖子 -->
        <div v-if="tab === 'posts'" class="waterfall">
          <div class="waterfall-col"><PostCard v-for="p in colA" :key="p.id" :post="p" /></div>
          <div class="waterfall-col"><PostCard v-for="p in colB" :key="p.id" :post="p" /></div>
        </div>

        <!-- 档案 -->
        <div v-else-if="tab === 'animals'" class="list">
          <div v-for="a in result.animals" :key="a.id" class="a-row wn-card" role="button" tabindex="0"
            @click="$router.push(`/animal/${a.id}`)" @keydown.enter="$router.push(`/animal/${a.id}`)">
            <img :src="a.cover_url" class="a-cover" :alt="a.primary_name" />
            <div class="a-info">
              <div class="a-name">{{ a.primary_name }}<span class="wn-tag">{{ CATEGORY_LABEL[a.category] }}</span></div>
              <div class="wn-tip a-score-line">
                <RatingDots :value="Number(a.rating_avg) || 0" />
                {{ fmtScore(a.rating_avg) }} · {{ a.rating_count }}人评分 · {{ a.post_count }}条记录
              </div>
              <div class="wn-tip">最近记录 {{ timeAgo(a.last_record_at) }}</div>
            </div>
            <van-icon name="arrow" color="#999999" />
          </div>
        </div>

        <!-- 用户 -->
        <div v-else-if="tab === 'users'" class="list">
          <div v-for="u in result.users" :key="u.id" class="a-row wn-card" role="button" tabindex="0"
            @click="$router.push(`/user/${u.id}`)" @keydown.enter="$router.push(`/user/${u.id}`)">
            <img v-if="u.avatar_url" :src="u.avatar_url" class="u-avatar" :alt="`${u.nickname}的头像`" />
            <span v-else class="avatar-fallback u-avatar">{{ u.nickname[0] }}</span>
            <div class="a-info">
              <div class="a-name">{{ u.nickname }}</div>
              <div class="wn-tip">{{ u.signature || '这位邻居很低调' }}</div>
            </div>
          </div>
        </div>

        <!-- 标签 -->
        <div v-else class="list">
          <div v-for="t in result.tags" :key="t.id" class="a-row wn-card" role="button" tabindex="0"
            @click="openTag(t.name)" @keydown.enter="openTag(t.name)">
            <span class="tag-icon">#</span>
            <div class="a-info">
              <div class="a-name">{{ t.name }}</div>
              <div class="wn-tip">{{ t.use_count }} 次使用</div>
            </div>
            <van-icon name="arrow" color="#999999" />
          </div>
        </div>

        <div v-if="finished && !currentList.length && !loadErr" class="wn-empty">没有找到「{{ lastQuery }}」相关的{{ currentLabel }}</div>
        <div v-else-if="finished && currentList.length" class="wn-tip s-end">共 {{ totals[tab] }} 条结果</div>
      </van-list>
    </template>

    <!-- 标签下的帖子 -->
    <van-popup v-model:show="tagVisible" position="bottom" round :style="{ height: '80%' }">
      <div class="tag-panel">
        <div class="tag-head"><b>#{{ tagName }}</b><van-icon name="cross" @click="tagVisible = false" /></div>
        <van-list v-model:loading="tagLoading" :finished="tagFinished" finished-text="没有更多了" @load="loadTagPosts">
          <div class="waterfall">
            <div class="waterfall-col"><PostCard v-for="p in tagColA" :key="p.id" :post="p" /></div>
            <div class="waterfall-col"><PostCard v-for="p in tagColB" :key="p.id" :post="p" /></div>
          </div>
          <div v-if="tagFinished && !tagPosts.length" class="wn-empty">该标签下还没有公开内容</div>
        </van-list>
      </div>
    </van-popup>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { showToast } from 'vant';
import { smartBack } from '../nav.js';
import { request } from '../api.js';
import { isLoggedIn, timeAgo, CATEGORY_LABEL } from '../store.js';
import PostCard from '../components/PostCard.vue';
import RatingDots from '../components/RatingDots.vue';
import LoadError from '../components/LoadError.vue';

const fmtScore = (v) => (v == null || isNaN(Number(v)) ? '—' : Number(v).toFixed(1));

const route = useRoute();
const router = useRouter();

const TABS = [
  { key: 'posts', label: '帖子' },
  { key: 'animals', label: '档案' },
  { key: 'users', label: '用户' },
  { key: 'tags', label: '标签' },
];
const PAGE = 20;
const EMPTY_RESULT = { posts: [], animals: [], users: [], tags: [] };

const keyword = ref('');
const lastQuery = ref('');
const searched = ref(false);
const tab = ref('posts');
const result = ref({ ...EMPTY_RESULT });
const totals = ref({ posts: 0, animals: 0, users: 0, tags: 0 });
const offsets = ref({ posts: 0, animals: 0, users: 0, tags: 0 });
const loading = ref(false);
const finished = ref(false);
const loadErr = ref(false);
const suggest = ref({ history: [], hot_tags: [], hot_animals: [] });

// 并发代次：切词/清空后丢弃过期响应
let seq = 0;

const tagVisible = ref(false);
const tagName = ref('');
const tagPosts = ref([]);
const tagCursor = ref(0);
const tagLoading = ref(false);
const tagFinished = ref(false);

const currentList = computed(() => result.value[tab.value] || []);
const currentLabel = computed(() => TABS.find(t => t.key === tab.value).label);
const colA = computed(() => (result.value.posts || []).filter((_, i) => i % 2 === 0));
const colB = computed(() => (result.value.posts || []).filter((_, i) => i % 2 === 1));
const tagColA = computed(() => tagPosts.value.filter((_, i) => i % 2 === 0));
const tagColB = computed(() => tagPosts.value.filter((_, i) => i % 2 === 1));

async function loadSuggest() {
  try { suggest.value = await request('/search/suggest', { silent: true }); } catch {}
}

// 关键词/分类落 URL（审计 P2-9）：刷新/回退可还原结果页
function syncUrl() {
  router.replace({ path: '/search', query: { q: lastQuery.value, tab: tab.value } });
}

async function doSearch() {
  const q = keyword.value.trim();
  if (!q) { showToast('请输入搜索内容'); return; }
  const my = ++seq;
  loading.value = true; loadErr.value = false;
  try {
    const d = await request(`/search?q=${encodeURIComponent(q)}`);
    if (my !== seq) return;
    result.value = { ...EMPTY_RESULT, posts: d.posts || [], animals: d.animals || [], users: d.users || [], tags: d.tags || [] };
    totals.value = d.totals || { posts: 0, animals: 0, users: 0, tags: 0 };
    offsets.value = Object.fromEntries(TABS.map(t => [t.key, (d[t.key] || []).length]));
    lastQuery.value = q;
    searched.value = true;
    tab.value = TABS.find(t => result.value[t.key]?.length)?.key || 'posts';
    finished.value = offsets.value[tab.value] >= totals.value[tab.value];
    syncUrl();
    loadSuggest();
  } catch {
    if (my === seq) { loadErr.value = true; searched.value = true; lastQuery.value = q; }
  }
  if (my === seq) loading.value = false;
}

// 分类分页加载（每类独立 offset）
async function loadMore() {
  if (!searched.value) { loading.value = false; return; }
  const t = tab.value;
  if (offsets.value[t] >= totals.value[t]) { finished.value = true; loading.value = false; return; }
  const my = seq;
  try {
    const d = await request(`/search?q=${encodeURIComponent(lastQuery.value)}&type=${t}&offset=${offsets.value[t]}&limit=${PAGE}`, { silent: true });
    if (my !== seq || t !== tab.value) return;
    const list = d[t] || [];
    result.value[t] = [...result.value[t], ...list];
    offsets.value[t] += list.length;
    if (d.totals) totals.value[t] = d.totals[t];
    finished.value = offsets.value[t] >= totals.value[t] || !list.length;
    loadErr.value = false;
  } catch {
    if (my === seq) loadErr.value = true;
    finished.value = true;
  }
  loading.value = false;
}

function reloadTab() {
  loadErr.value = false;
  finished.value = false;
  loading.value = true;
  loadMore();
}

// 切 tab：重置 finished，未加载完的类由 van-list 触发 loadMore
watch(tab, (t) => {
  loadErr.value = false;
  finished.value = offsets.value[t] >= totals.value[t];
  if (searched.value) syncUrl();
});

function backToSuggest() {
  seq++;
  searched.value = false;
  keyword.value = '';
  result.value = { ...EMPTY_RESULT };
  router.replace({ path: '/search' });
  loadSuggest();
}

const pick = (w) => { keyword.value = w; doSearch(); };
function onClear() {
  seq++;
  searched.value = false;
  result.value = { ...EMPTY_RESULT };
  router.replace({ path: '/search' });
  loadSuggest();
}
async function clearHistory() {
  if (!isLoggedIn()) return;
  try {
    await request('/search/history', { method: 'DELETE' });
    suggest.value.history = [];
    showToast('已清空搜索历史');
  } catch {}
}

function openTag(name) {
  tagName.value = name;
  tagPosts.value = [];
  tagCursor.value = 0;
  tagFinished.value = false;
  tagVisible.value = true;
}
async function loadTagPosts() {
  try {
    const d = await request(`/tags/${encodeURIComponent(tagName.value)}/posts?cursor=${tagCursor.value}&limit=10`, { silent: true });
    tagPosts.value.push(...d.list);
    tagCursor.value = d.next_cursor ?? tagCursor.value;
    tagFinished.value = d.next_cursor == null;
  } catch { tagFinished.value = true; }
  tagLoading.value = false;
}

// 从 URL 还原搜索状态（刷新/前进后退）
onMounted(() => {
  const q = (route.query.q || '').trim();
  if (q) {
    keyword.value = q;
    const t = TABS.some(x => x.key === route.query.tab) ? route.query.tab : null;
    doSearch().then(() => { if (t && searched.value && !loadErr.value) tab.value = t; });
  } else {
    loadSuggest();
  }
});
</script>

<style scoped>
.s-action { font-size: 14px; color: var(--wn-primary-dark); cursor: pointer; }
.s-back { font-size: 18px; color: var(--wn-text-sub); padding: 4px 8px 4px 0; cursor: pointer; }
.suggest { padding: 4px 12px; }
.s-block { margin-bottom: 16px; }
.s-head { display: flex; justify-content: space-between; align-items: center; font-size: 13px; font-weight: 500; color: var(--wn-text-sub); padding: 8px 0; }
.s-head .van-icon { cursor: pointer; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip { font-size: 13px; background: var(--wn-card); border-radius: 16px; padding: 6px 14px; cursor: pointer; color: var(--wn-text); }
.chip.hot { background: var(--wn-primary-light); color: var(--wn-primary-dark); }
.list { padding: 8px; }
.a-row { display: flex; align-items: center; gap: 10px; padding: 10px 12px; margin-bottom: 8px; cursor: pointer; }
.a-cover { width: 52px; height: 52px; border-radius: 10px; object-fit: cover; flex-shrink: 0; }
.u-avatar { width: 44px; height: 44px; border-radius: 50%; object-fit: cover; font-size: 16px; flex-shrink: 0; }
.a-info { flex: 1; min-width: 0; }
.a-name { font-size: 15px; font-weight: 500; margin-bottom: 3px; display: flex; align-items: center; gap: 6px; }
.a-info .wn-tip { display: flex; align-items: center; gap: 4px; }
.s-end { text-align: center; padding: 12px 0 20px; }
.tag-icon { width: 44px; height: 44px; border-radius: 10px; background: var(--wn-primary-light); color: var(--wn-primary-dark); font-size: 22px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.tag-panel { height: 100%; display: flex; flex-direction: column; }
.tag-head { display: flex; justify-content: space-between; align-items: center; padding: 14px 16px; font-size: 16px; border-bottom: 1px solid var(--wn-line); }
.tag-head .van-icon { cursor: pointer; color: var(--wn-text-sub); padding: 6px; }
.tag-panel :deep(.van-list) { flex: 1; overflow-y: auto; }
</style>
