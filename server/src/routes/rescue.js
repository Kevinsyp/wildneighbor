import { Router } from 'express';
import { get, all, run, now, tx } from '../db.js';
import { ok, fail, authRequired, authOptional, requireStr, hitSensitive, checkPublish, pushMessage } from '../util.js';
import { findCity } from './locations.js';
import { canDm } from './dm.js';

const r = Router();

const URGENCY = { 1: '受伤', 2: '被困', 3: '幼崽', 4: '走失宠物' };
const HELP_STATUS = { 1: '待救助', 2: '救助中', 3: '已解决', 4: '已关闭' };

// ---- 救助机构名录（运营维护，公开读）----
r.get('/rescue-orgs', (req, res) => {
  const cityCode = String(req.query.city_code || '').trim();
  const rows = cityCode
    ? all('SELECT * FROM t_rescue_org WHERE city_id=? AND status=1 ORDER BY verified DESC, created_at ASC LIMIT 100', cityCode)
    : all('SELECT * FROM t_rescue_org WHERE status=1 ORDER BY verified DESC, created_at ASC LIMIT 100');
  ok(res, {
    list: rows.map(o => ({
      id: o.id, name: o.name, city_code: o.city_id, phone: o.phone, address: o.address, scope: o.scope, verified: o.verified,
    })),
    notice: '名录由运营维护，仅供参考。求助请同步联系本地救助组织或属地管理部门，平台不承诺救助结果。',
  });
});

// ---- 求助 ----
function shapeHelp(h, viewer) {
  const user = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=? AND is_deleted=0', h.user_id);
  const loc = h.location_id ? get('SELECT * FROM t_location WHERE id=?', h.location_id) : null;
  const city = loc ? findCity(loc) : null;
  let images = [];
  try { images = h.images ? JSON.parse(h.images) : []; } catch {}
  const isMine = viewer ? viewer.id === h.user_id : false;
  const isClaimer = viewer ? viewer.id === h.claimed_by : false;
  // 审计 P1-25：联系方式默认不直出，仅发布者/认领者可见；青少年一律隐藏
  let contact = null;
  if (viewer && viewer.teen_mode) contact = '青少年模式不展示联系方式';
  else if (isMine || isClaimer) contact = h.contact || '未留联系方式，可站内私信';
  else if (viewer) contact = '认领后可见';
  else contact = '登录并认领后可见';
  // 审计 P1-23：联系状态——可直接私信 / 待对方同意 / 可申请联系
  let contactState = 'none';
  if (viewer && user && viewer.id !== h.user_id) {
    if (canDm(viewer.id, h.user_id)) contactState = 'chat';
    else if (get('SELECT 1 FROM t_contact_request WHERE requester_id=? AND scene=2 AND object_id=? AND status=0', viewer.id, h.id)) contactState = 'pending';
    else contactState = 'request';
  }
  const claims = all(`SELECT c.id,c.note,c.created_at,u.id uid,u.nickname,u.avatar_url
    FROM t_help_claim c JOIN t_user u ON u.id=c.user_id WHERE c.help_id=? ORDER BY c.created_at ASC LIMIT 50`, h.id)
    .map(c => ({ id: c.id, note: c.note, created_at: c.created_at, user: { id: c.uid, nickname: c.nickname, avatar_url: c.avatar_url } }));
  return {
    id: h.id, urgency: h.urgency, urgency_label: URGENCY[h.urgency],
    description: h.description, location: loc ? { id: loc.id, name: loc.name } : null,
    city: city ? { id: city.id, name: city.name } : null, address: h.address,
    images, contact, contact_state: contactState, status: h.status, status_label: HELP_STATUS[h.status],
    audit_status: h.audit_status, audit_label: h.audit_status === 0 ? '审核中' : h.audit_status === 2 ? '审核未通过' : null,
    user, is_mine: isMine,
    claimed_by: h.claimed_by ? get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', h.claimed_by) : null,
    claimed_at: h.claimed_at || null, is_claimer: isClaimer,
    claims, created_at: h.created_at,
  };
}

// 待救助专区（审计 P1-24：城市/紧急度筛选 + 分页）：审核通过的按紧急程度排序
r.get('/help-requests', authOptional, (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const offset = Number(req.query.offset) || 0;
  const urgency = Number(req.query.urgency) || 0;
  const cityId = Number(req.query.city_id) || 0;
  // 审计 P2-16：分页下推 SQL（原 300 条上限），城市按位置链下推
  const base = `FROM t_help_request h WHERE h.status IN (1,2) AND h.audit_status=1 ${urgency ? 'AND h.urgency=?' : ''}`;
  const cityCond = cityId ? `AND h.location_id IN (
      SELECT id FROM t_location WHERE id=? OR parent_id=? OR parent_id IN (SELECT id FROM t_location WHERE parent_id=?))` : '';
  const params = [...(urgency ? [urgency] : []), ...(cityId ? [cityId, cityId, cityId] : [])];
  const total = get(`SELECT COUNT(*) c ${base} ${cityCond}`, ...params).c;
  const rows = all(`SELECT h.* ${base} ${cityCond} ORDER BY h.urgency ASC, h.created_at DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
  ok(res, { list: rows.map(h => shapeHelp(h, req.user)), total });
});

r.get('/help-requests/mine', authRequired, (req, res) => {
  const rows = all('SELECT * FROM t_help_request WHERE user_id=? ORDER BY created_at DESC LIMIT 100', req.user.id);
  ok(res, { list: rows.map(h => shapeHelp(h, req.user)) });
});

// 求助详情（认领/跟进/联系的操作入口）
r.get('/help-requests/:id', authOptional, (req, res) => {
  const h = get('SELECT * FROM t_help_request WHERE id=?', Number(req.params.id));
  if (!h) return fail(res, 40001, '求助不存在');
  const isMine = req.user && req.user.id === h.user_id;
  if ((h.audit_status !== 1 || h.status === 4) && !isMine) return fail(res, 40001, '求助不存在或已下架');
  ok(res, shapeHelp(h, req.user));
});

// 提交求助：机审拦截进人工队列
r.post('/help-requests', authRequired, (req, res) => {
  const pubErr = checkPublish(req.user);
  if (pubErr) return fail(res, 40103, pubErr);
  const b = req.body || {};
  const urgency = Number(b.urgency);
  if (!URGENCY[urgency]) return fail(res, 40001, '请选择紧急程度');
  const description = requireStr(b.description, '求助描述', 500);
  const contact = b.contact ? requireStr(b.contact, '联系方式', 64) : null;
  const address = b.address ? requireStr(b.address, '位置描述', 120) : null;
  const locationId = Number(b.location_id) || null;
  if (locationId && !get('SELECT 1 FROM t_location WHERE id=?', locationId)) return fail(res, 40001, '位置不存在');
  let images = [];
  if (Array.isArray(b.images)) {
    images = b.images.slice(0, 6).map(x => requireStr(x, '图片', 255));
  }
  // 频控：每天最多 5 条
  const cnt = get('SELECT COUNT(*) c FROM t_help_request WHERE user_id=? AND created_at>?', req.user.id, now() - 86400_000).c;
  if (cnt >= 5) return fail(res, 42901, '今日求助次数已达上限');
  const auditStatus = hitSensitive(description + ' ' + (address || '') + ' ' + (contact || '')) ? 0 : 1;
  const t = now();
  const info = run(`INSERT INTO t_help_request(user_id,urgency,description,location_id,address,lng,lat,contact,images,status,audit_status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,1,?,?,?)`,
    req.user.id, urgency, description, locationId, address,
    b.lng != null ? Number(b.lng) : null, b.lat != null ? Number(b.lat) : null,
    contact, images.length ? JSON.stringify(images) : null, auditStatus, t, t);
  ok(res, { id: Number(info.lastInsertRowid), audit_status: auditStatus, under_review: auditStatus === 0 });
});

// 求助状态：仅发布者；待救助→救助中→已解决/关闭
r.patch('/help-requests/:id', authRequired, (req, res) => {
  const id = Number(req.params.id);
  const h = get('SELECT * FROM t_help_request WHERE id=?', id);
  if (!h) return fail(res, 40001, '求助不存在');
  if (h.user_id !== req.user.id) return fail(res, 40301, '仅发布者可变更状态');
  const status = Number(req.body?.status);
  if (![2, 3, 4].includes(status)) return fail(res, 40001, '参数不合法');
  if (h.status === 3 || h.status === 4) return fail(res, 40003, '该求助已结束');
  run('UPDATE t_help_request SET status=?, updated_at=? WHERE id=?', status, now(), id);
  if (h.claimed_by && h.claimed_by !== h.user_id)
    pushMessage(h.claimed_by, 4, 6, req.user.id, 6, id, `你认领的求助状态已更新为「${HELP_STATUS[status]}」`);
  ok(res, { status });
});

// ---- 认领与跟进（审计 P1-25）----
// 认领求助：一人认领，认领后可见联系方式并可跟进
r.post('/help-requests/:id/claim', authRequired, (req, res) => {
  const id = Number(req.params.id);
  const h = get('SELECT * FROM t_help_request WHERE id=? AND audit_status=1', id);
  if (!h) return fail(res, 40001, '求助不存在');
  if (h.status !== 1 && h.status !== 2) return fail(res, 40003, '该求助已结束');
  if (h.user_id === req.user.id) return fail(res, 40001, '不能认领自己的求助');
  if (req.user.teen_mode) return fail(res, 40301, '青少年模式下无法认领求助');
  if (h.claimed_by) return fail(res, 40901, '该求助已被认领');
  const note = req.body?.note ? requireStr(req.body.note, '认领说明', 200) : null;
  const t = now();
  tx(() => {
    run('UPDATE t_help_request SET claimed_by=?, claimed_at=?, status=2, updated_at=? WHERE id=?', req.user.id, t, t, id);
    run('INSERT INTO t_help_claim(help_id,user_id,note,created_at) VALUES(?,?,?,?)', id, req.user.id, note || '认领救助', t);
  });
  pushMessage(h.user_id, 4, 6, req.user.id, 6, id, `${req.user.nickname} 认领了你的求助，可在求助详情查看跟进`);
  ok(res, { claimed: true });
});

// 放弃认领：仅认领者；回到待救助
r.post('/help-requests/:id/unclaim', authRequired, (req, res) => {
  const id = Number(req.params.id);
  const h = get('SELECT * FROM t_help_request WHERE id=?', id);
  if (!h) return fail(res, 40001, '求助不存在');
  if (h.claimed_by !== req.user.id) return fail(res, 40301, '仅认领者可放弃认领');
  if (h.status === 3 || h.status === 4) return fail(res, 40003, '该求助已结束');
  const t = now();
  tx(() => {
    run('UPDATE t_help_request SET claimed_by=NULL, claimed_at=NULL, status=1, updated_at=? WHERE id=?', t, id);
    run('INSERT INTO t_help_claim(help_id,user_id,note,created_at) VALUES(?,?,?,?)', id, req.user.id, '放弃认领', t);
  });
  pushMessage(h.user_id, 4, 6, req.user.id, 6, id, `${req.user.nickname} 放弃了认领，求助重新开放`);
  ok(res, { claimed: false });
});

// 跟进记录：发布者与认领者可写，登录用户可读
r.post('/help-requests/:id/claims', authRequired, (req, res) => {
  const id = Number(req.params.id);
  const h = get('SELECT * FROM t_help_request WHERE id=?', id);
  if (!h) return fail(res, 40001, '求助不存在');
  if (req.user.id !== h.user_id && req.user.id !== h.claimed_by) return fail(res, 40301, '仅发布者与认领者可写跟进');
  if (h.status === 3 || h.status === 4) return fail(res, 40003, '该求助已结束');
  const note = requireStr(req.body?.note, '跟进内容', 200);
  const t = now();
  run('INSERT INTO t_help_claim(help_id,user_id,note,created_at) VALUES(?,?,?,?)', id, req.user.id, note, t);
  const other = req.user.id === h.user_id ? h.claimed_by : h.user_id;
  if (other) pushMessage(other, 4, 6, req.user.id, 6, id, `${req.user.nickname} 更新了求助跟进：${[...note].slice(0, 40).join('')}`);
  ok(res, { added: true });
});

// ---- 联系申请（审计 P1-23：领养/求助场景免互关门槛）----
// 提交联系申请：通知对方，对方同意后双方可就该场景私信
r.post('/contact-requests', authRequired, (req, res) => {
  const b = req.body || {};
  const scene = Number(b.scene); // 1 领养 2 求助
  const objectId = Number(b.object_id);
  if (![1, 2].includes(scene) || !objectId) return fail(res, 40001, '参数不合法');
  if (req.user.teen_mode) return fail(res, 40301, '青少年模式下无法发起联系');
  let targetId = null, title = '';
  if (scene === 1) {
    const a = get('SELECT * FROM t_adoption WHERE id=? AND audit_status=1 AND status IN (1,2)', objectId);
    if (!a) return fail(res, 40001, '领养信息不存在或已结束');
    targetId = a.publisher_id;
    title = get('SELECT primary_name FROM t_animal WHERE id=?', a.animal_id)?.primary_name || '领养';
  } else {
    const h = get('SELECT * FROM t_help_request WHERE id=? AND audit_status=1 AND status IN (1,2)', objectId);
    if (!h) return fail(res, 40001, '求助不存在或已结束');
    targetId = h.user_id;
    title = URGENCY[h.urgency] || '求助';
  }
  if (targetId === req.user.id) return fail(res, 40001, '不能对自己发起联系申请');
  const target = get('SELECT id,teen_mode FROM t_user WHERE id=? AND is_deleted=0 AND status NOT IN (3,4,5)', targetId);
  if (!target) return fail(res, 40001, '对方账号不可用');
  if (target.teen_mode) return fail(res, 40301, '对方处于青少年模式，无法联系');
  if (get('SELECT 1 FROM t_block WHERE (user_id=? AND blocked_user_id=?) OR (user_id=? AND blocked_user_id=?)', req.user.id, targetId, targetId, req.user.id))
    return fail(res, 40301, '无法联系对方');
  const message = b.message ? requireStr(b.message, '申请留言', 200) : null;
  const dup = get('SELECT * FROM t_contact_request WHERE requester_id=? AND scene=? AND object_id=? AND status=0', req.user.id, scene, objectId);
  if (dup) return ok(res, { id: dup.id, status: 0, pending: true });
  const t = now();
  const info = run('INSERT INTO t_contact_request(requester_id,target_id,scene,object_id,message,status,created_at) VALUES(?,?,?,?,?,0,?)',
    req.user.id, targetId, scene, objectId, message, t);
  pushMessage(targetId, 4, 7, req.user.id, scene === 1 ? 5 : 6, objectId,
    `${req.user.nickname} 申请就「${title}」与你联系${message ? `：${[...message].slice(0, 40).join('')}` : ''}`);
  ok(res, { id: Number(info.lastInsertRowid), status: 0, pending: true });
});

// 我收到的联系申请
r.get('/contact-requests/inbox', authRequired, (req, res) => {
  const rows = all('SELECT * FROM t_contact_request WHERE target_id=? ORDER BY created_at DESC LIMIT 100', req.user.id);
  ok(res, { list: rows.map(x => ({ ...x, requester: get('SELECT id,nickname,avatar_url FROM t_user WHERE id=?', x.requester_id) })) });
});

// 处理联系申请：1 同意（开放场景私信）/ 2 拒绝
r.post('/contact-requests/:id/handle', authRequired, (req, res) => {
  const id = Number(req.params.id);
  const cr = get('SELECT * FROM t_contact_request WHERE id=?', id);
  if (!cr) return fail(res, 40001, '申请不存在');
  if (cr.target_id !== req.user.id) return fail(res, 40301, '仅接收者可处理');
  if (cr.status !== 0) return fail(res, 40003, '该申请已处理');
  const action = Number(req.body?.action);
  if (![1, 2].includes(action)) return fail(res, 40001, '参数不合法');
  run('UPDATE t_contact_request SET status=?, handled_at=? WHERE id=?', action, now(), id);
  pushMessage(cr.requester_id, 4, 7, req.user.id, cr.scene === 1 ? 5 : 6, cr.object_id,
    action === 1 ? '对方同意了你的联系申请，现在可以私信沟通了' : '对方暂未接受你的联系申请');
  ok(res, { status: action });
});

export { URGENCY, HELP_STATUS };
export default r;