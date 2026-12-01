<template>
  <div class="page-no-tab">
    <van-nav-bar title="求助专区" left-arrow @click-left="smartBack(router, '/forum')">
      <template #right>
        <span class="mine-link" @click="openMine">我的求助</span>
      </template>
    </van-nav-bar>

    <van-notice-bar left-icon="info-o" wrapable
      text="求助请同步联系本地救助组织或属地管理部门，平台不承诺救助结果。紧急伤病请优先联系附近宠物医院。" />

    <div class="help-actions">
      <van-button round type="primary" size="small" icon="plus" @click="needLogin() || (publishVisible = true)">发布求助</van-button>
      <van-button round plain size="small" icon="phone-o" @click="tab = 'orgs'; loadOrgs()">救助机构名录</van-button>
    </div>

    <van-tabs v-model:active="tab" @change="onTab">
      <van-tab title="待救助" name="list" />
      <van-tab title="机构名录" name="orgs" />
    </van-tabs>

    <!-- 待救助列表（审计 P1-24：分页 + 城市/紧急度筛选） -->
    <div v-if="tab === 'list'">
      <div class="filter-row">
        <span class="filter-chip" :class="{ on: !urgency }" @click="setUrgency(0)">全部</span>
        <span v-for="(label, k) in URGENCY" :key="k" class="filter-chip" :class="{ on: urgency === Number(k) }" @click="setUrgency(Number(k))">{{ label }}</span>
      </div>
      <div class="filter-row city-scroll">
        <span class="filter-chip" :class="{ on: !cityId }" @click="setCity(0)">全部城市</span>
        <span v-for="c in cities" :key="c.id" class="filter-chip" :class="{ on: cityId === c.id }" @click="setCity(c.id)">{{ c.name }}</span>
      </div>

      <van-list v-model:loading="loading" v-model:error="listError" :finished="finished"
        finished-text="没有更多了" error-text="加载失败，点击重试" @load="loadMore">
        <div class="help-list">
          <div v-for="h in list" :key="h.id" class="wn-card help-card" @click="openDetail(h)">
            <div class="h-head">
              <span class="wn-tag" :class="'ug-' + h.urgency">{{ h.urgency_label }}</span>
              <span class="wn-tag st">{{ h.status_label }}</span>
              <span v-if="h.city" class="wn-tip">{{ h.city.name }}</span>
              <span class="wn-tip">{{ timeAgo(h.created_at) }}</span>
            </div>
            <div class="h-desc">{{ h.description }}</div>
            <div v-if="h.images.length" class="h-imgs">
              <img v-for="(img, i) in h.images" :key="i" :src="img" @click.stop="preview(h.images, i)" />
            </div>
            <div class="h-meta wn-tip">
              <span v-if="h.location || h.address"><van-icon name="location-o" /> {{ h.address || h.location?.name }}</span>
              <span><van-icon name="user-o" /> {{ h.user?.nickname }}</span>
              <span v-if="h.claimed_by" class="claimed-tip"><van-icon name="friends-o" /> {{ h.claimed_by.nickname }} 认领中</span>
            </div>
            <div class="h-foot" @click.stop>
              <span class="h-contact wn-tip"><van-icon name="phone-o" /> {{ h.contact }}</span>
              <template v-if="h.is_mine && h.status !== 3 && h.status !== 4">
                <van-button v-if="h.status === 1" size="mini" round plain @click="setStatus(h, 2)">救助中</van-button>
                <van-button size="mini" round type="primary" @click="setStatus(h, 3)">已解决</van-button>
              </template>
              <template v-else-if="!h.is_mine && (h.status === 1 || h.status === 2)">
                <van-button v-if="!h.claimed_by" size="mini" round plain type="primary" :disabled="h._pending" @click="claim(h)">认领救助</van-button>
                <van-button size="mini" round type="primary" :disabled="h.contact_state === 'pending'" @click="contact(h)">
                  {{ h.contact_state === 'pending' ? '待同意' : h.contact_state === 'chat' ? '私信' : '联系' }}
                </van-button>
              </template>
            </div>
          </div>
        </div>
        <div v-if="finished && !list.length && !listError" class="wn-empty">暂无待救助信息，愿每个小生命都被温柔以待</div>
      </van-list>
    </div>

    <!-- 机构名录（审计 P2-13：城市字典化 + 错误态） -->
    <div v-else class="help-list">
      <div class="filter-row city-scroll">
        <span class="filter-chip" :class="{ on: !orgCity }" @click="orgCity = 0; loadOrgs()">全部</span>
        <span v-for="c in cities" :key="c.id" class="filter-chip" :class="{ on: orgCity === c.id }" @click="orgCity = c.id; loadOrgs()">{{ c.name }}</span>
      </div>
      <div v-if="orgError" class="wn-empty">
        <van-icon name="warn-o" size="40" style="color:#CCCCCC;" />
        <div style="margin-top:10px;">名录加载失败，请检查网络</div>
        <van-button size="small" round type="primary" style="margin-top:12px;" @click="loadOrgs">重试</van-button>
      </div>
      <template v-else>
        <div v-for="o in orgs" :key="o.id" class="wn-card org-card">
          <div class="o-name">{{ o.name }}<span v-if="o.verified" class="wn-tag">已认证</span><span v-else class="wn-tag unv">待核实</span></div>
          <div v-if="o.scope" class="wn-tip o-scope">{{ o.scope }}</div>
          <div v-if="o.address" class="wn-tip"><van-icon name="location-o" /> {{ o.address }}</div>
          <div class="o-foot">
            <span v-if="o.phone" class="o-phone"><van-icon name="phone-o" /> {{ o.phone }}</span>
            <van-button v-if="o.phone" size="mini" round type="primary" tag="a" :href="`tel:${o.phone}`">拨打</van-button>
          </div>
        </div>
        <div v-if="orgLoaded && !orgs.length" class="wn-empty">该城市暂无收录机构，可联系属地管理部门</div>
      </template>
      <div class="wn-tip org-notice">{{ orgNotice }}</div>
    </div>

    <!-- 求助详情（审计 P1-25：认领/跟进/联系的操作入口） -->
    <van-popup v-model:show="detailVisible" position="bottom" round :style="{ height: '82%' }">
      <div class="pub-panel">
        <div class="pub-title">求助详情</div>
        <div class="pub-body">
          <div v-if="detailLoading" class="state-wrap"><van-loading size="24">加载中…</van-loading></div>
          <div v-else-if="detailError" class="wn-empty">
            <van-icon name="warn-o" size="40" style="color:#CCCCCC;" />
            <div style="margin-top:10px;">{{ detailError }}</div>
            <van-button size="small" round type="primary" style="margin-top:12px;" @click="loadDetail(detailId)">重试</van-button>
          </div>
          <template v-else-if="detail">
            <div class="h-head">
              <span class="wn-tag" :class="'ug-' + detail.urgency">{{ detail.urgency_label }}</span>
              <span class="wn-tag st">{{ detail.status_label }}</span>
              <span v-if="detail.audit_label" class="wn-tag audit">{{ detail.audit_label }}</span>
              <span class="wn-tip">{{ timeAgo(detail.created_at) }}</span>
            </div>
            <div class="h-desc">{{ detail.description }}</div>
            <div v-if="detail.images.length" class="h-imgs">
              <img v-for="(img, i) in detail.images" :key="i" :src="img" @click="preview(detail.images, i)" />
            </div>
            <div class="h-meta wn-tip">
              <span v-if="detail.city">{{ detail.city.name }}</span>
              <span v-if="detail.location || detail.address"><van-icon name="location-o" /> {{ detail.address || detail.location?.name }}</span>
            </div>
            <div class="d-pub" @click="$router.push(`/user/${detail.user.id}`)">
              <img v-if="detail.user?.avatar_url" :src="detail.user.avatar_url" class="d-avatar" />
              <span v-else class="avatar-fallback d-avatar">{{ detail.user?.nickname?.[0] }}</span>
              <span class="d-name">{{ detail.user?.nickname }}</span>
              <span class="wn-tip">发布者</span>
            </div>
            <div class="d-contact"><van-icon name="phone-o" /> {{ detail.contact }}</div>

            <!-- 认领与跟进 -->
            <div class="sec-title">救助进展</div>
            <div v-if="detail.claimed_by" class="claim-line">
              <van-icon name="friends-o" /> {{ detail.claimed_by.nickname }} 于 {{ timeAgo(detail.claimed_at) }}认领
            </div>
            <div v-if="detail.claims.length" class="claims">
              <div v-for="c in detail.claims" :key="c.id" class="claim-item">
                <span class="claim-who">{{ c.user.nickname }}</span>
                <span class="claim-note">{{ c.note }}</span>
                <span class="wn-tip">{{ timeAgo(c.created_at) }}</span>
              </div>
            </div>
            <div v-else class="wn-tip">还没有跟进记录</div>
            <div v-if="canFollow" class="follow-row">
              <van-field v-model="followNote" placeholder="记录救助进展…" maxlength="200" class="follow-input" />
              <van-button size="small" round type="primary" :loading="followPending" @click="addFollow">跟进</van-button>
            </div>

            <!-- 操作区 -->
            <div class="d-actions">
              <template v-if="detail.is_mine">
                <template v-if="detail.status === 1 || detail.status === 2">
                  <van-button v-if="detail.status === 1" size="small" round plain @click="setStatus(detail, 2)">救助中</van-button>
                  <van-button size="small" round type="primary" @click="setStatus(detail, 3)">已解决</van-button>
                  <van-button size="small" round plain type="danger" @click="setStatus(detail, 4)">关闭</van-button>
                </template>
              </template>
              <template v-else-if="detail.status === 1 || detail.status === 2">
                <van-button v-if="!detail.claimed_by" size="small" round type="primary" :loading="claimPending" @click="claim(detail, true)">认领救助</van-button>
                <van-button v-else-if="detail.is_claimer" size="small" round plain type="danger" :loading="claimPending" @click="unclaim">放弃认领</van-button>
                <van-button size="small" round :type="detail.contact_state === 'chat' ? 'primary' : 'default'"
                  :disabled="detail.contact_state === 'pending'" @click="contact(detail, true)">
                  {{ detail.contact_state === 'pending' ? '申请待同意' : detail.contact_state === 'chat' ? '私信发布者' : '申请联系' }}
                </van-button>
              </template>
            </div>
          </template>
        </div>
      </div>
    </van-popup>

    <!-- 发布求助 -->
    <van-popup v-model:show="publishVisible" position="bottom" round :style="{ height: '82%' }">
      <div class="pub-panel">
        <div class="pub-title">发布求助</div>
        <div class="pub-body">
          <van-field label="紧急程度" input-align="right">
            <template #input>
              <van-radio-group v-model="form.urgency" direction="horizontal" shape="dot">
                <van-radio v-for="(label, k) in URGENCY" :key="k" :name="Number(k)">{{ label }}</van-radio>
              </van-radio-group>
            </template>
          </van-field>
          <van-field v-model="form.description" rows="3" autosize type="textarea" maxlength="500" show-word-limit
            label="情况说明" placeholder="描述动物状况、发现时间、需要的帮助…" />
          <van-field v-model="form.address" label="位置描述" placeholder="如：翠苑小区门口" maxlength="120" input-align="right" />
          <van-field v-model="form.contact" label="联系方式" placeholder="选填，仅认领者可见" maxlength="64" input-align="right" />
          <div class="up-wrap">
            <div class="up-label">现场照片（最多6张）</div>
            <van-uploader v-model="fileList" :after-read="onRead" :max-count="6" accept="image/*" multiple />
          </div>
          <van-button round block type="primary" :loading="submitting" @click="submit">提交求助</van-button>
        </div>
      </div>
    </van-popup>

    <!-- 我的求助 -->
    <van-popup v-model:show="mineVisible" position="bottom" round :style="{ height: '60%' }">
      <div class="pub-panel">
        <div class="pub-title">我的求助</div>
        <div class="pub-body">
          <div v-for="h in myList" :key="h.id" class="mine-row" @click="mineVisible = false; openDetail(h)">
            <div class="h-head">
              <span class="wn-tag" :class="'ug-' + h.urgency">{{ h.urgency_label }}</span>
              <span class="wn-tag st">{{ h.status_label }}</span>
              <span v-if="h.audit_label" class="wn-tag audit">{{ h.audit_label }}</span>
              <span class="wn-tip">{{ timeAgo(h.created_at) }}</span>
            </div>
            <div class="h-desc">{{ h.description }}</div>
            <div v-if="h.claimed_by" class="wn-tip claimed-tip"><van-icon name="friends-o" /> {{ h.claimed_by.nickname }} 认领中</div>
            <div v-if="h.status === 1 || h.status === 2" class="h-foot" style="justify-content:flex-end;" @click.stop>
              <van-button v-if="h.status === 1" size="mini" round plain @click="setStatus(h, 2, true)">救助中</van-button>
              <van-button size="mini" round type="primary" @click="setStatus(h, 3, true)">已解决</van-button>
              <van-button size="mini" round plain type="danger" @click="setStatus(h, 4, true)">关闭</van-button>
            </div>
          </div>
          <div v-if="!myList.length" class="wn-empty">还没有发布过求助</div>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast, showImagePreview, showConfirmDialog } from 'vant';
import { request, uploadFile } from '../api.js';
import { isLoggedIn, timeAgo } from '../store.js';
import { compressImage } from '../geo.js';
import { contactFlow } from '../contact.js';

const route = useRoute();
const router = useRouter();
const URGENCY = { 1: '受伤', 2: '被困', 3: '幼崽', 4: '走失宠物' };

const tab = ref('list');
const list = ref([]);
const loading = ref(false);
const finished = ref(false);
const listError = ref(false);
const offset = ref(0);
const urgency = ref(0);
const cityId = ref(0);
const cities = ref([]);
const orgs = ref([]);
const orgLoaded = ref(false);
const orgError = ref(false);
const orgCity = ref(0);
const orgNotice = ref('');

// ---- 列表分页与筛选（审计 P1-24）----
async function loadMore() {
  try {
    const d = await request(`/help-requests?urgency=${urgency.value}&city_id=${cityId.value}&offset=${offset.value}&limit=20`, { silent: true });
    list.value.push(...d.list);
    offset.value += d.list.length;
    finished.value = offset.value >= d.total;
    listError.value = false;
  } catch { listError.value = true; }
  loading.value = false;
}
function resetList() {
  list.value = [];
  offset.value = 0;
  finished.value = false;
  listError.value = false;
  loading.value = true;
  loadMore();
}
function setUrgency(u) { urgency.value = u; resetList(); }
function setCity(id) { cityId.value = id; resetList(); }

async function loadOrgs() {
  orgError.value = false;
  try {
    const d = await request(`/rescue-orgs?city_code=${orgCity.value || ''}`, { silent: true });
    orgs.value = d.list;
    orgNotice.value = d.notice;
  } catch { orgError.value = true; }
  orgLoaded.value = true;
}
function onTab() {
  if (tab.value === 'orgs' && !orgLoaded.value) loadOrgs();
}
function preview(images, i) { showImagePreview({ images, startPosition: i }); }

// ---- 详情（认领/跟进/联系）----
const detailVisible = ref(false);
const detail = ref(null);
const detailId = ref(0);
const detailLoading = ref(false);
const detailError = ref('');
const claimPending = ref(false);
const followNote = ref('');
const followPending = ref(false);
const canFollow = computed(() => detail.value && isLoggedIn() &&
  (detail.value.is_mine || detail.value.is_claimer) &&
  detail.value.status !== 3 && detail.value.status !== 4);

async function openDetail(h) {
  detailId.value = h.id;
  detailVisible.value = true;
  loadDetail(h.id);
}
async function loadDetail(id) {
  detailLoading.value = true;
  detailError.value = '';
  try { detail.value = await request(`/help-requests/${id}`, { silent: true }); }
  catch (e) { detailError.value = e.code === 40001 ? '求助不存在或已下架' : '加载失败，请检查网络后重试'; }
  detailLoading.value = false;
}
async function refreshAfterAction() {
  if (detailId.value) loadDetail(detailId.value);
  resetList();
  loadMine();
}

async function claim(h, fromDetail = false) {
  if (h._pending || claimPending.value) return;
  try {
    await showConfirmDialog({ title: '认领救助', message: '认领后你将成为救助人，可见发布者联系方式并记录跟进进展。确定认领吗？' });
  } catch { return; }
  h._pending = true; claimPending.value = true;
  try {
    await request(`/help-requests/${h.id}/claim`, { method: 'POST' });
    showToast('已认领，联系方式已可见');
    if (fromDetail) refreshAfterAction(); else { resetList(); loadMine(); }
  } catch { /* 提示已统一处理 */ }
  h._pending = false; claimPending.value = false;
}
async function unclaim() {
  if (claimPending.value) return;
  try { await showConfirmDialog({ title: '放弃认领', message: '放弃后求助将重新开放认领，确定吗？' }); } catch { return; }
  claimPending.value = true;
  try {
    await request(`/help-requests/${detail.value.id}/unclaim`, { method: 'POST' });
    showToast('已放弃认领');
    refreshAfterAction();
  } catch { /* 提示已统一处理 */ }
  claimPending.value = false;
}
async function addFollow() {
  const note = followNote.value.trim();
  if (!note) return showToast('请填写跟进内容');
  if (followPending.value) return;
  followPending.value = true;
  try {
    await request(`/help-requests/${detail.value.id}/claims`, { method: 'POST', body: { note } });
    followNote.value = '';
    loadDetail(detail.value.id);
  } catch { /* 提示已统一处理 */ }
  followPending.value = false;
}

async function contact(h, fromDetail = false) {
  const before = h.contact_state;
  const sent = await contactFlow({
    scene: 2, objectId: h.id, publisherId: h.user.id,
    contactState: before, contact: h.contact, router, redirect: route.fullPath,
  });
  if (sent) {
    h.contact_state = 'pending';
    if (fromDetail) loadDetail(h.id);
  }
}

// ---- 发布 ----
const publishVisible = ref(false);
const submitting = ref(false);
const fileList = ref([]);
const form = reactive({ urgency: 1, description: '', address: '', contact: '' });

function needLogin() {
  if (isLoggedIn()) return false;
  router.push({ path: '/login', query: { redirect: '/help' } });
  return true;
}
async function onRead(item) {
  item.status = 'uploading';
  try {
    const payload = await compressImage(item.file);
    const d = await uploadFile(payload);
    item.url = d.url;
    item.status = 'done';
  } catch { item.status = 'failed'; }
}
async function submit() {
  if (!form.description.trim()) return showToast('请填写情况说明');
  const images = fileList.value.filter(f => f.url).map(f => f.url);
  if (fileList.value.some(f => f.status === 'uploading')) return showToast('图片上传中，请稍候');
  submitting.value = true;
  try {
    const d = await request('/help-requests', {
      method: 'POST',
      body: {
        urgency: form.urgency, description: form.description.trim(),
        address: form.address.trim() || undefined, contact: form.contact.trim() || undefined,
        images: images.length ? images : undefined,
      },
    });
    showToast(d.under_review ? '已提交，审核通过后展示' : '求助已发布');
    publishVisible.value = false;
    form.description = ''; form.address = ''; form.contact = ''; fileList.value = [];
    resetList(); loadMine();
  } catch { /* 提示已统一处理 */ }
  submitting.value = false;
}

// ---- 状态 ----
async function setStatus(h, status, fromMine = false) {
  if (h._pending) return;
  if (status === 3) {
    try { await showConfirmDialog({ title: '确认已解决', message: '确认该求助已解决？' }); } catch { return; }
  }
  if (status === 4) {
    try { await showConfirmDialog({ title: '关闭求助', message: '关闭后不再展示，确定吗？' }); } catch { return; }
  }
  h._pending = true;
  try {
    await request(`/help-requests/${h.id}`, { method: 'PATCH', body: { status } });
    showToast('已更新');
    if (detailVisible.value && detailId.value === h.id) loadDetail(h.id);
    resetList();
    if (fromMine) loadMine();
  } catch { /* 提示已统一处理 */ }
  h._pending = false;
}

// ---- 我的求助 ----
const mineVisible = ref(false);
const myList = ref([]);
function openMine() {
  if (needLogin()) return;
  mineVisible.value = true;
  loadMine();
}
async function loadMine() {
  if (!isLoggedIn()) return;
  try { myList.value = (await request('/help-requests/mine', { silent: true })).list; } catch { /* 静默 */ }
}

onMounted(async () => {
  try { cities.value = (await request('/locations/cities', { silent: true })).list; } catch { /* 城市筛选降级为仅「全部」 */ }
  loadMine();
  // 消息中心跳转 /help?id=X 直达详情
  const qid = Number(route.query.id);
  if (qid) openDetail({ id: qid });
});
</script>

<style scoped>
.mine-link { font-size: 13px; color: var(--wn-primary-dark); }
.help-actions { display: flex; gap: 10px; padding: 10px 12px 4px; }
.help-list { padding: 10px; display: flex; flex-direction: column; gap: 10px; }
.help-card, .org-card { padding: 12px; }
.help-card { cursor: pointer; }
.h-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; flex-wrap: wrap; }
.h-head .wn-tip:last-child { margin-left: auto; }
.wn-tag.ug-1 { background: #FDECEE; color: #E5484D; }
.wn-tag.ug-2 { background: #FDF3E0; color: #C77E23; }
.wn-tag.ug-3 { background: #F5EFE0; color: #A08A4F; }
.wn-tag.ug-4 { background: #E9F0FA; color: #4A6FA5; }
.wn-tag.st { background: var(--wn-primary-light); color: var(--wn-primary-dark); }
.wn-tag.audit { background: #F5EFE0; color: #A08A4F; }
.h-desc { font-size: 14px; line-height: 1.6; word-break: break-word; }
.h-imgs { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.h-imgs img { width: 72px; height: 72px; object-fit: cover; border-radius: 6px; cursor: pointer; }
.h-meta { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 8px; }
.h-foot { display: flex; align-items: center; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
.h-contact { flex: 1; min-width: 0; }
.claimed-tip { color: var(--wn-primary-dark); }

.filter-row { display: flex; gap: 8px; padding: 8px 12px 0; flex-wrap: wrap; }
.city-scroll { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 4px; }
.city-scroll .filter-chip { flex-shrink: 0; }
.filter-chip { font-size: 12px; padding: 4px 12px; border-radius: 14px; background: #fff; color: var(--wn-text-sub); cursor: pointer; }
.filter-chip.on { background: var(--wn-primary); color: #fff; }
.o-name { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.o-name .wn-tag { margin: 0; }
.wn-tag.unv { background: #ECECEC; color: #666666; }
.o-scope { margin: 4px 0; }
.o-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 8px; }
.o-phone { font-size: 13px; color: var(--wn-primary-dark); }
.org-notice { padding: 4px 2px 12px; line-height: 1.6; }

.pub-panel { display: flex; flex-direction: column; height: 100%; }
.pub-title { font-size: 15px; font-weight: 600; text-align: center; padding: 14px; }
.pub-body { flex: 1; overflow-y: auto; padding: 0 12px 20px; }
.up-wrap { padding: 10px 16px; }
.up-label { font-size: 13px; color: var(--wn-text-sub); margin-bottom: 8px; }
.mine-row { padding: 10px 4px; border-bottom: 1px solid var(--wn-bg); cursor: pointer; }
.state-wrap { display: flex; justify-content: center; padding: 60px 0; }

.d-pub { display: flex; align-items: center; gap: 8px; margin-top: 10px; cursor: pointer; }
.d-avatar { width: 32px; height: 32px; border-radius: 50%; object-fit: cover; font-size: 14px; }
.d-name { font-size: 14px; font-weight: 600; }
.d-contact { margin-top: 8px; font-size: 13px; color: var(--wn-primary-dark); }
.sec-title { font-size: 14px; font-weight: 600; margin: 14px 0 8px; }
.claim-line { font-size: 13px; color: var(--wn-primary-dark); margin-bottom: 6px; }
.claims { display: flex; flex-direction: column; gap: 6px; }
.claim-item { display: flex; gap: 8px; font-size: 13px; align-items: baseline; }
.claim-who { color: var(--wn-primary-dark); flex-shrink: 0; }
.claim-note { flex: 1; word-break: break-word; }
.follow-row { display: flex; gap: 8px; align-items: center; margin-top: 10px; }
.follow-input { flex: 1; background: var(--wn-bg); border-radius: 8px; padding: 6px 10px; }
.d-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
</style>