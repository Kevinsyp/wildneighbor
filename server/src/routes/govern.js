import { Router } from 'express';
import { get, run, now } from '../db.js';
import { ok, fail, authRequired, strLen } from '../util.js';

const r = Router();

const REASONS = { 1: '违法违规', 2: '色情低俗', 3: '血腥虐待', 4: '虚假信息', 5: '侵权', 6: '骚扰谩骂', 7: '虚假领养', 8: '涉及未成年人' };

r.post('/reports', authRequired, (req, res) => {
  const b = req.body || {};
  const ot = Number(b.object_type), oid = Number(b.object_id), reason = Number(b.reason_type);
  // 审计 P1-26：举报对象补领养(5)/求助(6)
  if (![1, 2, 3, 4, 5, 6].includes(ot) || !oid || !REASONS[reason]) return fail(res, 40001, '参数不合法');
  if (ot === 5 && !get('SELECT 1 FROM t_adoption WHERE id=?', oid)) return fail(res, 40001, '领养信息不存在');
  if (ot === 6 && !get('SELECT 1 FROM t_help_request WHERE id=?', oid)) return fail(res, 40001, '求助不存在');
  if (b.description && strLen(b.description) > 500) return fail(res, 40002, '补充说明上限500字');
  const dup = get('SELECT 1 FROM t_report WHERE reporter_id=? AND object_type=? AND object_id=? AND status IN (0,1)', req.user.id, ot, oid);
  if (dup) return fail(res, 40901, '已提交过举报，正在处理中');
  const priority = reason === 8 || reason === 3 ? 3 : 1;
  run(`INSERT INTO t_report(reporter_id,object_type,object_id,reason_type,description,priority,status,created_at)
    VALUES(?,?,?,?,?,?,0,?)`, req.user.id, ot, oid, reason, b.description || null, priority, now());
  ok(res, { submitted: true, message: '举报已提交，我们会尽快处理并通知结果' });
});

r.get('/reports/reasons', (req, res) => {
  ok(res, { list: Object.entries(REASONS).map(([k, v]) => ({ type: Number(k), label: v })) });
});

export default r;