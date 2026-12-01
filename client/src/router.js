import { createRouter, createWebHistory } from 'vue-router';
import { isLoggedIn } from './store.js';

const routes = [
  { path: '/', component: () => import('./views/Home.vue'), meta: { tab: 'home', title: '首页', keep: true } },
  { path: '/login', component: () => import('./views/Login.vue'), meta: { title: '登录' } },
  { path: '/signin', component: () => import('./views/Signin.vue'), meta: { title: '登录' } },
  { path: '/register', component: () => import('./views/Register.vue'), meta: { title: '注册' } },
  { path: '/publish', component: () => import('./views/Publish.vue'), meta: { tab: 'publish', auth: true, title: '遇见Ta' } },
  { path: '/nearby', component: () => import('./views/Nearby.vue'), meta: { tab: 'nearby', title: '附近', keep: true } },
  { path: '/forum', component: () => import('./views/Forum.vue'), meta: { tab: 'forum', title: '论坛', keep: true } },
  { path: '/me', component: () => import('./views/Me.vue'), meta: { tab: 'me', auth: true, title: '我的', keep: true } },
  { path: '/badges', component: () => import('./views/Badges.vue'), meta: { auth: true, title: '勋章集' } },
  { path: '/post/:id', component: () => import('./views/PostDetail.vue'), meta: { title: '帖子详情' } },
  { path: '/animal/:id', component: () => import('./views/AnimalDetail.vue'), meta: { title: '动物档案' } },
  { path: '/user/:id', component: () => import('./views/UserProfile.vue'), meta: { title: '邻居主页' } },
  { path: '/search', component: () => import('./views/Search.vue'), meta: { title: '搜索' } },
  { path: '/messages', component: () => import('./views/Messages.vue'), meta: { auth: true, title: '消息' } },
  { path: '/chat/:uid', component: () => import('./views/Chat.vue'), meta: { auth: true, title: '私信' } },
  { path: '/profile-edit', component: () => import('./views/ProfileEdit.vue'), meta: { auth: true, title: '编辑资料' } },
  { path: '/settings', component: () => import('./views/Settings.vue'), meta: { auth: true, title: '设置' } },
  { path: '/admin', component: () => import('./views/Admin.vue'), meta: { title: '管理后台' } },
  { path: '/adoption', component: () => import('./views/Adoption.vue'), meta: { title: '领养专区' } },
  { path: '/adoption/publish', component: () => import('./views/AdoptionPublish.vue'), meta: { auth: true, title: '发布领养' } },
  { path: '/adoption/mine', component: () => import('./views/AdoptionMine.vue'), meta: { auth: true, title: '我的领养' } },
  { path: '/adoption/:id', component: () => import('./views/AdoptionDetail.vue'), meta: { title: '领养详情' } },
  { path: '/help', component: () => import('./views/Help.vue'), meta: { title: '求助专区' } },
  // 404 兜底（审计 P1-1）：未知路径/缺 id 不再白屏
  { path: '/:pathMatch(.*)*', component: () => import('./views/NotFound.vue'), meta: { title: '页面不存在' } },
];

const router = createRouter({
  history: createWebHistory(), routes,
  // 返回时恢复滚动位置（审计 P1-3），前进/刷新回顶部
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition;
    return { top: 0 };
  },
});

const AUTH_PAGES = ['/login', '/signin', '/register'];

// 登录后回跳目标净化：必须是站内绝对路径，且不能指向登录/注册页本身，
// 否则会出现「登录成功→跳回登录页→守卫再跳」的回弹死循环。
// 尾斜杠/大小写归一化后再比对，防止 /Login/ 之类绕过（审计跳转地图）。
export function safeRedirect(raw) {
  const s = typeof raw === 'string' ? raw : '';
  if (!s.startsWith('/') || s.startsWith('//')) return '/';
  const path = s.split('?')[0].split('#')[0].replace(/\/+$/, '').toLowerCase() || '/';
  if (AUTH_PAGES.includes(path)) return '/';
  return s;
}

router.beforeEach((to) => {
  // 需登录页面：无令牌才拦截（资料是否完整不影响通行，避免登录↔注册死循环）
  if (to.meta.auth && !isLoggedIn()) return { path: '/login', query: { redirect: to.fullPath } };
  // 已登录用户访问登录/注册入口：回到净化后的目标页或首页
  if (AUTH_PAGES.includes(to.path) && isLoggedIn()) return safeRedirect(to.query.redirect);
});

// 页面标题随路由变化（审计 P2-1）
router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} · 野邻` : '野邻 WildNeighbor';
});

export default router;
