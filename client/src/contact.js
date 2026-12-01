import { showToast, showConfirmDialog } from 'vant';
import { request } from './api.js';
import { isLoggedIn } from './store.js';

// 审计 P1-23：领养/求助场景统一联系入口。
// contact_state: chat=可直接私信（互关/已同意申请/求助认领关系）
//                pending=申请已发出待对方同意；request=需发起联系申请；none=不可联系
export async function contactFlow({ scene, objectId, publisherId, contactState, contact, router, redirect }) {
  if (!isLoggedIn()) {
    router.push({ path: '/login', query: { redirect } });
    return;
  }
  if (contactState === 'chat') { router.push(`/chat/${publisherId}`); return; }
  if (contactState === 'pending') { showToast('联系申请已发送，对方同意后可私信'); return; }
  if (contactState === 'request') {
    try {
      await showConfirmDialog({ title: '申请联系', message: '将向对方发送联系申请，对方同意后你们即可私信沟通。' });
    } catch { return; }
    try {
      await request('/contact-requests', { method: 'POST', body: { scene, object_id: objectId } });
      showToast('已发送联系申请，对方同意后可私信');
      return true;
    } catch { return false; /* 错误提示由 request 统一处理 */ }
  }
  // 兜底：公开联系方式或提示
  if (contact) showToast(typeof contact === 'string' ? contact : `联系方式：${contact.label}`);
  else showToast('暂时无法联系对方');
}