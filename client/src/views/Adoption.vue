<template>
  <div class="page-no-tab">
    <van-nav-bar title="领养专区" left-arrow @click-left="smartBack(router, '/forum')">
      <template #right>
        <span class="mine-link" @click="$router.push('/adoption/mine')">我的领养</span>
      </template>
    </van-nav-bar>

    <!-- 风控固定提示（PRD 4.9） -->
    <van-notice-bar left-icon="info-o" wrapable
      text="领养须知：不收费、不用于繁殖与转卖，建议签书面协议并接受回访。警惕收费领养与活体交易。" />

    <div class="filter-row">
      <span class="filter-chip" :class="{ on: !cityId }" @click="setCity(0)">全部城市</span>
      <span v-for="c in cities" :key="c.id" class="filter-chip" :class="{ on: cityId === c.id }" @click="setCity(c.id)">{{ c.name }}</span>
    </div>

    <van-list v-model:loading="loading" v-model:error="listError" :finished="finished"
      finished-text="没有更多了" error-text="加载失败，点击重试" @load="loadMore">
      <div class="adopt-list">
        <div v-for="a in list" :key="a.id" class="wn-card adopt-card" @click="$router.push(`/adoption/${a.id}`)">
          <img :src="a.animal.cover_url" class="a-cover" />
          <div class="a-body">
            <div class="a-name">
              {{ a.animal.primary_name }}
              <span class="wn-tag" :class="'st-' + a.status">{{ a.status_label }}</span>
            </div>
            <div class="a-meta wn-tip">
              <span v-if="a.city">{{ a.city.name }}</span>
              <span v-if="a.gender === 1">弟弟</span><span v-else-if="a.gender === 2">妹妹</span>
              <span v-if="a.age_range">{{ a.age_range }}</span>
              <span v-if="a.is_neutered === 1">已绝育</span>
              <span v-if="a.is_vaccinated === 1">已免疫</span>
            </div>
            <div v-if="a.requirement" class="a-req">{{ a.requirement }}</div>
            <div class="a-foot">
              <span class="wn-tip">{{ a.publisher?.nickname }} · {{ timeAgo(a.created_at) }}</span>
              <van-button v-if="a.status !== 3 && !a.is_mine" size="mini" round type="primary"
                :disabled="a.contact_state === 'pending'" @click.stop="contact(a)">
                {{ a.contact_state === 'pending' ? '待同意' : a.contact_state === 'chat' ? '私信Ta' : '联系Ta' }}
              </van-button>
            </div>
          </div>
        </div>
      </div>
      <div v-if="finished && !list.length && !listError" class="wn-empty">
        <van-icon name="like-o" size="40" style="color:#CCCCCC;" />
        <div style="margin-top:10px;">暂无待领养信息</div>
        <div class="wn-tip" style="margin-top:6px;">在动物档案页可为Ta发布领养信息</div>
      </div>
    </van-list>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { request } from '../api.js';
import { timeAgo } from '../store.js';
import { contactFlow } from '../contact.js';

const route = useRoute();
const router = useRouter();
const list = ref([]);
const loading = ref(false);
const finished = ref(false);
const listError = ref(false);
const offset = ref(0);
const cityId = ref(0);
// 城市字典化（审计 P1-24/P2-13）：来自站内城市数据，不再从结果聚合/硬编码
const cities = ref([]);

async function loadMore() {
  try {
    const d = await request(`/adoptions?city_id=${cityId.value}&offset=${offset.value}&limit=20`, { silent: true });
    list.value.push(...d.list);
    offset.value += d.list.length;
    finished.value = offset.value >= d.total;
    listError.value = false;
  } catch { listError.value = true; }
  loading.value = false;
}

function setCity(id) {
  cityId.value = id;
  list.value = [];
  offset.value = 0;
  finished.value = false;
  listError.value = false;
  loading.value = true;
  loadMore();
}

async function contact(a) {
  const before = a.contact_state;
  const sent = await contactFlow({
    scene: 1, objectId: a.id, publisherId: a.publisher.id,
    contactState: before, contact: a.contact, router, redirect: route.fullPath,
  });
  if (sent) a.contact_state = 'pending';
}

onMounted(async () => {
  try { cities.value = (await request('/locations/cities', { silent: true })).list; } catch { /* 城市筛选降级为仅「全部」 */ }
});
</script>

<style scoped>
.mine-link { font-size: 13px; color: var(--wn-primary-dark); }
.filter-row { display: flex; gap: 8px; padding: 10px 12px 2px; flex-wrap: wrap; }
.filter-chip { font-size: 12px; padding: 4px 12px; border-radius: 14px; background: #fff; color: var(--wn-text-sub); cursor: pointer; }
.filter-chip.on { background: var(--wn-primary); color: #fff; }

.adopt-list { padding: 10px; display: flex; flex-direction: column; gap: 10px; }
.adopt-card { display: flex; gap: 12px; padding: 12px; cursor: pointer; }
.a-cover { width: 88px; height: 88px; border-radius: 10px; object-fit: cover; flex-shrink: 0; }
.a-body { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.a-name { font-size: 15px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
.a-name .wn-tag { margin: 0; }
.wn-tag.st-1 { background: var(--wn-primary-light); color: var(--wn-primary-dark); }
.wn-tag.st-2 { background: #F5EFE0; color: #A08A4F; }
.wn-tag.st-3 { background: #E8F2E4; color: #5E8A4C; }
.a-meta { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
.a-meta span:not(:last-child)::after { content: '·'; margin-left: 6px; color: #CCCCCC; }
.a-req { font-size: 12px; color: var(--wn-text-sub); margin-top: 5px; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.a-foot { display: flex; align-items: center; justify-content: space-between; margin-top: auto; padding-top: 6px; }
</style>
