<template>
  <div class="page-no-tab">
    <van-nav-bar title="发布领养信息" left-arrow @click-left="smartBack(router, '/adoption')" />

    <van-notice-bar left-icon="info-o" wrapable
      text="领养须知：不收费、不用于繁殖与转卖，建议签书面协议并接受回访。30 天内最多发布 3 条。" />

    <div class="wn-card form-card">
      <div class="animal-row" @click="pickerVisible = true">
        <template v-if="animal">
          <img :src="animal.cover_url" class="an-cover" />
          <div class="an-info">
            <div class="an-name">{{ animal.primary_name }}</div>
            <div class="wn-tip">{{ animal.location_label || '位置未知' }}</div>
          </div>
        </template>
        <div v-else class="an-placeholder"><van-icon name="plus" /> 选择要送养的档案</div>
        <van-icon name="arrow" color="#999999" />
      </div>

      <van-field label="性别" input-align="right">
        <template #input>
          <van-radio-group v-model="form.gender" direction="horizontal" shape="dot">
            <van-radio :name="1">弟弟</van-radio><van-radio :name="2">妹妹</van-radio><van-radio :name="3">未知</van-radio>
          </van-radio-group>
        </template>
      </van-field>
      <van-field v-model="form.age_range" label="年龄段" placeholder="如：幼年 / 1-3岁" maxlength="16" input-align="right" />
      <van-field label="绝育" input-align="right">
        <template #input>
          <van-radio-group v-model="form.is_neutered" direction="horizontal" shape="dot">
            <van-radio :name="0">未知</van-radio><van-radio :name="1">已绝育</van-radio><van-radio :name="2">未绝育</van-radio>
          </van-radio-group>
        </template>
      </van-field>
      <van-field label="疫苗" input-align="right">
        <template #input>
          <van-radio-group v-model="form.is_vaccinated" direction="horizontal" shape="dot">
            <van-radio :name="0">未知</van-radio><van-radio :name="1">已免疫</van-radio><van-radio :name="2">未免疫</van-radio>
          </van-radio-group>
        </template>
      </van-field>
      <van-field v-model="form.vaccine" label="疫苗说明" placeholder="选填，如：已打三针" maxlength="64" input-align="right" />
      <van-field v-model="form.health" label="健康状况" placeholder="选填，如：健康 / 已治愈猫癣" maxlength="64" input-align="right" />
      <van-field label="性格" input-align="right">
        <template #input>
          <van-radio-group v-model="form.temper" direction="horizontal" shape="dot">
            <van-radio v-for="(label, k) in TEMPER" :key="k" :name="Number(k)">{{ label }}</van-radio>
          </van-radio-group>
        </template>
      </van-field>
      <van-field v-model="form.requirement" rows="3" autosize type="textarea" label="领养要求" maxlength="500"
        placeholder="如：限同城、科学喂养、接受回访…" show-word-limit />
      <van-field label="限同城" input-align="right"><template #input><van-switch v-model="form.same_city" size="20" /></template></van-field>
      <van-field label="接受回访" input-align="right"><template #input><van-switch v-model="form.accept_visit" size="20" /></template></van-field>
      <van-field label="联系方式" input-align="right">
        <template #input>
          <van-radio-group v-model="form.contact_type" direction="horizontal" shape="dot">
            <van-radio :name="1">站内私信</van-radio><van-radio :name="2">其他方式</van-radio>
          </van-radio-group>
        </template>
      </van-field>
      <van-field v-if="form.contact_type === 2" v-model="form.contact" label="联系说明" placeholder="如：微信 xxx（谨慎公开隐私）" maxlength="64" input-align="right" />

      <van-button round block type="primary" style="margin-top:16px;" :loading="submitting" @click="submit">发布领养信息</van-button>
    </div>

    <!-- 档案选择 -->
    <van-popup v-model:show="pickerVisible" position="bottom" round :style="{ height: '60%' }">
      <div class="picker">
        <div class="picker-title">选择档案</div>
        <div class="picker-body">
          <div v-for="a in myAnimals" :key="a.id" class="pick-row" @click="pickAnimal(a)">
            <img :src="a.cover_url" class="pick-cover" />
            <div class="pick-info">
              <div class="pick-name">{{ a.primary_name }}</div>
              <div class="wn-tip">{{ a.location_label || '位置未知' }}</div>
            </div>
            <van-icon name="arrow" color="#999999" />
          </div>
          <div v-if="!myAnimals.length" class="wn-empty">你还没有建档，先去「遇见Ta」记录一只小动物吧</div>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { smartBack } from '../nav.js';
import { showToast } from 'vant';
import { request } from '../api.js';

const route = useRoute();
const router = useRouter();
const TEMPER = { 1: '亲人', 2: '怕人', 3: '活泼', 4: '警惕', 5: '凶猛', 6: '不明' };

const animal = ref(null);
const myAnimals = ref([]);
const pickerVisible = ref(false);
const submitting = ref(false);
const form = reactive({
  gender: 3, age_range: '', is_neutered: 0, is_vaccinated: 0, vaccine: '', health: '',
  temper: null, requirement: '', same_city: false, accept_visit: false, contact_type: 1, contact: '',
});

async function loadMyAnimals() {
  try {
    const d = await request('/users/me/animals', { silent: true });
    myAnimals.value = d.list;
    const preselect = Number(route.query.animal_id);
    if (preselect) {
      const hit = myAnimals.value.find(a => a.id === preselect);
      if (hit) return pickAnimal(hit, false);
    }
  } catch {}
}
function pickAnimal(a, close = true) {
  animal.value = a;
  if (close) pickerVisible.value = false;
}

async function submit() {
  if (!animal.value) return showToast('请先选择档案');
  if (form.contact_type === 2 && !form.contact.trim()) return showToast('请填写联系方式');
  submitting.value = true;
  try {
    const d = await request('/adoptions', {
      method: 'POST',
      body: {
        animal_id: animal.value.id, gender: form.gender,
        age_range: form.age_range.trim() || undefined,
        is_neutered: form.is_neutered, is_vaccinated: form.is_vaccinated,
        vaccine: form.vaccine.trim() || undefined, health: form.health.trim() || undefined,
        temper: form.temper || undefined, requirement: form.requirement.trim() || undefined,
        same_city: form.same_city, accept_visit: form.accept_visit,
        contact_type: form.contact_type, contact: form.contact_type === 2 ? form.contact.trim() : undefined,
      },
    });
    showToast(d.under_review ? '已提交，审核通过后公开' : '发布成功');
    router.replace('/adoption/mine');
  } catch {}
  submitting.value = false;
}

onMounted(loadMyAnimals);
</script>

<style scoped>
.form-card { margin: 10px 8px; padding: 6px 0 16px; }
.animal-row { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--wn-bg); cursor: pointer; }
.an-cover { width: 48px; height: 48px; border-radius: 8px; object-fit: cover; }
.an-info { flex: 1; min-width: 0; }
.an-name { font-size: 15px; font-weight: 600; }
.an-placeholder { flex: 1; font-size: 14px; color: var(--wn-text-sub); display: flex; align-items: center; gap: 6px; }
.picker { display: flex; flex-direction: column; height: 100%; }
.picker-title { font-size: 15px; font-weight: 600; text-align: center; padding: 14px; }
.picker-body { flex: 1; overflow-y: auto; padding: 0 16px 16px; }
.pick-row { display: flex; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--wn-bg); cursor: pointer; }
.pick-cover { width: 44px; height: 44px; border-radius: 8px; object-fit: cover; }
.pick-info { flex: 1; min-width: 0; }
.pick-name { font-size: 14px; }
</style>
