<template>
  <!-- 列表页 KeepAlive（审计 P1-3）：返回不丢 tab/筛选/滚动；配合 router savedPosition -->
  <router-view v-slot="{ Component }">
    <keep-alive :include="['Home', 'Nearby', 'Forum', 'Me']">
      <component :is="Component" />
    </keep-alive>
  </router-view>
  <van-tabbar v-if="showTabbar" :model-value="activeTab" @change="onTab" fixed placeholder class="wn-tabbar">
    <van-tabbar-item v-for="t in TABS" :key="t.name" :name="t.name">
      <template #icon="{ active }">
        <!-- 遇见Ta 居中：绿色实底圆形凸起按钮（白色 + 号） -->
        <div v-if="t.name === 'publish'" class="fab-btn" :class="{ active }">
          <van-icon name="plus" size="22" color="#fff" />
        </div>
        <div v-else class="tab-icon" :class="{ active }">
          <van-icon :name="active ? t.iconOn : t.icon" size="20" />
        </div>
      </template>
      <span class="tab-label" :class="{ active: activeTab === t.name }">{{ t.label }}</span>
    </van-tabbar-item>
  </van-tabbar>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { isLoggedIn } from './store.js';

const route = useRoute();
const router = useRouter();
const showTabbar = computed(() => !!route.meta.tab);
const activeTab = computed(() => route.meta.tab || 'home');

// 五个导航统一规格：线型图标 → 选中实色图标 + 胶囊底
const TABS = [
  { name: 'home', label: '首页', icon: 'wap-home-o', iconOn: 'wap-home' },
  { name: 'nearby', label: '附近', icon: 'location-o', iconOn: 'location' },
  { name: 'publish', label: '遇见Ta', icon: 'add-o', iconOn: 'add' },
  { name: 'forum', label: '论坛', icon: 'notes-o', iconOn: 'notes' },
  { name: 'me', label: '我的', icon: 'user-o', iconOn: 'manager' },
];

function onTab(name) {
  if (name === 'publish' || name === 'me') {
    if (!isLoggedIn()) { router.push({ path: '/login', query: { redirect: name === 'publish' ? '/publish' : '/me' } }); return; }
  }
  router.push(name === 'home' ? '/' : `/${name}`);
}
</script>

<style scoped>
/* 毛玻璃与安全区 padding 由全局 styles.css 统一（.wn-tabbar.van-tabbar） */
.wn-tabbar :deep(.van-tabbar-item) {
  transition: color var(--wn-ease);
}

/* 图标胶囊：未选中透明，选中浅绿底；150ms ease-out，无弹跳 */
.tab-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 26px;
  border-radius: 13px;
  background: transparent;
  transition: background-color var(--wn-ease), color var(--wn-ease);
}
.tab-icon.active {
  background: var(--wn-primary-light);
}
.wn-tabbar :deep(.van-tabbar-item--active) .tab-icon {
  color: var(--wn-primary);
}

/* 遇见Ta 中央凸起圆钮：绿色实底、白 + 号、上浮出栏 */
.fab-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  margin-top: -20px; /* 凸出毛玻璃栏面 */
  background: var(--wn-primary);
  box-shadow: 0 4px 14px rgba(31, 166, 122, 0.35);
  transition: background-color var(--wn-ease), transform var(--wn-ease);
}
.fab-btn:active {
  background: var(--wn-primary-dark);
  transform: scale(0.94);
}
/* 按压反馈同步到整项 */
.wn-tabbar :deep(.van-tabbar-item:active) .fab-btn {
  background: var(--wn-primary-dark);
}

/* 文字：选中加粗变绿，字号统一；publish 激活时 label 同为绿 */
.tab-label {
  font-size: 10px;
  margin-top: 2px;
  transition: color var(--wn-ease);
}
.tab-label.active {
  font-weight: 600;
  color: var(--wn-primary);
}

/* 按压反馈 */
.wn-tabbar :deep(.van-tabbar-item:active) .tab-icon {
  background: var(--wn-press);
}
</style>