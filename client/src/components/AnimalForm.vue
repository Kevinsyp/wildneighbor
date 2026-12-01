<template>
  <van-popup :show="show" position="bottom" round :style="{ height: '82%' }" @update:show="$emit('update:show', $event)">
    <div class="form-wrap">
      <div class="head"><b>它是新朋友 · 建立档案</b><van-icon name="cross" @click="$emit('update:show', false)" /></div>
      <div class="body">
        <van-field v-model="name" label="它的名字~" placeholder="不超过12字" maxlength="12" required />
        <van-field v-if="category === 5" v-model="customSpecies" label="物种/俗称" placeholder="如：松鼠、刺猬" maxlength="12" required />

        <div class="section">
          <div class="label">它的证件照~ <span class="wn-tip">建档后锁定，建议1:1</span></div>
          <div class="covers">
            <div v-for="(url, i) in displayCovers" :key="i" class="cover-opt" :class="{ active: coverUrl === url }" @click="coverUrl = url">
              <img :src="url" />
              <van-icon v-if="coverUrl === url" name="success" class="check" />
            </div>
            <van-uploader :after-read="onCoverRead" :max-count="1" reupload>
              <div class="cover-opt upload"><van-icon name="photograph" size="22" /><span>{{ coverUploading ? '上传中' : '上传' }}</span></div>
            </van-uploader>
          </div>
        </div>

        <div class="section">
          <div class="label">它的性格~</div>
          <div class="opts">
            <span v-for="(t, k) in TEMPER_LABEL" :key="k" class="opt" :class="{ active: temper === Number(k) }" @click="temper = Number(k)">{{ t }}</span>
          </div>
          <div v-if="temper === 5" class="safety">请勿靠近、勿触摸、勿投喂，携宠用户请绕行</div>
        </div>

        <div class="section">
          <div class="label">它的状态~ <span class="wn-tip">选填</span></div>
          <div class="opts">
            <span v-for="(t, k) in HEALTH_LABEL" :key="k" class="opt" :class="{ active: health === Number(k) }" @click="health = health === Number(k) ? null : Number(k)">{{ t }}</span>
          </div>
          <div v-if="health === 2" class="safety">疑似受伤，请勿擅自处置，可联系本地救助机构</div>
          <div v-if="health === 5" class="safety">有幼崽随行，母兽警惕性高，请勿靠近或触碰幼崽</div>
        </div>
      </div>
      <div class="foot">
        <van-button type="primary" block round @click="confirm">确认建档信息</van-button>
        <div class="wn-tip" style="text-align:center;margin-top:6px;">档案将在帖子发布成功后正式创建</div>
      </div>
    </div>
  </van-popup>
</template>

<script setup>
import { ref, watch, computed } from 'vue';
import { showToast } from 'vant';
import { uploadFile } from '../api.js';
import { compressImage } from '../geo.js';
import { TEMPER_LABEL, HEALTH_LABEL } from '../store.js';

const props = defineProps({ show: Boolean, category: Number, coverOptions: { type: Array, default: () => [] }, initial: Object });
const emit = defineEmits(['update:show', 'confirm']);

const name = ref('');
const customSpecies = ref('');
const coverUrl = ref('');
const coverUploading = ref(false);
const displayCovers = computed(() => {
  const list = [...props.coverOptions];
  if (coverUrl.value && !list.includes(coverUrl.value)) list.unshift(coverUrl.value);
  return list;
});
const temper = ref(6);
const health = ref(null);

watch(() => props.show, (v) => {
  if (v && props.initial) {
    name.value = props.initial.name || '';
    customSpecies.value = props.initial.custom_species || '';
    coverUrl.value = props.initial.cover_url || '';
    temper.value = props.initial.temper ?? 6;
    health.value = props.initial.health ?? null;
  } else if (v && !coverUrl.value && props.coverOptions.length) {
    coverUrl.value = props.coverOptions[0];
  }
});

async function onCoverRead(file) {
  coverUploading.value = true;
  try {
    const compressed = await compressImage(file.file);
    const d = await uploadFile(compressed);
    coverUrl.value = d.url;
  } catch {
    showToast('证件照上传失败，请重试');
  } finally { coverUploading.value = false; }
}

function confirm() {
  if (!name.value.trim()) return showToast('请填写它的名字');
  if ([...name.value].length > 12) return showToast('名字不超过12字');
  if (props.category === 5 && !customSpecies.value.trim()) return showToast('请填写物种或俗称');
  if (!coverUrl.value) return showToast('请选一张证件照');
  emit('confirm', {
    name: name.value.trim(), custom_species: customSpecies.value.trim() || null,
    cover_url: coverUrl.value, temper: temper.value, health: health.value,
  });
  emit('update:show', false);
}
</script>

<style scoped>
.form-wrap { display: flex; flex-direction: column; height: 100%; }
.head { display: flex; justify-content: space-between; align-items: center; padding: 16px; font-size: 16px; }
.body { flex: 1; overflow-y: auto; }
.section { padding: 12px 16px; }
.label { font-size: 14px; font-weight: 500; margin-bottom: 8px; }
.covers { display: flex; gap: 8px; flex-wrap: wrap; }
.cover-opt { width: 72px; height: 72px; border-radius: 10px; overflow: hidden; position: relative; border: 2px solid transparent; cursor: pointer; background: var(--wn-primary-light); }
.cover-opt img { width: 100%; height: 100%; object-fit: cover; }
.cover-opt.active { border-color: var(--wn-primary); }
.cover-opt .check { position: absolute; right: 2px; bottom: 2px; color: var(--wn-primary); background: #fff; border-radius: 50%; }
.cover-opt.upload { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; color: var(--wn-text-sub); font-size: 11px; border: 1px dashed #C9CEBC; }
.opts { display: flex; flex-wrap: wrap; gap: 8px; }
.opt { font-size: 13px; padding: 6px 12px; border-radius: 18px; background: var(--wn-bg); color: var(--wn-text-sub); cursor: pointer; border: 1px solid transparent; }
.opt.active { background: var(--wn-primary-light); color: var(--wn-primary-dark); border-color: var(--wn-primary); font-weight: 500; }
.safety { margin-top: 8px; font-size: 12px; color: #E5484D; background: #FDECEE; border-radius: 8px; padding: 8px 10px; line-height: 1.6; }
.foot { padding: 12px 16px calc(12px + env(safe-area-inset-bottom)); border-top: 1px solid #ECECEC; }
</style>