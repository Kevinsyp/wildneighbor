<template>
  <div class="nearby-page">
    <!-- 顶部：城市切换 + 视图切换 -->
    <div class="topbar">
      <div class="city" @click="cityPickerVisible = true">
        <van-icon name="location" size="13" class="pin" />
        <span class="city-text">{{ store.location.city_name || '选择城市' }}{{ store.location.district_name ? ' · ' + store.location.district_name : '' }}</span>
        <van-icon name="arrow-down" size="10" />
      </div>
      <div class="locate-btn" :class="{ busy: locating }" @click="useMyLocation">
        <van-icon name="location" size="13" class="pin-dark" />{{ locating ? '定位中' : '定位' }}
      </div>
      <div class="view-toggle">
        <span :class="{ on: view === 'map' }" @click="view = 'map'">地图</span>
        <span :class="{ on: view === 'list' }" @click="view = 'list'">列表</span>
      </div>
    </div>

    <!-- 筛选收敛：距离 / 物种 两个筛选 + 历史点位开关（时间维度并入历史点位开关） -->
    <div class="filters">
      <div class="filter-chip" :class="{ active: radius !== 0 }" @click="radiusPickerVisible = true">
        距离 · {{ radiusLabel }}<van-icon name="arrow-down" size="9" />
      </div>
      <div class="filter-chip" :class="{ active: cats.length > 0 && cats.length < 5 }" @click="catPickerVisible = true">
        物种 · {{ catLabel }}<van-icon name="arrow-down" size="9" />
      </div>
      <div class="filter-chip stale-toggle" :class="{ active: includeStale }" @click="includeStale = !includeStale">
        历史点位<span class="mini-toggle" :class="{ on: includeStale }"></span>
      </div>
    </div>

    <!-- 地图视图 -->
    <div v-show="view === 'map'" class="map-area">
      <MapView :points="points" :center="mapCenter" :selected-id="selectedId"
        @select="onSelect" @recenter="useMyLocation" />
      <div v-if="loading" class="map-loading"><van-loading size="20" color="#1FA67A" /></div>
      <!-- 点击 marker 弹底部预览卡：80px 图 + 名称/距离 + 查看档案按钮 -->
      <transition name="bubble">
        <div v-if="selected" class="preview-card wn-card">
          <div class="pv-head">
            <img :src="selected.cover_url" />
            <div class="info">
              <div class="name">
                {{ selected.primary_name }}
                <span class="cat-badge">{{ CATEGORY_LABEL[selected.category] }}</span>
                <span v-if="selected.degraded" class="wn-tag">大致位置</span>
              </div>
              <div class="wn-tip">{{ TEMPER_LABEL[selected.dominant_temper] }} · {{ freshnessText(selected) }}</div>
              <div class="wn-tip pv-dist">
                <template v-if="selected.distance != null">距你 {{ distText(selected.distance) }} · </template>{{ selected.post_count }} 条记录
              </div>
            </div>
            <van-icon name="cross" class="pv-close" @click="selectedId = null" />
          </div>
          <van-button type="primary" block round class="pv-btn" @click="$router.push(`/animal/${selected.id}`)">查看档案</van-button>
        </div>
      </transition>
      <div v-if="!loading && !points.length" class="map-empty wn-card">
        附近暂时没有点位<br /><span class="wn-tip">试试放大范围，或去「遇见Ta」记录第一只</span>
      </div>
    </div>

    <!-- 列表视图（与地图共享筛选与数据源，按距离排序） -->
    <div v-if="view === 'list'" class="list-area">
      <div class="list-count wn-tip">共 {{ points.length }} 个点位</div>
      <div v-for="p in points" :key="p.id" class="list-item wn-card" @click="$router.push(`/animal/${p.id}`)">
        <img :src="p.cover_url" />
        <div class="info">
          <div class="name">
            {{ p.primary_name }}
            <span class="cat-badge">{{ CATEGORY_LABEL[p.category] }}</span>
            <span v-if="p.freshness === 'stale'" class="wn-tag stale">历史点位</span>
            <span v-if="p.degraded" class="wn-tag">大致位置</span>
          </div>
          <div class="wn-tip">{{ TEMPER_LABEL[p.dominant_temper] }} · {{ freshnessText(p) }}</div>
          <div class="wn-tip">{{ p.post_count }} 条记录 · 均分 {{ p.rating_avg || '—' }}</div>
        </div>
        <div class="dist">{{ p.distance != null ? distText(p.distance) : '' }}</div>
      </div>
      <div v-if="!loading && !points.length" class="wn-empty">当前筛选下没有点位，试试放宽条件</div>
    </div>

    <!-- 距离选择 -->
    <van-popup v-model:show="radiusPickerVisible" position="bottom" round>
      <div class="picker-title">距离范围</div>
      <van-cell v-for="r in RADIUS_OPTIONS" :key="r.value" :title="r.label" clickable
        :class="{ picked: radius === r.value }" @click="radius = r.value; radiusPickerVisible = false" />
    </van-popup>

    <!-- 类别多选 -->
    <van-popup v-model:show="catPickerVisible" position="bottom" round>
      <div class="picker-title">类别（可多选）</div>
      <div class="cat-grid">
        <div v-for="(label, key) in CATEGORY_LABEL" :key="key" class="cat-option"
          :class="{ on: cats.includes(Number(key)) }" @click="toggleCat(Number(key))">
          {{ label }}
        </div>
      </div>
      <div class="picker-actions">
        <van-button size="small" plain @click="cats = []">全部</van-button>
        <van-button size="small" type="primary" @click="catPickerVisible = false">确定</van-button>
      </div>
    </van-popup>

    <!-- 城市选择：省 → 市 → 区县 三级层次（全国行政区划） -->
    <van-popup v-model:show="cityPickerVisible" position="bottom" round :style="{ height: '72%' }">
      <div class="picker-head">
        <b>选择城市</b>
        <van-icon name="cross" @click="cityPickerVisible = false" />
      </div>
      <van-search v-model="cityQuery" placeholder="搜索省 / 市 / 区县，如：大同" @search="searchCity" @clear="cityResults = []" />
      <!-- 面包屑 -->
      <div class="crumbs">
        <span :class="{ on: !crumbProvince }" @click="backToProvinces">全国</span>
        <template v-if="crumbProvince">
          <van-icon name="arrow" size="10" />
          <span :class="{ on: !crumbCity }" @click="backToCities">{{ crumbProvince.name }}</span>
        </template>
        <template v-if="crumbCity">
          <van-icon name="arrow" size="10" />
          <span class="on">{{ crumbCity.name }}</span>
        </template>
      </div>
      <div class="city-list">
        <van-cell :title="locating ? '定位中…' : '使用当前位置'" icon="aim" clickable @click="locateAndClose" />
        <!-- 搜索结果 -->
        <template v-if="cityQuery.trim() && citySearched">
          <van-cell v-for="r in cityResults" :key="r.id" :title="r.name" :label="r.label" clickable
            @click="pickSearchResult(r)" />
          <div v-if="!cityResults.length" class="wn-empty" style="padding:20px 0;">未找到「{{ cityQuery }}」</div>
        </template>
        <!-- 省级列表 -->
        <template v-else-if="!crumbProvince">
          <van-cell v-for="p in provinces" :key="p.id" :title="p.name" is-link clickable @click="enterProvince(p)" />
        </template>
        <!-- 市级列表（直辖市下直接是区县，选中即定位） -->
        <template v-else-if="!crumbCity">
          <van-cell v-for="c in cityChildren" :key="c.id" :title="c.name"
            :is-link="c.level === 2" clickable
            :class="{ picked: store.location.city_id === c.id }"
            @click="c.level === 2 ? enterCity(c) : pickDistrictAsCity(c)" />
        </template>
        <!-- 区县列表：选中后以区县中心定位，城市上下文仍为所属市 -->
        <template v-else>
          <van-cell :title="`全市（${crumbCity.name}）`" clickable
            :class="{ picked: store.location.city_id === crumbCity.id && !store.location.district_id }"
            @click="pickCity(crumbCity)" />
          <van-cell v-for="d in districtChildren" :key="d.id" :title="d.name" clickable
            :class="{ picked: store.location.district_id === d.id }"
            @click="pickDistrict(d)" />
        </template>
      </div>
    </van-popup>
  </div>
</template>

<script setup>
defineOptions({ name: 'Nearby' });
import { ref, computed, watch, onMounted } from 'vue';
import { showToast } from 'vant';
import { request } from '../api.js';
import { store, setLocation, CATEGORY_LABEL, TEMPER_LABEL } from '../store.js';
import { getCurrentPosition } from '../geo.js';
import MapView from '../components/MapView.vue';

const RADIUS_OPTIONS = [
  { value: 500, label: '500米' },
  { value: 1000, label: '1公里' },
  { value: 3000, label: '3公里' },
  { value: 0, label: '全城' },
];
const view = ref('map');
const radius = ref(0);
const cats = ref([]);
const includeStale = ref(false);
const points = ref([]);
const loading = ref(false);
const selectedId = ref(null);
const provinces = ref([]);
const cityChildren = ref([]);
const districtChildren = ref([]);
const crumbProvince = ref(null);
const crumbCity = ref(null);
const cityQuery = ref('');
const cityResults = ref([]);
const citySearched = ref(false);
const radiusPickerVisible = ref(false);
const catPickerVisible = ref(false);
const cityPickerVisible = ref(false);

const mapCenter = computed(() => ({ lng: store.location.lng, lat: store.location.lat }));
const selected = computed(() => points.value.find(p => p.id === selectedId.value) || null);
const radiusLabel = computed(() => RADIUS_OPTIONS.find(r => r.value === radius.value)?.label || '全城');
const catLabel = computed(() => {
  if (!cats.value.length || cats.value.length === 5) return '全部';
  return cats.value.map(c => CATEGORY_LABEL[c]).join('·');
});

const distText = (m) => (m < 1000 ? `${m}米` : `${(m / 1000).toFixed(1)}公里`);
function freshnessText(p) {
  if (p.freshness === 'fresh') return '近期活跃';
  if (p.freshness === 'normal') return `${p.last_record_days}天前记录`;
  return `${p.last_record_days}天前记录 · 陈旧`;
}

function toggleCat(c) {
  const i = cats.value.indexOf(c);
  if (i >= 0) cats.value.splice(i, 1);
  else cats.value.push(c);
}

let pointSeq = 0; // 筛选并发代次（审计 P2-11）：过期响应丢弃
async function loadPoints() {
  const seq = ++pointSeq;
  loading.value = true;
  selectedId.value = null;
  try {
    const params = new URLSearchParams({
      lng: store.location.lng, lat: store.location.lat,
      radius: radius.value, time: 'all',
      include_stale: includeStale.value ? '1' : '0',
      city_id: store.location.city_id || '',
      district_id: store.location.district_id || '',
    });
    if (cats.value.length && cats.value.length < 5) params.set('categories', cats.value.join(','));
    const d = await request(`/map/animals?${params}`, { silent: true });
    if (seq !== pointSeq) return;
    points.value = d.list;
  } catch { if (seq === pointSeq) points.value = []; }
  if (seq === pointSeq) loading.value = false;
}

function onSelect(id) { selectedId.value = id; }

async function loadProvinces() {
  try {
    const d = await request('/locations/children', { silent: true });
    provinces.value = d.list;
  } catch {}
}

async function enterProvince(p) {
  crumbProvince.value = p;
  crumbCity.value = null;
  const d = await request(`/locations/children?parent_id=${p.id}`, { silent: true });
  cityChildren.value = d.list;
}

async function enterCity(c) {
  crumbCity.value = c;
  const d = await request(`/locations/children?parent_id=${c.id}`, { silent: true });
  districtChildren.value = d.list;
}

function backToProvinces() { crumbProvince.value = null; crumbCity.value = null; }
function backToCities() { crumbCity.value = null; }

function pickCity(c) {
  setLocation({ lng: c.lng, lat: c.lat, city_id: c.id, city_name: c.name, district_id: null, district_name: null });
  cityPickerVisible.value = false;
}

// 直辖市：省级下直接是区县，选中区县时城市上下文取直辖市本身
function pickDistrictAsCity(d) {
  const prov = crumbProvince.value;
  setLocation({ lng: d.lng, lat: d.lat, city_id: prov.id, city_name: prov.name, district_id: d.id, district_name: d.name });
  cityPickerVisible.value = false;
}

function pickDistrict(d) {
  const c = crumbCity.value;
  setLocation({ lng: d.lng, lat: d.lat, city_id: c.id, city_name: c.name, district_id: d.id, district_name: d.name });
  cityPickerVisible.value = false;
}

async function searchCity() {
  const q = cityQuery.value.trim();
  if (!q) return;
  citySearched.value = true;
  try {
    const d = await request(`/locations/search?q=${encodeURIComponent(q)}`, { silent: true });
    cityResults.value = d.list.filter(l => l.level <= 3);
  } catch { cityResults.value = []; }
}

async function pickSearchResult(r) {
  // 取完整链路确定所属城市
  const full = await request(`/locations/${r.id}`, { silent: true });
  const chain = full.chain || [];
  if (r.level === 1) {
    // 选中省：进入该省选市
    cityQuery.value = ''; citySearched.value = false;
    enterProvince(r);
    return;
  }
  if (r.level === 2) { pickCity(r); return; }
  // 区县：城市取链路中的市（直辖市取省级）
  const city = chain.find(l => l.level === 2) || chain.find(l => l.level === 1);
  setLocation({ lng: r.lng, lat: r.lat, city_id: city?.id, city_name: city?.name, district_id: r.id, district_name: r.name });
  cityPickerVisible.value = false;
}

const locating = ref(false);
async function useMyLocation() {
  if (locating.value) return false;
  locating.value = true;
  try {
    const pos = await getCurrentPosition();
    const g = await request(`/locations/geo-admin?lng=${pos.lng}&lat=${pos.lat}`, { silent: true });
    if (!g.city) throw new Error('admin-unresolved');
    setLocation({
      lng: pos.lng, lat: pos.lat,
      city_id: g.city.id, city_name: g.city.name,
      district_id: g.district?.id || null, district_name: g.district?.name || null,
    });
    showToast(`已定位到 ${g.city.name}${g.district ? '·' + g.district.name : ''}`);
    return true;
  } catch (e) {
    // 浏览器定位被拒/失败 → 按网络 IP 兜底到市
    try {
      const c = await request('/locations/ip-city', { silent: true });
      if (c.city) {
        setLocation({ ...store.location, city_id: c.city.id, city_name: c.city.name, district_id: null, district_name: null });
        showToast(`已按网络定位到 ${c.city.name}（精确到市）`);
        return true;
      }
    } catch {}
    showToast(e.message === 'admin-unresolved' ? '定位解析失败，可手动选择城市' : (e.message || '定位失败，可手动选择城市'));
    return false;
  } finally { locating.value = false; }
}
// 城市弹层里的定位入口：成功才关闭弹层，失败留在弹层供手动选择
async function locateAndClose() {
  if (await useMyLocation()) cityPickerVisible.value = false;
}

watch([radius, cats, includeStale, () => store.location.city_id, () => store.location.district_id, () => store.location.lng], loadPoints, { deep: true });

onMounted(() => {
  loadProvinces();
  loadPoints();
});
</script>

<style scoped>
/* 高度与 tabbar 实际高度一致（审计跳转地图：原 50px 与 58px+安全区不符） */
.nearby-page { display: flex; flex-direction: column; height: calc(100vh - var(--wn-tabbar-h)); background: var(--wn-bg); }
/* 顶栏三组：位置胶囊（左）· 定位胶囊（中）· 地图/列表切换（右） */
.topbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 16px; background: var(--wn-card); }
.city {
  display: flex; align-items: center; gap: 4px; height: 32px; padding: 0 12px; min-width: 0;
  font-size: 13px; font-weight: 600; border-radius: 16px; background: var(--wn-bg);
  cursor: pointer; transition: background-color var(--wn-ease);
}
.city:active { background: var(--wn-press); }
.city .pin { color: var(--wn-primary); flex-shrink: 0; }
.city .city-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.city .van-icon:last-child { color: var(--wn-text-weak); flex-shrink: 0; }
/* 定位：白色小胶囊 + 黑色 pin */
.locate-btn {
  display: flex; align-items: center; gap: 4px; height: 32px; padding: 0 12px; font-size: 12px;
  color: var(--wn-text); background: var(--wn-card); border: 0.5px solid var(--wn-line);
  border-radius: 16px; cursor: pointer; flex-shrink: 0;
  transition: background-color var(--wn-ease), color var(--wn-ease);
}
.locate-btn:active { background: var(--wn-press); }
.locate-btn.busy { opacity: .6; }
.locate-btn .pin-dark { color: var(--wn-text); }
.view-toggle { display: flex; gap: 8px; flex-shrink: 0; }
.view-toggle span {
  display: flex; align-items: center; height: 32px; padding: 0 12px; font-size: 12px;
  border-radius: 16px; cursor: pointer; color: var(--wn-text-sub);
  background: var(--wn-card); border: 0.5px solid var(--wn-line);
  transition: background-color var(--wn-ease), color var(--wn-ease), border-color var(--wn-ease);
}
.view-toggle span.on { background: var(--wn-primary); color: #fff; border-color: var(--wn-primary); font-weight: 600; }
/* 筛选 chip：白底胶囊，选中浅绿 */
.filters { display: flex; gap: 8px; padding: 8px 16px; background: var(--wn-card); overflow-x: auto; border-top: 0.5px solid var(--wn-line); }
.filter-chip {
  flex-shrink: 0; display: flex; align-items: center; gap: 5px; height: 32px;
  font-size: 12px; padding: 0 12px; border-radius: 16px;
  background: var(--wn-bg); color: var(--wn-text-sub); cursor: pointer;
  transition: background-color var(--wn-ease), color var(--wn-ease);
}
.filter-chip:active { background: var(--wn-press); }
.filter-chip.active { background: var(--wn-primary-light); color: var(--wn-primary-dark); font-weight: 600; }
/* 历史点位：右侧小圆点 toggle（纯视觉，仍由点击整枚 chip 切换 includeStale） */
.mini-toggle {
  position: relative; width: 26px; height: 15px; border-radius: 8px; flex-shrink: 0;
  background: var(--wn-press); transition: background-color var(--wn-ease);
}
.mini-toggle::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 11px; height: 11px;
  border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);
  transition: transform var(--wn-ease);
}
.mini-toggle.on { background: var(--wn-primary); }
.mini-toggle.on::after { transform: translateX(11px); }
.map-area { position: relative; flex: 1; min-height: 0; }
.map-loading { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); }
.map-empty { position: absolute; top: 40%; left: 50%; transform: translate(-50%, -50%); padding: 20px 24px; text-align: center; font-size: 14px; line-height: 1.8; }
/* marker 预览卡：80px 图 + 名称/距离 + 查看档案按钮 */
.preview-card {
  position: absolute; left: 16px; right: 16px; bottom: 16px; z-index: 160;
  padding: 12px; box-shadow: var(--wn-shadow-float);
}
.pv-head { display: flex; align-items: center; gap: 12px; }
.preview-card img { width: 80px; height: 80px; border-radius: var(--wn-radius); object-fit: cover; flex-shrink: 0; }
.preview-card .info { flex: 1; min-width: 0; }
.preview-card .name, .list-item .name { font-size: 15px; font-weight: 600; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 4px; }
.pv-dist { margin-top: 2px; }
.pv-close { flex-shrink: 0; align-self: flex-start; color: var(--wn-text-weak); padding: 4px; cursor: pointer; }
.pv-btn { margin-top: 12px; height: 40px; font-size: 14px; font-weight: 600; }
.bubble-enter-active, .bubble-leave-active { transition: opacity var(--wn-ease), transform var(--wn-ease); }
.bubble-enter-from, .bubble-leave-to { opacity: 0; transform: translateY(12px); }
.cat-badge { font-size: 10px; color: var(--wn-primary-dark); background: var(--wn-primary-light); border-radius: var(--wn-radius-chip); padding: 1px 6px; font-weight: 400; }
.wn-tag.stale { background: var(--wn-press); color: var(--wn-text-weak); }
.list-area { flex: 1; overflow-y: auto; padding: 8px 16px calc(16px + var(--wn-safe-bottom)); }
.list-count { padding: 4px 2px 8px; }
.list-item { display: flex; align-items: center; gap: 12px; padding: 12px; margin-bottom: 8px; cursor: pointer; transition: background-color var(--wn-ease); }
.list-item:active { background: var(--wn-press); }
.list-item img { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; flex-shrink: 0; background: var(--wn-primary-light); }
.list-item .info { flex: 1; min-width: 0; }
.list-item .dist { font-size: 12px; color: var(--wn-primary-dark); font-weight: 600; flex-shrink: 0; }
.picker-title { font-size: 15px; font-weight: 600; padding: 16px 16px 8px; }
.picked { background: var(--wn-primary-light); color: var(--wn-primary-dark); font-weight: 600; }
.picker-head { display: flex; justify-content: space-between; align-items: center; padding: 16px 16px 4px; font-size: 16px; }
.crumbs { display: flex; align-items: center; gap: 6px; padding: 6px 16px; font-size: 13px; color: var(--wn-text-sub); flex-wrap: wrap; }
.crumbs span { cursor: pointer; }
.crumbs span.on { color: var(--wn-primary-dark); font-weight: 600; }
.city-list { flex: 1; overflow-y: auto; max-height: 46vh; padding-bottom: 16px; }
.cat-grid { display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 16px 16px; }
.cat-option { padding: 8px 20px; border-radius: 16px; background: var(--wn-bg); font-size: 13px; cursor: pointer; color: var(--wn-text-sub); transition: background-color var(--wn-ease), color var(--wn-ease); }
.cat-option.on { background: var(--wn-primary); color: #fff; }
.picker-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 0 16px calc(20px + var(--wn-safe-bottom)); }
</style>