<template>
  <!-- 已安装状态不在此展示（「我的」页脚小字呈现） -->

  <!-- 可安装：卡片 + 按钮 -->
  <div v-if="canInstall" class="pwa-card wn-card">
    <img src="/icons/icon-192.png" class="pwa-icon" alt="野邻" />
    <div class="pwa-info">
      <div class="pwa-title">安装到桌面</div>
      <div class="pwa-desc">像 App 一样独立窗口打开，启动更快</div>
    </div>
    <van-button size="small" round type="primary" @click="doInstall">安装</van-button>
    <van-icon name="cross" class="pwa-close" role="button" tabindex="0" aria-label="关闭安装提示" @click="dismiss" @keydown.enter="dismiss" />
  </div>

  <!-- iOS Safari：手动添加引导 -->
  <div v-else-if="showIOSGuide" class="pwa-card wn-card" @click="guideVisible = true">
    <img src="/icons/icon-192.png" class="pwa-icon" alt="野邻" />
    <div class="pwa-info">
      <div class="pwa-title">添加到主屏幕</div>
      <div class="pwa-desc">点按查看安装步骤</div>
    </div>
    <van-icon name="arrow" color="#999999" />
    <van-icon name="cross" class="pwa-close" role="button" tabindex="0" aria-label="关闭安装提示" @click.stop="dismiss" @keydown.enter.stop="dismiss" />
  </div>

  <!-- 微信内：提示去浏览器 -->
  <div v-else-if="showWechatTip" class="pwa-tip wn-card">
    <van-icon name="info-o" color="#1FA67A" />
    <span>点右上角「···」→「在浏览器打开」，即可安装到桌面</span>
  </div>

  <!-- iOS 引导弹层 -->
  <van-popup v-model:show="guideVisible" round position="bottom" :style="{ padding: '24px 20px 32px' }">
    <div class="guide-title">添加到主屏幕</div>
    <div class="guide-steps">
      <div class="guide-step"><span class="g-num">1</span>点击 Safari 底部的 <van-icon name="share-o" /> 分享按钮</div>
      <div class="guide-step"><span class="g-num">2</span>在菜单中选择「添加到主屏幕」</div>
      <div class="guide-step"><span class="g-num">3</span>点右上角「添加」，桌面即生成图标</div>
    </div>
    <van-button round block type="primary" @click="guideVisible = false">我知道了</van-button>
  </van-popup>
</template>

<script setup>
import { ref } from 'vue';
import { showToast } from 'vant';
import { usePwaInstall } from '../composables/usePwaInstall.js';

const { canInstall, showIOSGuide, showWechatTip, installed, install, dismiss } = usePwaInstall();
const guideVisible = ref(false);

async function doInstall() {
  const choice = await install();
  if (choice.outcome === 'accepted') showToast('已安装到桌面');
}
</script>

<style scoped>
.pwa-card {
  display: flex; align-items: center; gap: 12px; padding: 12px 16px;
  margin: 8px 16px; position: relative;
}
.pwa-icon { width: 44px; height: 44px; border-radius: var(--wn-radius); flex-shrink: 0; }
.pwa-info { flex: 1; min-width: 0; }
.pwa-title { font-size: 15px; font-weight: 600; color: var(--wn-text); }
.pwa-desc { font-size: 12px; color: var(--wn-text-weak); margin-top: 2px; }
/* 无障碍（审计 P2-4）：关闭按钮点击区扩到 ≥32px（图标 14 + padding 9×2） */
.pwa-close { position: absolute; top: 4px; right: 4px; color: var(--wn-text-weak); padding: 9px; cursor: pointer; }
.pwa-tip { display: flex; align-items: center; gap: 8px; padding: 12px 16px; margin: 8px 16px; font-size: 13px; color: var(--wn-text-sub); line-height: 1.5; }
.guide-title { font-size: 17px; font-weight: 600; text-align: center; margin-bottom: 20px; }
.guide-steps { margin-bottom: 24px; }
.guide-step { display: flex; align-items: center; gap: 10px; font-size: 14px; color: var(--wn-text); padding: 10px 0; }
.g-num { width: 22px; height: 22px; border-radius: 50%; background: var(--wn-primary-light); color: var(--wn-primary-dark); font-size: 13px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
</style>
