<template>
  <div class="page">
    <div class="topbar">
      <div class="search-box" @click="$router.push('/search')">
        <van-icon name="search" size="14" />搜索动物、帖子、用户
      </div>
      <div class="msg" @click="goMessages">
        <van-icon name="chat-o" size="22" />
      </div>
    </div>

    <!-- 横幅轮播：优先运营位；无运营位时回退用推荐流首图 3 张（模板内计算，不发新请求） -->
    <van-swipe v-if="banners.length || posts.some(p => p.cover)" class="banner-swipe" :autoplay="4000"
      :show-indicators="(banners.length ? banners.length : posts.filter(p => p.cover).length) > 1" indicator-color="#1FA67A">
      <van-swipe-item v-for="b in (banners.length ? banners : posts.filter(p => p.cover).slice(0, 3))" :key="b.id"
        @click="b.link_type != null ? onBanner(b) : $router.push('/post/' + b.id)">
        <div class="banner-item">
          <img v-if="b.image_url || b.cover" :src="b.image_url || b.cover" />
          <div class="banner-title">{{ b.title }}</div>
        </div>
      </van-swipe-item>
    </van-swipe>

    <van-tabs v-model:active="tab" sticky @change="onTabChange">
      <van-tab title="推荐" name="rec" />
      <van-tab v-if="loggedIn" title="关注" name="follow" />
    </van-tabs>

    <div v-if="tab === 'rec' && todayList.length" class="today">
      <div class="wn-section-title today-head">
        <span class="t-left">今日观察<span class="wn-tip">{{ cityName }} · 近期记录增长快</span></span>
        <span class="see-all" role="button" tabindex="0"
          @click="$router.push('/nearby')" @keydown.enter="$router.push('/nearby')">查看全部<van-icon name="arrow" size="12" /></span>
      </div>
      <div class="today-scroll">
        <div v-for="a in todayList" :key="a.id" class="today-item wn-card" @click="onToday(a)">
          <img :src="a.cover_url" />
          <div class="today-info">
            <div class="name">{{ a.primary_name }}</div>
            <div class="cnt">{{ a.recent_cnt > 0 ? `近7天 ${a.recent_cnt} 条记录` : '本周还没有人记录到它' }}</div>
            <div v-if="!a.recent_cnt" class="go">去遇见Ta补一条 ›</div>
          </div>
        </div>
      </div>
    </div>

    <van-pull-refresh v-model="refreshing" @refresh="onRefresh">
      <van-list v-model:loading="loading" :finished="finished" finished-text="没有更多了" @load="loadMore">
        <div class="waterfall">
          <div class="waterfall-col">
            <PostCard v-for="p in colA" :key="p.id" :post="p" />
          </div>
          <div class="waterfall-col">
            <PostCard v-for="p in colB" :key="p.id" :post="p" />
          </div>
        </div>
        <div v-if="finished && !posts.length" class="wn-empty">还没有内容，去遇见Ta发布第一条记录吧</div>
      </van-list>
    </van-pull-refresh>
  </div>
</template>

<script setup>
defineOptions({ name: 'Home' });
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { showToast } from 'vant';
import { request } from '../api.js';
import { store, fetchMe, isLoggedIn } from '../store.js';
import PostCard from '../components/PostCard.vue';

const router = useRouter();
const loggedIn = computed(() => isLoggedIn());
const tab = ref('rec');
const posts = ref([]);
const cursor = ref(0);
const loading = ref(false);
const finished = ref(false);
const refreshing = ref(false);
const todayList = ref([]);
const banners = ref([]);
const cityName = computed(() => store.location.city_name || '杭州市');

const colA = computed(() => posts.value.filter((_, i) => i % 2 === 0));
const colB = computed(() => posts.value.filter((_, i) => i % 2 === 1));

function goMessages() {
  // 登录回跳带 redirect（审计 P1-5），登录后直达消息页
  if (!isLoggedIn()) return router.push({ path: '/login', query: { redirect: '/messages' } });
  router.push('/messages');
}

// 今日观察：有记录进档案；0 条引导去发布
function onToday(a) {
  if (!a.recent_cnt) { router.push('/publish'); return; }
  router.push(`/animal/${a.id}`);
}

async function loadBanners() {
  try {
    const d = await request(`/banners?slot=1&city_id=${store.location.city_id || 0}`, { silent: true });
    banners.value = d.list;
  } catch {}
}

function onBanner(b) {
  if (b.link_type === 1) router.push(`/post/${b.link_value}`);
  else if (b.link_type === 2) router.push(`/animal/${b.link_value}`);
  else if (b.link_type === 3 && b.link_value) window.open(b.link_value, '_blank');
  else if (b.link_type === 4 && b.link_value) router.push(b.link_value);
}

async function loadToday() {
  try {
    const d = await request(`/feed/today?city_id=${store.location.city_id || ''}`, { silent: true });
    todayList.value = d.list;
  } catch {}
}

async function loadMore() {
  try {
    const path = tab.value === 'follow'
      ? `/feed/following?cursor=${cursor.value}&limit=10`
      : `/feed/recommend?cursor=${cursor.value}&limit=10&lng=${store.location.lng}&lat=${store.location.lat}`;
    const d = await request(path, { silent: true });
    posts.value.push(...d.list);
    cursor.value = d.next_cursor ?? cursor.value;
    finished.value = d.next_cursor == null;
  } catch { finished.value = true; }
  loading.value = false;
}

function onRefresh() {
  posts.value = [];
  cursor.value = 0;
  finished.value = false;
  refreshing.value = false;
  loadMore();
  loadToday();
}

function onTabChange() {
  posts.value = [];
  cursor.value = 0;
  finished.value = false;
  loading.value = true;
  loadMore();
}

onMounted(() => {
  if (store.token && !store.user) fetchMe();
  loadBanners();
  loadToday();
  loading.value = true;
  loadMore();
});
</script>

<style scoped>
.topbar { display: flex; align-items: center; gap: 12px; padding: 8px 16px; background: var(--wn-card); }
.search-box {
  flex: 1; display: flex; align-items: center; gap: 6px; height: 36px;
  background: var(--wn-card); border: 0.5px solid var(--wn-line); border-radius: 18px; padding: 0 16px;
  font-size: 13px; color: var(--wn-text-weak); cursor: pointer;
}
.msg { cursor: pointer; color: var(--wn-text); display: flex; align-items: center; justify-content: center; width: 44px; height: 36px; }
.banner-swipe { margin: 8px 16px; border-radius: var(--wn-radius); overflow: hidden; }
.banner-item { position: relative; height: 120px; cursor: pointer; background: linear-gradient(120deg, #1FA67A, #0E5A3C); }
.banner-item img { width: 100%; height: 120px; object-fit: cover; display: block; }
.banner-title {
  position: absolute; left: 0; right: 0; bottom: 0; padding: 20px 12px 8px;
  font-size: 14px; font-weight: 600; color: #fff;
  background: linear-gradient(transparent, rgba(0,0,0,.45));
}
/* 今日观察：左标题 + 右「查看全部」绿字小链 */
.today-head { padding-bottom: 4px; }
.today-head .t-left { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.see-all {
  flex-shrink: 0; display: inline-flex; align-items: center; gap: 1px;
  font-size: 12px; font-weight: 500; color: var(--wn-primary); cursor: pointer;
}
.see-all:active { opacity: .7; }
/* 今日观察：左图右文，64px 缩略图 + 名称/统计垂直排列 */
.today { background: var(--wn-card); margin: 8px 16px; border-radius: var(--wn-radius); padding-bottom: 12px; box-shadow: var(--wn-shadow-card); }
.today-scroll { display: flex; gap: 8px; overflow-x: auto; padding: 4px 12px; }
.today-item {
  flex-shrink: 0; display: flex; align-items: center; gap: 8px; width: 200px;
  padding: 8px; cursor: pointer; box-shadow: none; border: 0.5px solid var(--wn-line);
  transition: background-color var(--wn-ease);
}
.today-item:active { background: var(--wn-press); }
.today-item img { width: 64px; height: 64px; border-radius: var(--wn-radius-chip); object-fit: cover; display: block; flex-shrink: 0; }
.today-info { flex: 1; min-width: 0; }
.today-item .name { font-size: 15px; font-weight: 600; line-height: 1.35; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.today-item .cnt { font-size: 12px; color: var(--wn-text-weak); margin-top: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.today-item .go { font-size: 12px; color: var(--wn-primary); margin-top: 2px; }
</style>