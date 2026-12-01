<template>
  <div class="page-no-tab">
    <van-nav-bar title="勋章集" left-arrow @click-left="smartBack(router, '/me')" />

    <!-- 总进度大卡：左侧大号绿色分数，斜杠与总数小，下方灰字说明 -->
    <div class="sum-card wn-card">
      <div class="score">
        <span class="score-cur">{{ unlockedCount }}</span>
        <span class="score-total">/{{ badges.length }}</span>
      </div>
      <div class="score-tip">完成记录，点亮你的城市观察之旅</div>
      <div v-if="wornBadge" class="worn-chip">
        <img v-if="wornBadge.icon_url" :src="wornBadge.icon_url" class="worn-photo" />
        <van-icon v-else :name="wornBadge.icon" size="12" />
        当前佩戴「{{ wornBadge.name }}」
      </div>
    </div>

    <!-- 分组区块：组名 + 右侧灰色计数，下方 4 列圆形勋章网格 -->
    <template v-for="g in groups" :key="g.name">
      <div class="group-head" :id="'badge-group-' + g.name">
        <span class="g-name">{{ g.name }}</span>
        <span class="g-score">{{ g.list.filter(b => b.unlocked).length }}/{{ g.list.length }}</span>
      </div>
      <div class="grid wn-card">
        <div v-for="b in g.list" :key="b.key" class="cell" :class="{ locked: !b.unlocked }" @click="onBadge(b)">
          <div class="circle">
            <img v-if="b.unlocked && b.icon_url" :src="b.icon_url" class="c-photo" />
            <van-icon v-else-if="b.unlocked" :name="b.icon" size="24" class="c-icon" />
            <van-icon v-else name="lock" size="16" class="c-lock" />
          </div>
          <div class="c-label">
            {{ b.name }}<span v-if="b.worn" class="worn-tag">佩戴中</span>
          </div>
          <div class="c-progress">{{ Math.min(b.current, b.threshold) }}/{{ b.threshold }}</div>
        </div>
      </div>
    </template>

    <div class="foot-tip">探索更多城市角落，记录生物踪迹，解锁专属勋章。</div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { showToast } from 'vant';
import { smartBack } from '../nav.js';
import { request } from '../api.js';
import { fetchMe } from '../store.js';

const router = useRouter();
const badges = ref([]);
const unlockedCount = computed(() => badges.value.filter(b => b.unlocked).length);
const wornBadge = computed(() => badges.value.find(b => b.worn) || null);
// 按分类分组展示（保持服务端 sort 顺序）
const groups = computed(() => {
  const map = new Map();
  for (const b of badges.value) {
    const k = b.category || '其他';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(b);
  }
  return [...map.entries()].map(([name, list]) => ({ name, list }));
});

const progressPct = (b) => Math.min(100, Math.round((b.current / Math.max(1, b.threshold)) * 100));

function scrollToGroup(name) {
  document.getElementById('badge-group-' + name)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function load() {
  const d = await request('/badges', { silent: true });
  badges.value = d.list;
}

// 点击行 = 佩戴/卸下；未解锁仅提示差距，不弹层
async function onBadge(b) {
  if (!b.unlocked) { showToast(`还差 ${Math.max(0, b.threshold - b.current)} 步解锁「${b.name}」`); return; }
  const key = b.worn ? '' : b.key;
  await request('/badges/wear', { method: 'POST', body: { key } });
  await load();
  await fetchMe(); // 同步个人主页佩戴展示
  showToast(b.worn ? '已卸下勋章' : `已佩戴「${b.name}」`);
}

onMounted(load);
</script>

<style scoped>
/* 总进度大卡：数字 40/700 主绿，斜杠与总数 16/500 弱灰 */
.sum-card { margin: 12px 16px; padding: 20px 20px 16px; }
.score { display: flex; align-items: baseline; line-height: 1; }
.score-cur { font-size: 40px; font-weight: 700; color: var(--wn-primary); font-variant-numeric: tabular-nums; }
.score-total { font-size: 16px; font-weight: 500; color: var(--wn-text-weak); margin-left: 2px; }
.score-tip { margin-top: 10px; font-size: 12px; color: var(--wn-text-weak); }
.worn-chip {
  display: inline-flex; align-items: center; gap: 4px; margin-top: 12px;
  font-size: 12px; color: var(--wn-primary-dark); background: var(--wn-primary-light);
  border-radius: var(--wn-radius-chip); padding: 4px 10px;
}
.worn-photo { width: 14px; height: 14px; border-radius: 4px; object-fit: cover; }

/* 分组区块头：左组名，右灰色 x/y */
.group-head { display: flex; align-items: center; justify-content: space-between; padding: 16px 16px 8px; }
.g-name { font-size: 15px; font-weight: 600; }
.g-score { font-size: 12px; color: var(--wn-text-weak); font-variant-numeric: tabular-nums; }

/* 4 列勋章网格：圆形图标 + 12px 标签 + 进度小字 */
.grid {
  margin: 0 16px 4px; padding: 16px 8px;
  display: grid; grid-template-columns: repeat(4, 1fr); row-gap: 16px;
}
.cell { display: flex; flex-direction: column; align-items: center; text-align: center; cursor: pointer; transition: opacity var(--wn-ease); }
.cell:active { opacity: 0.65; }
.circle {
  width: 52px; height: 52px; border-radius: 50%; flex-shrink: 0; overflow: hidden;
  background: var(--wn-primary-light); color: var(--wn-primary);
  display: flex; align-items: center; justify-content: center;
}
.c-photo { width: 100%; height: 100%; object-fit: cover; }
.c-icon { color: var(--wn-primary); }
.c-lock { color: var(--wn-text-weak); }
.cell.locked .circle { background: var(--wn-press); }
.c-label {
  margin-top: 6px; font-size: 12px; color: var(--wn-text); max-width: 100%;
  display: flex; align-items: center; gap: 2px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.cell.locked .c-label { color: var(--wn-text-weak); }
.worn-tag { font-size: 10px; flex-shrink: 0; color: var(--wn-primary-dark); background: var(--wn-primary-light); border-radius: var(--wn-radius-chip); padding: 0 4px; }
.c-progress { margin-top: 2px; font-size: 11px; color: var(--wn-text-weak); font-variant-numeric: tabular-nums; }
.cell:not(.locked) .c-progress { color: var(--wn-primary-dark); }

/* 页尾灰色小字 */
.foot-tip { padding: 24px 32px 8px; text-align: center; font-size: 12px; color: var(--wn-text-weak); line-height: 1.6; }
</style>
