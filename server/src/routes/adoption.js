import { Router } from 'express';
import { get, all, run, now, tx } from '../db.js';
import { ok, fail, authRequired, authOptional, requireStr, hitSensitive, checkPublish, pushMessage, isFriend } from '../util.js';
import { findCity } from './locations.js';
import { canDm } from './dm.js';

const r = Router();

const STATUS_LABEL = { 1: '待领养', 2: '沟通中', 3: '已领养', 4: '已关闭' };
const DAY = 86400_000;

function shape(a, viewer) {
  const animal = get('SELECT id,primary_name,cover_url,category,location_id,lifecycle FROM t_animal WHERE id=?', a.animal_id);
  if (!animal) return null;
  const publisher = get('SELECT id,nickname,avatar_url FROM t_user WHERE id=? AND is_deleted=0', a.publisher_id);
  const city = animal.location_id ? findCity(get('SELECT * FROM t_location WHERE id=?', animal.location_id)) : null;
  // 联系方式：青少年隐藏；公开方式仅对登录用户展示
  let contact = null;
  if (a.contact_type === 1) contact = { type: 1, label: '站内私信' };
  else if (viewer && !viewer.teen_mode) contact = { type: 2, label: a.contact || '见发布者说明' };
  else contact = { type: 2, label: '登录后可见' };
  if (viewer && viewer.teen_mode) contact = { type: 0, label: '青少年模式不展示联系方式' };
  // 审计 P1-23：联系状态——可直接私信 / 待对方同意 / 可申请联系
  let contactState = 'none';
  if (viewer && a.publisher && viewer.id !== a.publisher_id) {
    if (canDm(viewer.id, a.publisher_id)) contactState = 'chat';
    else if (get('SELECT 1 FROM t_contact_request WHERE requester_id=? AND scene=1 AND object_id=? AND status=0', viewer.id, a.id)) contactState = 'pending';
    else contactState = 'request';
  }
  return {
    id: a.id, animal_id: a.animal_id, animal: { id: animal.id, primary_name: animal.primary_name, cover_url: animal.cover_url, category: animal.category, lifecycle: animal.lifecycle },
    publisher, city: city ? { id: city.id, name: city.name } : null,
    gender: a.gender, age_range: a.age_range,
    is_neutered: a.is_neutered, is_vaccinated: a.is_vaccinated, vaccine: a.vaccine, health: a.health, temper: a.temper,
    requirement: a.requirement, same_city: a.same_city, accept_visit: a.accept_visit,
    contact, contact_state: contactState, status: a.status, status_label: STATUS_LABEL[a.status],
    audit_status: a.audit_status, audit_label: a.audit_status === 0 ? '审核中' : a.audit_status === 2 ? '审核未通过' : null,
    is_mine: viewer ? viewer.id === a.publisher_id : false,
    created_at: a.created_at, updated_at: a.updated_at, expire_at: a.expire_at,
  };
}

// 待领养列表（按城市筛选）：已领养 7 天后自动下架
r.get('/adoptions', authOptional, (req, res) => {
  const cityId = Number(req.query.city_id) || 0;
  const limit = Math.min(Number(req.query.limit) || 20, 50);
  const offset = Number(req.query.offset) || 0;
  // 已领养保留展示 7 天（expire_at 到期后自动下架）；已关闭不展示
  // 审计 P2-16：分页下推 SQL（原 300 条上限+内存切片），城市按档案位置链下推
  const base = `FROM t_adoption a JOIN t_animal an ON an.id=a.animal_id
    WHERE a.status IN (1,2,3) AND a.audit_status=1 AND (a.expire_at IS NULL OR a.expire_at>?)`;
  const cityCond = cityId ? `AND an.location_id IN (
      SELECT id FROM t_location WHERE id=? OR parent_id=? OR parent_id IN (SELECT id FROM t_location WHERE parent_id=?))` : '';
  const cityParams = cityId ? [cityId, cityId, cityId] : [];
  const total = get(`SELECT COUNT(*) c ${base} ${cityCond}`, now(), ...cityParams).c;
  const rows = all(`SELECT a.* ${base} ${cityCond} ORDER BY a.created_at DESC LIMIT ? OFFSET ?`, now(), ...cityParams, limit, offset);
  ok(res, { list: rows.map(a => shape(a, req.user)).filter(Boolean), total });
});

// 我的领养（含已领养/已关闭）
r.get('/adoptions/mine', authRequired, (req, res) => {
  const rows = all('SELECT * FROM t_adoption WHERE publisher_id=? ORDER BY created_at DESC LIMIT 100', req.user.id);
  ok(res, { list: rows.map(a => shape(a, req.user)).filter(Boolean) });
});

// 领养详情（审计 P2-12：独立详情/分享路由）
r.get('/adoptions/:id', authOptional, (req, res) => {
  const a = get('SELECT * FROM t_adoption WHERE id=?', Number(req.params.id));
  if (!a) return fail(res, 40001, '领养信息不存在');
  const isMine = req.user && req.user.id === a.publisher_id;
  // 未过审仅发布者可见；已关闭仅发布者可见
  if ((a.audit_status !== 1 || a.status === 4) && !isMine) return fail(res, 40001, '领养信息不存在或已下架');
  ok(res, shape(a, req.user));
});

// 档案当前领养信息（审计 P1-22：未过审不公开，本人可见并标审核中）
r.get('/animals/:id/adoption', authOptional, (req, res) => {
  const a = get('SELECT * FROM t_adoption WHERE animal_id=? ORDER BY id DESC LIMIT 1', Number(req.params.id));
  if (!a) return ok(res, { adoption: null });
  const isMine = req.user && req.user.id === a.publisher_id;
  if (a.audit_status !== 1 && !isMine) return ok(res, { adoption: null });
  ok(res, { adoption: shape(a, req.user) });
});

// 发布领养信息（依附档案；30 天内最多 3 条；机审拦截进人工队列）
r.post('/adoptions', authRequired, (req, res) => {
  const pubErr = checkPublish(req.user);
  if (pubErr) return fail(res, 40103, pubErr);
  if (req.user.teen_mode) return fail(res, 40301, '青少年模式下无法发布领养信息');
  const b = req.body || {};
  const aid = Number(b.animal_id);
  const animal = get('SELECT * FROM t_animal WHERE id=? AND status IN (0,1)', aid);
  if (!animal) return fail(res, 40001, '档案不存在');
  // 审计 P1-21：仅档案创建者可发布领养信息
  if (animal.creator_id !== req.user.id) return fail(res, 40301, '仅档案创建者可发布领养信息');
  if (animal.lifecycle === 5) return fail(res, 40003, '纪念档案不可发布领养');
  if (animal.lifecycle === 4) return fail(res, 40003, '该档案已被领养');
  const active = get('SELECT 1 FROM t_adoption WHERE animal_id=? AND status IN (1,2)', aid);
  if (active) return fail(res, 40901, '该档案已有进行中的领养信息');
  const cnt = get('SELECT COUNT(*) c FROM t_adoption WHERE publisher_id=? AND created_at>?', req.user.id, now() - 30 * DAY).c;
  if (cnt >= 3) return fail(res, 42901, '30 天内最多发布 3 条领养信息');

  const gender = [1, 2, 3].includes(Number(b.gender)) ? Number(b.gender) : null;
  const ageRange = b.age_range ? requireStr(b.age_range, '年龄段', 16) : null;
  const neutered = [0, 1, 2].includes(Number(b.is_neutered)) ? Number(b.is_neutered) : 0;
  const vaccinated = [0, 1, 2].includes(Number(b.is_vaccinated)) ? Number(b.is_vaccinated) : 0;
  const vaccine = b.vaccine ? requireStr(b.vaccine, '疫苗情况', 64) : null;
  const health = b.health ? requireStr(b.health, '健康状况', 64) : null;
  const temper = [1, 2, 3, 4, 5, 6].includes(Number(b.temper)) ? Number(b.temper) : null;
  const requirement = b.requirement ? requireStr(b.requirement, '领养要求', 500) : null;
  const contactType = Number(b.contact_type) === 2 ? 2 : 1;
  const contact = contactType === 2 ? requireStr(b.contact, '联系方式', 64) : null;
  const sameCity = b.same_city ? 1 : 0;
  const acceptVisit = b.accept_visit ? 1 : 0;

  const text = [ageRange, vaccine, health, requirement, contact].filter(Boolean).join(' ');
  const auditStatus = hitSensitive(text) ? 0 : 1;
  const t = now();
  const info = run(`INSERT INTO t_adoption(animal_id,publisher_id,gender,age_range,is_neutered,is_vaccinated,vaccine,health,temper,
    requirement,same_city,accept_visit,contact_type,contact,status,audit_status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
    aid, req.user.id, gender, ageRange, neutered, vaccinated, vaccine, health, temper,
    requirement, sameCity, acceptVisit, contactType, contact, auditStatus, t, t);
  ok(res, { id: Number(info.lastInsertRowid), audit_status: auditStatus, under_review: auditStatus === 0 });
});

// 变更状态：仅发布者；待领养→沟通中→已领养/已关闭
r.patch('/adoptions/:id', authRequired, (req, res) => {
  const id = Number(req.params.id);
  const a = get('SELECT * FROM t_adoption WHERE id=?', id);
  if (!a) return fail(res, 40001, '领养信息不存在');
  if (a.publisher_id !== req.user.id) return fail(res, 40301, '仅发布者可变更状态');
  const status = Number(req.body?.status);
  if (![2, 3, 4].includes(status)) return fail(res, 40001, '参数不合法');
  if (a.status === 3 || a.status === 4) return fail(res, 40003, '该领养信息已结束');
  const t = now();
  // 已领养：7 天后从分类页下架，档案联动生命周期
  const expireAt = status === 3 ? t + 7 * DAY : null;
  tx(() => {
    run('UPDATE t_adoption SET status=?, expire_at=?, updated_at=? WHERE id=?', status, expireAt, t, id);
    if (status === 3) run('UPDATE t_animal SET lifecycle=4, updated_at=? WHERE id=?', t, a.animal_id);
  });
  ok(res, { status, expire_at: expireAt });
});

// 重新发布（审计 P2-12：已关闭的领养信息可重发，重新走机审）
r.post('/adoptions/:id/republish', authRequired, (req, res) => {
  const id = Number(req.params.id);
  const a = get('SELECT * FROM t_adoption WHERE id=?', id);
  if (!a) return fail(res, 40001, '领养信息不存在');
  if (a.publisher_id !== req.user.id) return fail(res, 40301, '仅发布者可重新发布');
  if (a.status !== 4) return fail(res, 40003, '仅已关闭的领养信息可重新发布');
  const animal = get('SELECT * FROM t_animal WHERE id=? AND status IN (0,1)', a.animal_id);
  if (!animal) return fail(res, 40001, '档案不存在或已下架');
  if (animal.lifecycle === 5) return fail(res, 40003, '纪念档案不可发布领养');
  if (animal.lifecycle === 4) return fail(res, 40003, '该档案已被领养');
  if (get('SELECT 1 FROM t_adoption WHERE animal_id=? AND status IN (1,2) AND id!=?', a.animal_id, id))
    return fail(res, 40901, '该档案已有进行中的领养信息');
  const cnt = get('SELECT COUNT(*) c FROM t_adoption WHERE publisher_id=? AND created_at>?', req.user.id, now() - 30 * DAY).c;
  if (cnt >= 3) return fail(res, 42901, '30 天内最多发布 3 条领养信息');
  const text = [a.age_range, a.vaccine, a.health, a.requirement, a.contact].filter(Boolean).join(' ');
  const auditStatus = hitSensitive(text) ? 0 : 1;
  const t = now();
  run('UPDATE t_adoption SET status=1, audit_status=?, expire_at=NULL, created_at=?, updated_at=? WHERE id=?', auditStatus, t, t, id);
  ok(res, { id, audit_status: auditStatus, under_review: auditStatus === 0 });
});

// 30 天无进展提醒 + 已领养到期下架标记（聚合任务调用）
export function adoptionMaintenance() {
  const t = now();
  const stale = all(`SELECT * FROM t_adoption WHERE status IN (1,2) AND audit_status=1 AND updated_at<?
    AND (reminded_at IS NULL OR reminded_at<updated_at)`, t - 30 * DAY);
  for (const a of stale) {
    pushMessage(a.publisher_id, 4, 6, null, 3, a.animal_id, '你发布的领养信息已超过 30 天无进展，请及时更新状态，避免过期信息堆积');
    run('UPDATE t_adoption SET reminded_at=? WHERE id=?', t, a.id);
  }
}

export default r;
