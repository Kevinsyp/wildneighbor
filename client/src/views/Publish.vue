<template>
  <div class="page">
    <van-nav-bar :title="form.type === 1 ? '记录Ta' : form.type === 2 ? '随手记' : '遇见Ta'" left-arrow @click-left="goBack" />

    <!-- 类型选择：统一 44px 绿底白图标容器 + 整卡按态 -->
    <div v-if="!form.type" class="type-select">
      <div class="type-card wn-card" @click="chooseType(1)">
        <div class="type-icon"><van-icon name="photograph" size="24" /></div>
        <div class="type-text">
          <div class="t">记录Ta</div>
          <div class="d">关联或创建一条动物档案，进入它的时间线、图片集与地图点位。需选择位置并评分。</div>
        </div>
      </div>
      <div class="type-card wn-card" @click="chooseType(2)">
        <div class="type-icon"><van-icon name="edit" size="24" /></div>
        <div class="type-text">
          <div class="t">随手记</div>
          <div class="d">不关联档案的普通内容，位置可选，仅进入首页与论坛。</div>
        </div>
      </div>
      <div v-if="draftCount" class="wn-tip" style="text-align:center;margin-top:12px;">草稿箱有 {{ draftCount }} 条草稿，可在「我的」中继续编辑</div>
    </div>

    <!-- 表单 -->
    <div v-else class="form">
      <div class="wn-card block">
        <van-uploader v-model="fileList" :after-read="onRead" :max-count="20" :before-read="beforeRead" accept="image/*,video/mp4" multiple />
        <div class="wn-tip" style="padding:0 4px;">最多20张图片（自动压缩）或1条视频，均可不传</div>
        <!-- 上传失败项：可单项重试或删除，未处理完不允许发布（审计 P1-11） -->
        <div v-for="(f, i) in failedFiles" :key="'fail' + i" class="failed-item">
          <van-icon name="warning-o" color="#E5484D" />
          <span class="fname">{{ f.file?.name || '文件' }} 上传失败</span>
          <van-button size="mini" plain type="primary" :loading="f.status === 'uploading'" @click="retryFile(f)">重试</van-button>
          <van-button size="mini" plain @click="removeFile(f)">删除</van-button>
        </div>
      </div>

      <div class="wn-card block">
        <van-field v-model="form.title" label="标题" placeholder="选填，30字内" maxlength="30" />
        <van-field v-model="form.content" type="textarea" rows="4" autosize label="正文" placeholder="记录你遇到的它…（必填，1000字内）" maxlength="1000" show-word-limit required />
      </div>

      <div class="wn-card block">
        <div class="row-label">标签 <span class="wn-tip">最多5个，单个12字内</span></div>
        <div class="tags">
          <span v-for="(t, i) in form.tags" :key="i" class="wn-tag closable">#{{ t }}<van-icon name="cross" size="10" @click="form.tags.splice(i, 1)" /></span>
          <van-field v-if="form.tags.length < 5" v-model="tagInput" class="tag-input" placeholder="+ 添加标签" @keyup.enter="addTag" />
          <van-button v-if="tagInput.trim()" size="mini" type="primary" plain @click="addTag">添加</van-button>
        </div>
      </div>

      <div class="wn-card block">
        <van-cell :title="form.location ? form.location.label || form.location.name : '选择位置'" :label="form.type === 1 ? '记录Ta必填 · 四级位置标签' : '选填'" is-link :required="form.type === 1" @click="locVisible = true">
          <template #icon><van-icon name="location-o" style="margin-right:6px;" color="#1FA67A" /></template>
        </van-cell>
        <van-cell title="公开位置" label="关闭后对外只显示到城市级，地图点位降级">
          <template #right-icon><van-switch v-model="form.location_show" :active-value="1" :inactive-value="0" size="22" /></template>
        </van-cell>
      </div>

      <!-- 记录Ta：档案关联 -->
      <template v-if="form.type === 1">
        <div class="wn-card block">
          <div class="row-label">它是？</div>
          <div class="opts">
            <span v-for="c in categories" :key="c.v" class="opt" :class="{ active: form.category === c.v }" @click="setCategory(c.v)">{{ c.label }}</span>
          </div>
          <van-field v-if="form.category === 5" v-model="form.custom_species" label="物种/俗称" placeholder="如：松鼠、刺猬（12字内）" maxlength="12" />
        </div>

        <div class="wn-card block">
          <div class="row-label">它的档案 <span class="wn-tip">先选位置与类别，系统推荐附近同类档案</span></div>
          <div v-if="selectedAnimal" class="animal-selected" @click="openCandidates">
            <img :src="selectedAnimal.cover_url" />
            <div class="info">
              <div class="name">{{ selectedAnimal.primary_name }}</div>
              <div class="wn-tip">均分 {{ selectedAnimal.rating_avg }} · {{ timeAgo(selectedAnimal.last_record_at) }}有记录</div>
            </div>
            <van-button size="mini" plain type="primary" @click.stop="openCandidates">更换</van-button>
          </div>
          <div v-else-if="newAnimal" class="animal-selected new" @click="animalFormVisible = true">
            <img :src="newAnimal.cover_url" />
            <div class="info">
              <div class="name">{{ newAnimal.name }}<span class="wn-tag">新朋友 · 待建档</span></div>
              <div class="wn-tip">{{ TEMPER_LABEL[newAnimal.temper] }}{{ newAnimal.health ? ' · ' + HEALTH_LABEL[newAnimal.health] : '' }}</div>
            </div>
            <van-button size="mini" plain type="primary" @click.stop="animalFormVisible = true">修改</van-button>
          </div>
          <van-button v-else block plain type="primary" icon="search" :disabled="!form.category || !form.location" @click="openCandidates">
            {{ !form.category ? '请先选择它是谁' : !form.location ? '请先选择位置' : '选择已有档案 / 建立新档案' }}
          </van-button>
        </div>

        <div class="wn-card block">
          <div class="row-label">评价与评分~ <span class="req">必填</span></div>
          <div class="rating-row">
            <van-slider v-model="form.rating" :min="0" :max="5" :step="0.5" bar-height="6px" active-color="#1FA67A" style="flex:1;" />
            <b class="score">{{ form.rating.toFixed(1) }}</b>
          </div>
          <div class="wn-tip rating-note">评分语义固定为「该个体当前的亲人性与可接近程度」，不评价动物好坏</div>
          <van-field v-model="form.rating_content" type="textarea" rows="2" autosize placeholder="文字评价（选填，200字内），将单独展示在档案页" maxlength="200" show-word-limit />
        </div>

        <div class="wn-card block">
          <div class="row-label">本次观察状态 <span class="wn-tip">选填，用于档案健康/性格汇总</span></div>
          <div class="opts">
            <span v-for="(t, k) in HEALTH_LABEL" :key="k" class="opt" :class="{ active: form.animal_health === Number(k) }" @click="form.animal_health = form.animal_health === Number(k) ? null : Number(k)">{{ t }}</span>
          </div>
          <div class="opts" style="margin-top:8px;">
            <span v-for="(t, k) in TEMPER_LABEL" :key="k" class="opt" :class="{ active: form.animal_temper === Number(k) }" @click="form.animal_temper = form.animal_temper === Number(k) ? null : Number(k)">{{ t }}</span>
          </div>
        </div>
      </template>

      <div class="wn-card block">
        <div class="row-label">可见范围</div>
        <van-radio-group v-model="form.visibility" direction="horizontal">
          <van-radio :name="3" icon-size="16">所有人</van-radio>
          <van-radio :name="2" icon-size="16">好友</van-radio>
          <van-radio :name="1" icon-size="16">仅自己</van-radio>
        </van-radio-group>
        <div class="wn-tip" style="margin-top:6px;">{{ visibilityTip }}</div>
      </div>

      <div class="submit-area">
        <van-button type="primary" block round size="large" :loading="submitting" :disabled="!userLoaded" @click="submit">发布</van-button>
        <div class="wn-tip" style="text-align:center;margin-top:8px;">{{ userLoaded ? '内容自动保存草稿 · 发布后经内容审核展示' : '正在同步你的隐私设置…' }}</div>
      </div>
    </div>

    <LocationPicker v-model:show="locVisible" :city-id="form.location?.city_id" :city-name="form.location?.city_name" @select="onLocationSelect" />

    <!-- 档案候选 -->
    <van-popup v-model:show="candidateVisible" position="bottom" round :style="{ height: '70%' }">
      <div class="head"><b>附近的{{ CATEGORY_LABEL[form.category] }}档案</b><van-icon name="cross" @click="candidateVisible = false" /></div>
      <div class="wn-tip" style="padding:0 16px 8px;">{{ candidateRadius }}米内按距离排序 · 请人工确认是否为同一只</div>
      <div class="cand-list">
        <div v-for="a in candidates" :key="a.id" class="cand" @click="pickAnimal(a)">
          <img :src="a.cover_url" />
          <div class="info">
            <div class="name">{{ a.primary_name }}<span class="wn-tag">{{ a.distance }}米</span></div>
            <div class="wn-tip">{{ TEMPER_LABEL[a.dominant_temper] }} · 最近记录 {{ timeAgo(a.last_record_at) }} · 均分 {{ a.rating_avg }}</div>
          </div>
          <van-icon name="arrow" color="#999999" />
        </div>
        <div v-if="!candidates.length" class="wn-empty" style="padding:24px 0;">附近暂无同类档案</div>
      </div>
      <div class="foot">
        <van-button type="primary" block round @click="candidateVisible = false; animalFormVisible = true">都不是，它是新朋友</van-button>
      </div>
    </van-popup>

    <AnimalForm v-model:show="animalFormVisible" :category="form.category" :cover-options="uploadedImages" :initial="newAnimal" @confirm="onNewAnimal" />
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast, showSuccessToast, showConfirmDialog } from 'vant';
import { request, uploadFile, uuid } from '../api.js';
import { store, fetchMe, setLocation, TEMPER_LABEL, HEALTH_LABEL, CATEGORY_LABEL, timeAgo } from '../store.js';
import { compressImage } from '../geo.js';
import LocationPicker from '../components/LocationPicker.vue';
import AnimalForm from '../components/AnimalForm.vue';

const route = useRoute();
const router = useRouter();

const categories = [
  { v: 1, label: '小咪（猫）' }, { v: 2, label: '小汪（狗）' }, { v: 3, label: '小啾（鸟）' },
  { v: 4, label: '昆虫' }, { v: 5, label: '自定义' },
];

// 隐私保守初始化（审计 P0-2）：冷启动 store.user 为空时按「仅自己可见 + 不公开位置」，
// fetchMe 成功后再回填用户真实默认值，绝不以公开默认覆盖用户隐私设置。
const form = reactive({
  type: null, title: '', content: '', tags: [],
  location: null, location_show: store.user?.default_location_show ?? 0,
  visibility: store.user?.default_visibility ?? 1,
  category: null, custom_species: '',
  rating: 4, rating_content: '', animal_health: null, animal_temper: null,
});
const userLoaded = ref(!!store.user);
const fileList = ref([]);
const tagInput = ref('');
const locVisible = ref(false);
const candidateVisible = ref(false);
const animalFormVisible = ref(false);
const candidates = ref([]);
const candidateRadius = ref(500);
const selectedAnimal = ref(null);
const newAnimal = ref(null);
const submitting = ref(false);
const draftId = ref(null);
const draftCount = ref(0);
let submitUuid = null;
let submitted = false;
let draftTimer = null;
let restoring = false;

const uploadedImages = computed(() => fileList.value.filter(f => f.url && f.media_type !== 2).map(f => f.url));
const failedFiles = computed(() => fileList.value.filter(f => f.status === 'failed'));
const visibilityTip = computed(() => ({
  1: '仅自己可见：不进首页、论坛、地图与档案聚合，评分不计入均分',
  2: '好友可见：互相关注的好友可见，不进公共论坛、地图与档案聚合',
  3: '所有人可见：进首页、论坛、地图与档案聚合，评分计入均分',
}[form.visibility]));

function chooseType(t) { form.type = t; }
function setCategory(v) {
  form.category = v;
  selectedAnimal.value = null;
  newAnimal.value = null;
}

function beforeRead(file) {
  const files = Array.isArray(file) ? file : [file];
  for (const f of files) {
    if (f.size > 20 * 1024 * 1024) { showToast('文件超过20MB'); return false; }
  }
  return true;
}

async function uploadItem(item) {
  item.status = 'uploading';
  item.message = '压缩上传中';
  try {
    const isVideo = item.file.type.startsWith('video/');
    const payload = isVideo ? item.file : await compressImage(item.file);
    const d = await uploadFile(payload);
    item.url = d.url;
    item.media_type = d.media_type;
    item.size = d.size;
    item.status = 'done';
    item.message = '';
  } catch {
    item.status = 'failed';
    item.message = '上传失败';
  }
}
async function onRead(file) {
  const items = Array.isArray(file) ? file : [file];
  for (const item of items) await uploadItem(item);
}
function retryFile(f) { uploadItem(f); }
function removeFile(f) {
  const i = fileList.value.indexOf(f);
  if (i >= 0) fileList.value.splice(i, 1);
}

function addTag() {
  const t = tagInput.value.trim().replace(/^#/, '');
  if (!t) return;
  if ([...t].length > 12) return showToast('单个标签12字内');
  if (form.tags.includes(t)) return showToast('标签已存在');
  if (form.tags.length >= 5) return showToast('最多5个标签');
  form.tags.push(t);
  tagInput.value = '';
}

function onLocationSelect(loc) {
  form.location = loc;
  if (loc.city_id) setLocation({
    lng: loc.lng || store.location.lng, lat: loc.lat || store.location.lat,
    city_id: loc.city_id, city_name: loc.city_name,
    district_id: loc.district_id || null, district_name: loc.district_name || null,
  });
  selectedAnimal.value = null;
  newAnimal.value = null;
}

async function openCandidates() {
  if (!form.category || !form.location) return showToast('请先选择类别与位置');
  const lng = form.location.lng || store.location.lng;
  const lat = form.location.lat || store.location.lat;
  try {
    const d = await request(`/animals/candidates?lng=${lng}&lat=${lat}&category=${form.category}`);
    candidates.value = d.list;
    candidateRadius.value = d.radius;
    candidateVisible.value = true;
  } catch {}
}

function pickAnimal(a) {
  selectedAnimal.value = a;
  newAnimal.value = null;
  candidateVisible.value = false;
}
function onNewAnimal(data) {
  newAnimal.value = data;
  selectedAnimal.value = null;
}

// ---- 草稿自动保存 ----
function snapshot() {
  return {
    form: { ...form }, fileList: fileList.value.map(f => ({ url: f.url, media_type: f.media_type, size: f.size, status: f.status })),
    selectedAnimal: selectedAnimal.value, newAnimal: newAnimal.value,
  };
}
async function saveDraft(silent = true) {
  if (!form.type || (!form.content.trim() && !fileList.value.length)) return;
  try {
    const d = await request('/drafts', {
      method: 'POST', silent,
      body: { id: draftId.value, type: form.type, payload: snapshot(), animal_id: selectedAnimal.value?.id || null },
    });
    draftId.value = d.id;
  } catch {}
}
watch([form, fileList], () => {
  if (restoring || submitted || !form.type) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => saveDraft(), 2000);
}, { deep: true });

async function restoreDraft(id) {
  restoring = true;
  try {
    const d = await request('/drafts');
    const draft = d.list.find(x => x.id === Number(id));
    if (draft) {
      Object.assign(form, draft.payload.form);
      fileList.value = (draft.payload.fileList || []).filter(f => f.url).map(f => ({ ...f, status: 'done', message: '' }));
      selectedAnimal.value = draft.payload.selectedAnimal || null;
      newAnimal.value = draft.payload.newAnimal || null;
      draftId.value = draft.id;
      showSuccessToast('已恢复草稿');
    }
  } catch {} finally { setTimeout(() => { restoring = false; }, 500); }
}

async function goBack() {
  if (form.content.trim() || fileList.value.length) {
    await saveDraft(false);
    showToast('已存入草稿箱');
  }
  smartBack(router, '/');
}
onBeforeRouteLeave(() => { if (!submitting.value && !submitted) saveDraft(); });

// ---- 发布（审计 P1-8：建档并入发帖事务；P1-9：40901 二次确认；P1-11：失败拦截）----
async function submit() {
  if (!userLoaded.value) return showToast('正在同步你的隐私设置，请稍候');
  if (!form.content.trim()) return showToast('正文不能为空');
  if (fileList.value.some(f => f.status === 'uploading')) return showToast('图片上传中，请稍候');
  if (failedFiles.value.length) return showToast('有文件上传失败，请重试或删除后再发布');
  if (form.type === 1) {
    if (!form.location) return showToast('记录Ta必须选择位置');
    if (!form.category) return showToast('请选择它是谁');
    if (form.category === 5 && !form.custom_species.trim()) return showToast('请填写物种或俗称');
    if (!selectedAnimal.value && !newAnimal.value) return showToast('请关联档案或建立新档案');
  }
  submitting.value = true;
  if (!submitUuid) submitUuid = uuid();
  const media = fileList.value.filter(f => f.url && f.status === 'done')
    .map(f => ({ url: f.url, media_type: f.media_type || 1, size: f.size }));
  const body = {
    uuid: submitUuid, type: form.type, title: form.title || undefined, content: form.content,
    media, tags: form.tags, location_id: form.location?.id, lng: form.location?.lng, lat: form.location?.lat,
    location_show: form.location_show, visibility: form.visibility,
    animal_id: selectedAnimal.value?.id || undefined, rating: form.type === 1 ? form.rating : undefined,
    rating_content: form.rating_content || undefined,
    animal_health: form.animal_health, animal_temper: form.animal_temper,
    draft_id: draftId.value,
  };
  // 新档案资料随发帖一起提交，服务端在同一事务内建档，失败不留孤儿档案
  if (newAnimal.value) {
    body.new_animal = {
      category: form.category, custom_species: form.custom_species || newAnimal.value.custom_species,
      name: newAnimal.value.name, cover_url: newAnimal.value.cover_url,
      location_id: form.location.id, lng: form.location.lng, lat: form.location.lat,
      temper: newAnimal.value.temper, health: newAnimal.value.health,
    };
  }
  try {
    let d;
    try {
      d = await request('/posts', { method: 'POST', silent: true, body });
    } catch (e) {
      if (e.code === 40901) {
        // 重复内容：弹确认后带 confirm_duplicate=1 与同一幂等号重发
        try {
          await showConfirmDialog({ title: '重复内容提醒', message: e.message, confirmButtonText: '继续发布', cancelButtonText: '再想想' });
        } catch { submitting.value = false; return; }
        d = await request('/posts', { method: 'POST', body: { ...body, confirm_duplicate: 1 } });
      } else throw e;
    }
    if (draftId.value) request(`/drafts/${draftId.value}`, { method: 'DELETE', silent: true }).catch(() => {});
    submitted = true;
    clearTimeout(draftTimer);
    showSuccessToast(d.under_review ? '已提交，内容审核中（仅自己可见）' : '发布成功');
    submitting.value = false;
    // push 保留发帖页历史：详情页返回可回到发帖页继续发布
    router.push(`/post/${d.id}`);
  } catch (e) {
    submitting.value = false;
    if (e.code !== 40901) saveDraft(false);
  }
}

onMounted(async () => {
  // P0-2：先同步本人资料再允许发布；冷启动按保守隐私值初始化，成功后回填用户默认值
  if (!store.user && store.token) {
    const { user, status } = await fetchMe();
    if (status === 'ok' && user) {
      // 用户尚未手动改过（仍为保守初始值）才回填，避免覆盖用户刚做的选择
      if (form.visibility === 1) form.visibility = user.default_visibility ?? 3;
      if (form.location_show === 0) form.location_show = user.default_location_show ?? 1;
    }
  }
  userLoaded.value = true;
  // P1-10：档案页「记录Ta的新动态」带 animal_id/type 深链，预置类型与档案
  const qAnimal = Number(route.query.animal_id);
  if (Number(route.query.type) === 1 || qAnimal) {
    form.type = 1;
    if (qAnimal) {
      try {
        const a = await request(`/animals/${qAnimal}`, { silent: true });
        selectedAnimal.value = a;
        form.category = a.category;
        if (a.category === 5 && a.custom_species) form.custom_species = a.custom_species;
      } catch {}
    }
  }
  if (route.query.draft) restoreDraft(route.query.draft);
  try {
    const d = await request('/drafts', { silent: true });
    draftCount.value = d.list.length;
  } catch {}
});
</script>

<style scoped>
/* 入口：两张大圆角白卡上下排列 */
.type-select { padding: 28px 20px; display: flex; flex-direction: column; gap: 16px; }
.type-card {
  display: flex; align-items: center; gap: 16px; padding: 22px 20px;
  border-radius: 20px; cursor: pointer; transition: background-color var(--wn-ease);
  box-shadow: var(--wn-shadow-card);
}
.type-card:active { background: var(--wn-press); }
/* 左侧绿色圆角方块图标 */
.type-icon {
  width: 52px; height: 52px; border-radius: 16px; flex-shrink: 0;
  background: var(--wn-primary); color: #fff;
  display: flex; align-items: center; justify-content: center;
  box-shadow: 0 4px 10px rgba(31, 166, 122, 0.22);
}
.type-text { flex: 1; min-width: 0; }
.type-card .t { font-size: 17px; font-weight: 700; color: var(--wn-text); line-height: 1.35; margin-bottom: 6px; }
.type-card .d {
  font-size: 13px; color: var(--wn-text-sub); line-height: 1.6;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.failed-item { display: flex; align-items: center; gap: 8px; padding: 8px 4px 0; font-size: 13px; }
.failed-item .fname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--wn-danger); }
.form { padding: 8px 16px; display: flex; flex-direction: column; gap: 8px; }
.block { padding: 12px; }
.row-label { font-size: 14px; font-weight: 500; margin-bottom: 8px; display: flex; align-items: center; gap: 6px; }
.req { color: var(--wn-danger); font-size: 12px; }
.tags { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.wn-tag.closable { display: inline-flex; align-items: center; gap: 4px; }
.tag-input { flex: 1; min-width: 120px; padding: 4px 8px; background: var(--wn-bg); border-radius: var(--wn-radius-chip); }
.opts { display: flex; flex-wrap: wrap; gap: 8px; }
.opt { font-size: 13px; padding: 6px 12px; border-radius: 16px; background: var(--wn-bg); color: var(--wn-text-sub); cursor: pointer; border: 1px solid transparent; transition: background-color var(--wn-ease), color var(--wn-ease); }
.opt.active { background: var(--wn-primary-light); color: var(--wn-primary-dark); border-color: var(--wn-primary); font-weight: 500; }
.animal-selected { display: flex; align-items: center; gap: 12px; padding: 8px; background: var(--wn-primary-light); border-radius: var(--wn-radius); cursor: pointer; }
.animal-selected img { width: 48px; height: 48px; border-radius: var(--wn-radius-chip); object-fit: cover; }
.animal-selected .info { flex: 1; min-width: 0; }
.animal-selected .name { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.rating-row { display: flex; align-items: center; gap: 16px; padding: 8px 4px 4px; }
.score { font-size: 20px; color: var(--wn-primary-dark); min-width: 40px; text-align: right; }
.rating-note { margin: 8px 0; }
.submit-area { padding: 8px 0 24px; }
.head { display: flex; justify-content: space-between; align-items: center; padding: 16px; font-size: 16px; }
.cand-list { flex: 1; overflow-y: auto; padding: 0 12px; max-height: 46vh; }
.cand { display: flex; align-items: center; gap: 12px; padding: 10px 6px; border-bottom: 0.5px solid var(--wn-line); cursor: pointer; }
.cand img { width: 52px; height: 52px; border-radius: var(--wn-radius); object-fit: cover; }
.cand .info { flex: 1; min-width: 0; }
.cand .name { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.foot { padding: 12px 16px calc(12px + var(--wn-safe-bottom)); border-top: 0.5px solid var(--wn-line); }
</style>