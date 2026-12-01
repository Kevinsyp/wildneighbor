<template>
  <div class="page-no-tab">
    <van-nav-bar title="编辑资料" left-arrow @click-left="smartBack(router, '/me')" />

    <!-- 头像：居中大圆头像，右下角深绿小方块相机按钮（沿用原上传逻辑） -->
    <div class="avatar-block">
      <van-uploader :after-read="onAvatarRead" :max-count="1" reupload>
        <div class="avatar-wrap">
          <img v-if="form.avatar_url" :src="form.avatar_url" class="avatar" />
          <span v-else class="avatar-fallback avatar">{{ (form.nickname || '邻')[0] }}</span>
          <span class="cam-btn"><van-icon name="photograph" size="14" /></span>
        </div>
      </van-uploader>
      <div class="avatar-tip">点击头像更换照片</div>
    </div>

    <van-cell-group inset class="form-group wn-card">
      <!-- 昵称：左标签右值 -->
      <van-field v-model="form.nickname" label="昵称" placeholder="2—20个字符" maxlength="20"
        input-align="right" :rules="[{ required: true, message: '请填写昵称' }]" />
      <!-- 性别：三枚胶囊，选中深绿底白字，未选白底灰边 -->
      <van-field label="性别">
        <template #input>
          <div class="gender-chips">
            <span v-for="g in GENDERS" :key="g.v" class="g-chip" :class="{ on: form.gender === g.v }" @click="form.gender = g.v">{{ g.label }}</span>
          </div>
        </template>
      </van-field>
      <!-- 生日：右值 + 箭头，保留原选择器 -->
      <van-field :model-value="birthLabel" label="生日" placeholder="请选择年月日（须满14周岁）" input-align="right" is-link readonly @click="openBirthPicker" />
      <!-- 个性签名：右侧字数计数，数字加粗 -->
      <van-field v-model="form.signature" label="个性签名" type="textarea" rows="2" autosize
        maxlength="60" placeholder="一句话介绍自己（60字以内）">
        <template #button>
          <span class="sig-count"><b>{{ [...form.signature].length }}</b>/60</span>
        </template>
      </van-field>
      <!-- 唯一标识：右侧值 -->
      <van-cell title="唯一标识" :value="me?.user_no" />
    </van-cell-group>

    <!-- 说明合并为页底一段 -->
    <div class="wn-tip tip">头像建议 1:1 图片，上传时自动压缩。野邻号由系统生成，不可修改。年龄对外仅展示区间（如 20—29），不展示精确年龄。</div>

    <div class="save-bar">
      <van-button type="primary" block round class="wn-save-btn" :loading="saving" :disabled="!canSave" @click="save">保存</van-button>
    </div>

    <!-- 出生年月日选择 -->
    <van-popup v-model:show="birthVisible" position="bottom" round>
      <van-date-picker v-model="birthPick" title="选择出生日期" :min-date="minDate" :max-date="maxDate"
        @confirm="onBirthConfirm" @cancel="birthVisible = false" />
    </van-popup>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast } from 'vant';
import { request, uploadFile } from '../api.js';
import { fetchMe } from '../store.js';
import { compressImage } from '../geo.js';

const router = useRouter();
const me = ref(null);
const saving = ref(false);

const form = reactive({ avatar_url: '', nickname: '', gender: 3, birth_date: '', signature: '' });
const original = ref({});
const GENDERS = [{ v: 1, label: '男' }, { v: 2, label: '女' }, { v: 3, label: '保密' }];

const CUR_YEAR = new Date().getFullYear();
const minDate = new Date(CUR_YEAR - 100, 0, 1);
const maxDate = new Date(CUR_YEAR - 14, 11, 31); // 须满14周岁
const birthVisible = ref(false);
const birthPick = ref([String(CUR_YEAR - 25), '01', '01']);
const birthLabel = computed(() => form.birth_date || '');
function openBirthPicker() {
  if (form.birth_date) birthPick.value = form.birth_date.split('-');
  birthVisible.value = true;
}

const canSave = computed(() => {
  const nick = form.nickname.trim();
  return nick.length >= 2 && nick.length <= 20 && JSON.stringify(form) !== JSON.stringify(original.value);
});

async function onAvatarRead(file) {
  const f = file.file;
  showToast({ type: 'loading', message: '上传中…', duration: 0 });
  try {
    const payload = await compressImage(f);
    const d = await uploadFile(payload);
    form.avatar_url = d.url;
    showToast('头像已更新，记得保存');
  } catch {
    showToast('上传失败');
  }
}

function onBirthConfirm({ selectedValues }) {
  form.birth_date = selectedValues.join('-');
  birthVisible.value = false;
}

async function save() {
  const nick = form.nickname.trim();
  if (nick.length < 2 || nick.length > 20) { showToast('昵称须为2—20个字符'); return; }
  saving.value = true;
  try {
    const body = {
      nickname: nick, gender: form.gender, signature: form.signature.trim(),
      avatar_url: form.avatar_url,
    };
    if (form.birth_date) body.birth_date = form.birth_date;
    await request('/users/me', { method: 'PATCH', body });
    await fetchMe(); // 同步全局资料（失败不阻断保存结果）
    showToast('已保存');
    smartBack(router, '/me');
  } catch { /* request 已 toast */ }
  saving.value = false;
}

onMounted(async () => {
  const { user, status } = await fetchMe();
  if (status === 'unauth') { router.replace({ path: '/login', query: { redirect: '/profile-edit' } }); return; }
  if (!user) { showToast('网络异常，请稍后重试'); router.back(); return; }
  me.value = user;
  form.avatar_url = me.value.avatar_url || '';
  form.nickname = me.value.nickname;
  form.gender = me.value.gender || 3;
  form.birth_date = me.value.birth_date || (me.value.birth_year ? `${me.value.birth_year}-01-01` : '');
  form.signature = me.value.signature || '';
  original.value = JSON.parse(JSON.stringify(form));
});
</script>

<style scoped>
/* 头像区：居中大圆头像 + 右下角深绿相机小方块 */
.avatar-block { padding: 20px 16px 8px; display: flex; flex-direction: column; align-items: center; }
.avatar-wrap { position: relative; width: 96px; height: 96px; cursor: pointer; }
.avatar { width: 96px; height: 96px; border-radius: 50%; object-fit: cover; font-size: 32px; display: block; }
.cam-btn {
  position: absolute; right: -2px; bottom: -2px;
  width: 30px; height: 30px; border-radius: 9px;
  background: var(--wn-primary-dark); color: #FFFFFF;
  border: 2px solid var(--wn-card);
  display: flex; align-items: center; justify-content: center;
}
.avatar-tip { margin-top: 10px; font-size: 12px; color: var(--wn-text-weak); }

/* 表单行：标签左 15/500，值右 15/400 #333，行高 52，hairline 分隔 */
.form-group { margin: 12px 16px 0; }
.form-group :deep(.van-cell) { min-height: 52px; align-items: center; padding: 8px 16px; }
.form-group :deep(.van-field__label) { font-size: 15px; font-weight: 500; color: var(--wn-text); width: 76px; }
.form-group :deep(.van-field__control) { font-size: 15px; color: #333333; }
.form-group :deep(.van-field__control::placeholder) { color: var(--wn-text-weak); }
.form-group :deep(.van-cell__value) { font-size: 15px; color: #333333; }
.form-group :deep(.van-cell__title) { font-size: 15px; font-weight: 500; }

/* 性别胶囊：选中深绿底白字，未选白底灰边 */
.gender-chips { display: flex; gap: 8px; justify-content: flex-end; width: 100%; }
.g-chip {
  height: 28px; padding: 0 16px; border-radius: 14px; cursor: pointer;
  display: inline-flex; align-items: center; font-size: 13px;
  background: var(--wn-card); color: var(--wn-text-sub); border: 1px solid var(--wn-line);
  transition: background-color var(--wn-ease), color var(--wn-ease), border-color var(--wn-ease);
}
.g-chip.on { background: var(--wn-primary-dark); border-color: var(--wn-primary-dark); color: #fff; }

/* 签名字数：右侧计数，数字加粗 */
.sig-count { font-size: 12px; color: var(--wn-text-weak); font-variant-numeric: tabular-nums; }
.sig-count b { color: var(--wn-text); font-weight: 700; }

.tip { padding: 12px 20px; }
.save-bar { padding: 16px 16px calc(16px + var(--wn-safe-bottom)); }
</style>
