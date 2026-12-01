<template>
  <!--
    高德地图底图（JS API 2.0，用户自有 Key，见 amap-config.js）。
    点位/簇标/气泡交互层与原 canvas 版保持一致的对外接口：
    props: points / center / selectedId；emits: select / recenter；expose: recenter。
    坐标系：GCJ-02。受保护物种点位由后端降级（degraded），此处仅做「大致位置」标注。
  -->
  <div class="map-wrap" ref="wrapEl">
    <div class="amap-container" ref="mapEl"></div>
    <div v-if="loadError" class="map-error wn-card" role="alert">
      <div class="err-line"><van-icon name="warning-o" /> 地图加载失败：{{ loadError }}</div>
      <div class="err-retry" role="button" tabindex="0" @click="initMap" @keydown.enter="initMap">点击重试</div>
    </div>
    <div class="map-tools" :class="{ lifted: selectedId != null }">
      <button type="button" class="tool-btn" aria-label="放大地图" @click="zoomBy(1)"><van-icon name="plus" /></button>
      <button type="button" class="tool-btn" aria-label="缩小地图" @click="zoomBy(-1)"><van-icon name="minus" /></button>
      <button type="button" class="tool-btn" aria-label="回到我的位置" @click="$emit('recenter')"><van-icon name="aim" /></button>
    </div>
    <div class="map-attr">© 高德地图</div>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import AMapLoader from '@amap/amap-jsapi-loader';
import { AMAP_KEY, AMAP_SECURITY_CODE } from '../amap-config.js';

// 安全密钥必须在 SDK 脚本注入前就位：放在模块顶层（而非 onMounted），
// 避免同一页面多处挂载/复用已加载 SDK 时读不到 securityJsCode 而报 INVALID_USER_SCODE。
window._AMapSecurityConfig = { securityJsCode: AMAP_SECURITY_CODE };

const props = defineProps({
  points: { type: Array, default: () => [] },
  center: { type: Object, required: true }, // {lng, lat}
  selectedId: { type: Number, default: null },
});
const emit = defineEmits(['select', 'recenter']);

const wrapEl = ref(null);
const mapEl = ref(null);
const loadError = ref('');

// 全局唯一强调色：marker 描边统一主绿，类别仅以角标文字区分
const CAT_LABEL = { 1: '猫', 2: '狗', 3: '鸟', 4: '虫', 5: '其他' };

let AMap = null;
let map = null;
let markers = [];      // 当前渲染的 AMap.Marker 列表
let destroyed = false;

// ---- 点位标记内容：主绿 2px 描边圆环 + 大头照 + 类别角标 ----
function markerContent(p) {
  const label = CAT_LABEL[p.category] || '?';
  const selected = props.selectedId === p.id;
  const el = document.createElement('div');
  el.className = 'wn-marker' + (p.freshness === 'stale' ? ' stale' : '') + (selected ? ' selected' : '');
  const img = p.cover_url
    ? `<img src="${p.cover_url}" alt="${p.name || label}" onerror="this.style.display='none'" />`
    : `<span class="fallback">${label}</span>`;
  el.innerHTML = `<div class="ring">${img}<span class="cat">${label}</span></div>`
    + (p.degraded ? '<div class="degraded">大致位置</div>' : '');
  el.addEventListener('click', (e) => { e.stopPropagation(); emit('select', p.id); });
  return el;
}

function clusterContent(count) {
  const el = document.createElement('div');
  el.className = 'wn-cluster';
  el.textContent = String(count);
  return el;
}

function clearMarkers() {
  if (map && markers.length) map.remove(markers);
  markers = [];
}

// ---- 渲染：低缩放级别按屏幕距离聚簇（PRD 4.4.2），高缩放逐点 ----
function render() {
  if (!map || !AMap) return;
  clearMarkers();
  const zoom = map.getZoom();
  const pts = props.points.filter(p => Number.isFinite(p.lng) && Number.isFinite(p.lat));
  // zoom < 15 时聚簇：把经纬度投影到像素坐标再按 44px 归组
  if (zoom < 15 && pts.length > 1) {
    const projected = pts.map(p => ({ p, px: map.lngLatToContainer(new AMap.LngLat(p.lng, p.lat)) }));
    const used = new Set();
    for (let i = 0; i < projected.length; i++) {
      if (used.has(i)) continue;
      const group = [projected[i]];
      used.add(i);
      for (let j = i + 1; j < projected.length; j++) {
        if (used.has(j)) continue;
        const dx = projected[i].px.x - projected[j].px.x;
        const dy = projected[i].px.y - projected[j].px.y;
        if (Math.hypot(dx, dy) < 44) { group.push(projected[j]); used.add(j); }
      }
      if (group.length > 1) {
        const lng = group.reduce((s, g) => s + g.p.lng, 0) / group.length;
        const lat = group.reduce((s, g) => s + g.p.lat, 0) / group.length;
        const ids = group.map(g => g.p.id);
        const m = new AMap.Marker({
          position: new AMap.LngLat(lng, lat),
          content: clusterContent(ids.length),
          offset: new AMap.Pixel(-19, -19),
          zIndex: 120,
        });
        m.on('click', () => {
          // 点簇标：放大并居中到簇
          map.setZoomAndCenter(Math.min(18, zoom + 2), new AMap.LngLat(lng, lat));
        });
        markers.push(m);
      } else {
        addPointMarker(group[0].p);
      }
    }
  } else {
    for (const p of pts) addPointMarker(p);
  }
  if (markers.length) map.add(markers);
}

function addPointMarker(p) {
  const m = new AMap.Marker({
    position: new AMap.LngLat(p.lng, p.lat),
    content: markerContent(p),
    offset: new AMap.Pixel(-20, -20),
    zIndex: props.selectedId === p.id ? 130 : 110,
  });
  markers.push(m);
}

function zoomBy(delta) {
  if (!map) return;
  map.setZoom(Math.min(18, Math.max(3, map.getZoom() + delta)));
}

function recenter() {
  if (!map || !AMap) return;
  map.setCenter(new AMap.LngLat(props.center.lng, props.center.lat));
}

watch(() => props.points, render, { deep: true });
watch(() => props.selectedId, render);
watch(() => props.center, recenter, { deep: true });

let moveTimer = null;

// 高德鉴权错误码 → 可读原因（便于线上定位，不再一律笼统提示）
function amapErrText(e) {
  const s = String(e?.message || e?.info || e || '');
  if (/INVALID_USER_SCODE|10008/i.test(s)) return '安全密钥未生效，请重试';
  if (/USERKEY_PLAT_NOMATCH|10009/i.test(s)) return 'Key 平台类型不匹配（需 Web 端 JS API Key）';
  if (/INVALID_USER_KEY|10001/i.test(s)) return 'Key 无效';
  if (/DAILY_QUERY_OVER_LIMIT|10003|10044/i.test(s)) return '今日调用配额已用尽';
  if (/USER_DAILY_QUERY_OVER_LIMIT|CUQPS/i.test(s)) return '调用过于频繁，请稍后重试';
  if (/timeout|network|Failed to fetch|load/i.test(s)) return '网络异常，请检查网络后重试';
  return s ? s.slice(0, 60) : '未知错误，请重试';
}

async function initMap() {
  await nextTick();
  if (destroyed || !mapEl.value) return;
  // 审计 P2-11：重试前销毁旧实例，避免叠加两个地图与残留监听
  clearTimeout(moveTimer);
  if (map) { try { map.destroy(); } catch {} map = null; }
  markers = [];
  loadError.value = '';
  // 每次加载前重申安全密钥，防止被其它脚本覆盖
  window._AMapSecurityConfig = { securityJsCode: AMAP_SECURITY_CODE };
  try {
    AMap = await AMapLoader.load({ key: AMAP_KEY, version: '2.0', plugins: [] });
  } catch (e) {
    loadError.value = amapErrText(e);
    return;
  }
  if (destroyed || !mapEl.value) return;
  try {
    map = new AMap.Map(mapEl.value, {
      zoom: 15,
      center: new AMap.LngLat(props.center.lng, props.center.lat),
      viewMode: '2D',
      resizeEnable: true,
    });
  } catch (e) {
    loadError.value = amapErrText(e);
    return;
  }
  map.on('click', () => emit('select', null)); // 点空白收起气泡卡
  // 拖动/缩放结束后重算聚簇
  const scheduleRender = () => {
    clearTimeout(moveTimer);
    moveTimer = setTimeout(render, 200);
  };
  map.on('moveend', scheduleRender);
  map.on('zoomend', scheduleRender);
  map.on('complete', render);
  // 底图鉴权失败（Key/安全密钥/白名单）时 SDK 不抛异常，只发 error 事件
  map.on('error', (ev) => { loadError.value = amapErrText(ev?.info || ev); });
  render();
}

onMounted(initMap);

onBeforeUnmount(() => {
  destroyed = true;
  clearTimeout(moveTimer);
  if (map) { map.destroy(); map = null; }
});

defineExpose({ recenter });
</script>

<style scoped>
.map-wrap { position: relative; width: 100%; height: 100%; overflow: hidden; background: var(--wn-bg); }
.amap-container { width: 100%; height: 100%; }
.map-error {
  position: absolute; top: 12px; left: 16px; right: 16px; padding: 12px;
  font-size: 12px; color: var(--wn-danger); z-index: 200;
}
.map-error .err-line { display: flex; align-items: center; gap: 6px; }
.map-error .err-retry { margin-top: 6px; color: var(--wn-primary); cursor: pointer; font-weight: 600; }
/* 缩放按钮：40px 见方、间距 8、白底 12 圆角；底部避开预览卡 */
.map-tools { position: absolute; right: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 8px; z-index: 150; transition: bottom var(--wn-ease); }
/* 预览卡弹出时上移避让（卡高约 152px + 间距） */
.map-tools.lifted { bottom: 184px; }
/* 无障碍（审计 P2-4）：语义化 button，44px 点击区，重置原生按钮外观 */
.tool-btn {
  width: 44px; height: 44px; border: none; padding: 0; border-radius: var(--wn-radius); background: var(--wn-card);
  display: flex; align-items: center; justify-content: center; font-size: 16px;
  box-shadow: var(--wn-shadow-card); cursor: pointer; color: var(--wn-text);
  transition: background-color var(--wn-ease);
}
.tool-btn:active { background: var(--wn-primary-light); }
.map-attr { position: absolute; left: 8px; bottom: 4px; font-size: 10px; color: var(--wn-text-weak); z-index: 150; }
</style>

<style>
/* 点位标记（非 scoped：动态创建的 DOM）：照片圆点 + 2px 主绿描边 */
.wn-marker { position: relative; width: 40px; height: 40px; cursor: pointer; }
.wn-marker .ring {
  width: 40px; height: 40px; border-radius: 50%; background: #fff;
  border: 2px solid #1FA67A; overflow: hidden; position: relative;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  display: flex; align-items: center; justify-content: center;
}
.wn-marker .ring img { width: 100%; height: 100%; object-fit: cover; display: block; }
.wn-marker .fallback { font-size: 13px; font-weight: 600; color: #1FA67A; }
.wn-marker .cat {
  position: absolute; right: -3px; top: -3px; width: 16px; height: 16px; border-radius: 50%;
  background: #1FA67A; color: #fff; font-size: 9px; font-weight: 700;
  display: flex; align-items: center; justify-content: center; border: 1.5px solid #fff;
}
.wn-marker.stale { opacity: 0.45; }
.wn-marker.selected .ring { box-shadow: 0 0 0 3px #E6F4EF, 0 2px 8px rgba(0, 0, 0, 0.16); }
.wn-marker .degraded {
  position: absolute; top: 42px; left: 50%; transform: translateX(-50%);
  font-size: 9px; color: #666666; white-space: nowrap; background: rgba(255,255,255,.8);
  padding: 0 4px; border-radius: 4px;
}
.wn-cluster {
  width: 38px; height: 38px; border-radius: 50%; background: #1FA67A;
  border: 4px solid #E6F4EF; color: #fff; font-size: 13px; font-weight: 700;
  display: flex; align-items: center; justify-content: center; cursor: pointer;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
}
</style>
