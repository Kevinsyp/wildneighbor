<template>
  <van-popup :show="show" position="bottom" round :style="{ height: '76%' }" @update:show="$emit('update:show', $event)">
    <div class="picker">
      <div class="head">
        <b>选择位置</b>
        <van-icon name="cross" @click="$emit('update:show', false)" />
      </div>
      <van-search v-model="q" placeholder="搜索小区 / 街道 / 地标，如：翠苑" @update:model-value="onInput" @search="doSearch" @clear="onClear" />
      <div class="locate" @click="useCurrent">
        <van-icon name="aim" color="#1FA67A" />
        {{ locating ? '定位中…' : '使用当前位置（精确到小区/街道）' }}
        <span v-if="locateError" class="wn-tip">{{ locateError }}</span>
      </div>

      <div class="list">
        <!-- 定位推荐：真实小区/街道（高德逆编码） -->
        <template v-if="nearby.length">
          <div class="sec-title">你附近的小区 / 街道<span v-if="township" class="wn-tip"> · {{ township }}</span></div>
          <div v-for="(p, i) in nearby" :key="'n' + i" class="item" :class="{ reverse: i === 0 }" @click="selectPoi(p)">
            <van-icon name="location-o" color="#1FA67A" />
            <div class="info">
              <div class="name">{{ p.name }}<span v-if="i === 0" class="wn-tag">推荐</span><span v-if="p.distance != null" class="wn-tag">距你{{ p.distance }}米</span></div>
              <div class="wn-tip">{{ p.label }}</div>
            </div>
          </div>
        </template>
        <!-- 站内已有标签（含历史小区级） -->
        <template v-if="localResults.length">
          <div v-if="searched" class="sec-title">已有位置标签</div>
          <div v-for="l in localResults" :key="'l' + l.id" class="item" @click="selectLocal(l)">
            <van-icon name="location-o" color="#666666" />
            <div class="info">
              <div class="name">{{ l.name }}<span v-if="l.level === 4" class="wn-tag">小区/地标</span></div>
              <div class="wn-tip">{{ l.label }}</div>
            </div>
          </div>
        </template>
        <!-- 高德真实 POI 搜索结果 -->
        <template v-if="poiResults.length">
          <div class="sec-title">地图数据（小区 / 街道 / 地标）</div>
          <div v-for="p in poiResults" :key="'p' + p.amap_id" class="item" @click="selectPoi(p)">
            <van-icon name="location-o" color="#1FA67A" />
            <div class="info">
              <div class="name">{{ p.name }}</div>
              <div class="wn-tip">{{ p.label }}<template v-if="p.address"> · {{ p.address }}</template></div>
            </div>
          </div>
        </template>
        <div v-if="searching" class="wn-tip" style="padding:10px 12px;">搜索中…</div>
        <!-- 兜底：手动新建 -->
        <div v-if="searched && !searching && !localResults.length && !poiResults.length && q.trim()" class="create-block">
          <p class="wn-tip">没有找到「{{ q }}」，可以新建位置标签（提交后进入审核）</p>
          <van-field v-model="newParentName" is-link readonly label="上级片区" placeholder="选择所属区/县" @click="loadDistricts" />
          <van-button size="small" type="primary" plain :disabled="!newParentId" @click="createLocation">新建并选择</van-button>
        </div>
        <div v-if="!searched && !nearby.length" class="wn-empty" style="padding:24px 0;">输入小区、街道或地标名搜索，或使用当前位置</div>
      </div>

      <van-popup v-model:show="districtVisible" position="bottom" round :style="{ height: '45%' }">
        <div class="head" style="padding:14px 16px;"><b>选择区/县</b><van-icon name="cross" @click="districtVisible = false" /></div>
        <van-cell v-for="d in districts" :key="d.id" :title="d.name" clickable @click="pickDistrict(d)" />
      </van-popup>
    </div>
  </van-popup>
</template>

<script setup>
import { ref, watch } from 'vue';
import { showToast } from 'vant';
import { request } from '../api.js';
import { store } from '../store.js';
import { getCurrentPosition } from '../geo.js';

const props = defineProps({ show: Boolean, cityId: Number, cityName: String });
const emit = defineEmits(['update:show', 'select']);

const q = ref('');
const localResults = ref([]);
const poiResults = ref([]);
const searched = ref(false);
const searching = ref(false);
const locating = ref(false);
const locateError = ref('');
const nearby = ref([]);
const township = ref('');
const districtVisible = ref(false);
const districts = ref([]);
const newParentId = ref(null);
const newParentName = ref('');
let debounceTimer = null;
let lastDevicePos = null; // 手动新建标签时带上真实坐标

// 打开时若已定位过附近结果则保留；重置搜索态
watch(() => props.show, (v) => { if (v) { searched.value = false; } });

function onInput() {
  clearTimeout(debounceTimer);
  const kw = q.value.trim();
  if (!kw) { onClear(); return; }
  debounceTimer = setTimeout(doSearch, 350);
}
function onClear() {
  clearTimeout(debounceTimer);
  q.value = '';
  localResults.value = [];
  poiResults.value = [];
  searched.value = false;
}

async function doSearch() {
  const kw = q.value.trim();
  if (!kw) return;
  searching.value = true;
  searched.value = true;
  try {
    const city = encodeURIComponent(store.location.city_name || '');
    const [local, poi] = await Promise.all([
      request(`/locations/search?q=${encodeURIComponent(kw)}`, { silent: true }).catch(() => ({ list: [] })),
      request(`/locations/poi?q=${encodeURIComponent(kw)}&city=${city}`, { silent: true }).catch(() => ({ list: [] })),
    ]);
    if (q.value.trim() !== kw) return; // 已输入新关键字，丢弃过期结果
    localResults.value = local.list || [];
    // 高德结果与站内标签同名去重（站内已有就不重复展示）
    const localNames = new Set(localResults.value.map(l => l.name));
    poiResults.value = (poi.list || []).filter(p => !localNames.has(p.name));
  } finally { searching.value = false; }
}

async function useCurrent() {
  locating.value = true;
  locateError.value = '';
  try {
    const pos = await getCurrentPosition();
    lastDevicePos = pos;
    const d = await request(`/locations/poi-reverse?lng=${pos.lng}&lat=${pos.lat}`, { silent: true });
    if (d.list?.length) {
      nearby.value = d.list;
      township.value = d.township || '';
    } else {
      // 高德不可用/无结果 → 回退站内最近标签
      const r2 = await request(`/locations/reverse?lng=${pos.lng}&lat=${pos.lat}`, { silent: true });
      if (r2.location) {
        nearby.value = [];
        selectLocal({ ...r2.location, distance: r2.distance, lng: pos.lng, lat: pos.lat });
        return;
      }
      locateError.value = '附近暂无位置数据，请搜索或新建';
    }
  } catch (e) {
    locateError.value = e.message;
  } finally { locating.value = false; }
}

// 选中高德 POI：落库为小区/地标级标签后返回（带真实坐标）
const selecting = ref(false);
async function selectPoi(p) {
  if (selecting.value) return;
  selecting.value = true;
  try {
    let parentId = p.district_id;
    // 行政数据缺口时按坐标解析所属区县，不再拦截用户
    if (!parentId && p.lng && p.lat) {
      const g = await request(`/locations/geo-admin?lng=${p.lng}&lat=${p.lat}`, { silent: true }).catch(() => null);
      parentId = g?.district?.id || g?.city?.id || null;
    }
    if (!parentId) { showToast('位置解析失败，请重试或手动新建'); return; }
    const d = await request('/locations', {
      method: 'POST',
      body: { name: p.name, parent_id: parentId, amap_id: p.amap_id, lng: p.lng, lat: p.lat },
    });
    await selectLocal(d.location);
  } catch { /* request 已 toast 服务端错误 */ } finally { selecting.value = false; }
}

async function loadDistricts() {
  // 优先用已选位置的城市（外地发帖时全局城市可能还是本地城市）
  const cityId = props.cityId || store.location.city_id;
  if (!cityId) return showToast('请先在附近页选择城市');
  const d = await request(`/locations/children?parent_id=${cityId}`);
  // 直辖市省级下直接是区县；普通市下也是区县。过滤掉可能的市级子节点
  districts.value = (d.list || []).filter(x => x.level === 3);
  if (!districts.value.length) return showToast('该城市暂无区县数据');
  districtVisible.value = true;
}
function pickDistrict(d) {
  newParentId.value = d.id;
  newParentName.value = d.name;
  districtVisible.value = false;
}

async function createLocation() {
  try {
    const body = { name: q.value.trim(), parent_id: newParentId.value };
    if (lastDevicePos) { body.lng = lastDevicePos.lng; body.lat = lastDevicePos.lat; }
    const d = await request('/locations', { method: 'POST', body });
    showToast('已新建位置标签');
    selectLocal(d.location);
  } catch {}
}

async function selectLocal(l) {
  // 取完整 chain 以确定城市/区县；直辖市链为 省L1>区L3，城市取省级
  let full = null;
  try { full = await request(`/locations/${l.id}`, { silent: true }); } catch { /* 详情失败仍返回基础信息 */ }
  const chain = full?.chain || [];
  const city = chain.find(c => c.level === 2) || chain.find(c => c.level === 1);
  const district = chain.find(c => c.level === 3);
  emit('select', {
    ...l, lng: l.lng ?? full?.lng, lat: l.lat ?? full?.lat,
    label: l.label || full?.label,
    city_id: city?.id, city_name: city?.name,
    district_id: district?.id || null, district_name: district?.name || null,
  });
  emit('update:show', false);
}
</script>

<style scoped>
.picker { display: flex; flex-direction: column; height: 100%; }
.head { display: flex; justify-content: space-between; align-items: center; padding: 16px 16px 4px; font-size: 16px; }
.locate { display: flex; align-items: center; gap: 6px; padding: 10px 16px; font-size: 14px; color: var(--wn-primary-dark); cursor: pointer; flex-wrap: wrap; }
.list { flex: 1; overflow-y: auto; padding: 0 8px 16px; }
.sec-title { padding: 10px 10px 2px; font-size: 12px; color: var(--wn-text-sub, #666666); font-weight: 600; }
.item { display: flex; gap: 8px; align-items: flex-start; padding: 12px 10px; border-radius: 10px; cursor: pointer; }
.item:active { background: var(--wn-primary-light); }
.item .info { flex: 1; min-width: 0; }
.item .name { font-size: 14px; font-weight: 500; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.reverse { background: var(--wn-primary-light); }
.create-block { padding: 12px; display: flex; flex-direction: column; gap: 10px; }
</style>
