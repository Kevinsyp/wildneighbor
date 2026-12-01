// 登录/注册页共用表单逻辑：手机号校验 + 云端发码倒计时
// 不做输入期注册状态预检测：云端无法免验证码判断注册状态，任何预检测都会误导用户；
// 注册状态一律由提交后的服务端结果决定（登录遇未注册→引导注册；注册遇已注册→直接沿用资料登录）。
import { ref, onUnmounted } from 'vue';
import { showSuccessToast } from 'vant';
import { request } from './api.js';

export function useAuthForm() {
  const phone = ref('');
  const code = ref('');
  const phoneError = ref('');
  const sending = ref(false);
  const countdown = ref(0);
  let timer = null;

  function validPhone() {
    const okPhone = /^1\d{10}$/.test(phone.value);
    phoneError.value = okPhone ? '' : '请输入正确的11位手机号';
    return okPhone;
  }

  // 发码由本站服务端托管云端短信通道，前端只传手机号
  async function sendCode() {
    if (!validPhone()) return;
    sending.value = true;
    try {
      await request('/auth/sms-cloud', { method: 'POST', body: { phone: phone.value }, auth: false });
      countdown.value = 60;
      clearInterval(timer);
      timer = setInterval(() => { if (--countdown.value <= 0) clearInterval(timer); }, 1000);
      showSuccessToast('验证码已发送，请查收短信');
    } catch {} finally { sending.value = false; }
  }

  onUnmounted(() => timer && clearInterval(timer));
  return { phone, code, phoneError, sending, countdown, validPhone, sendCode };
}
