import crypto from 'node:crypto';
import { Router } from 'express';
import { get, run, now } from '../db.js';
import { ok, fail, ApiError, signToken, signRefresh, verifyRefresh, parseBirthDate, wrap } from '../util.js';
import { findLocalUser, ensureLocalUser, sessionOf } from '../auth-core.js';

const r = Router();

// ---- 验码防暴力（审计 P1-28）----
const SMS_MAX_FAIL = 5; // 同一验证码错 5 次即作废
function smsFail(rec) {
  const fails = (rec.fail_count || 0) + 1;
  if (fails >= SMS_MAX_FAIL) {
    run('UPDATE t_sms_code SET used=1, fail_count=? WHERE id=?', fails, rec.id);
    return '验证码错误次数过多，已作废，请重新获取';
  }
  run('UPDATE t_sms_code SET fail_count=? WHERE id=?', fails, rec.id);
  return `验证码错误，还可尝试${SMS_MAX_FAIL - fails}次`;
}
// 发码/验码 IP 限频：单 IP 10 分钟最多 30 次
const smsIpAttempts = new Map();
function smsIpLimited(ip) {
  const rec = smsIpAttempts.get(ip);
  const t = Date.now();
  if (!rec || t > rec.resetAt) { smsIpAttempts.set(ip, { count: 1, resetAt: t + 10 * 60_000 }); return false; }
  rec.count++;
  return rec.count > 30;
}

// 注册合规前置校验（审计 P0-3）：协议勾选与 14 岁门槛必须在云端开户/验码之前完成，
// 否则失败重试会被当「云端老用户」自动建档，绕过协议与年龄门槛。
// 返回 { profile } 或 { error }；本地已有账号（老用户登录）不要求补填资料。
function precheckRegister(body, phone) {
  if (findLocalUser(phone)) return { profile: null }; // 本站已有档：沿用既有资料
  if (!body.agreed) return { error: '请先阅读并勾选用户协议与隐私政策' };
  const dateStr = String(body.birth_date || (body.birth_year ? `${Number(body.birth_year)}-01-01` : ''));
  if (!dateStr) return { error: '请选择出生日期' };
  const p = parseBirthDate(dateStr);
  if (p.error) return { error: p.error === '须年满14周岁' ? '须年满14周岁方可注册' : p.error };
  return { profile: { agreed: true, birth_date: p.date } };
}

// 开发模式验证码回传：仅本地联调用，生产（SMS_DEV_MODE=0）完全关闭
const DEV_SMS = process.env.NODE_ENV !== 'production' && process.env.SMS_DEV_MODE !== '0';

// ---- 云端 Auth 通道（真实短信）----
const CLOUD_ENDPOINT = process.env.WN_CLOUD_ENDPOINT || 'https://wbapp-w9nzionfvirtji1jtvpysc.app.workbuddy.host';
const CLOUD_KEY = process.env.WN_CLOUD_KEY || 'wbpk_w9nZiONFViRTJI1jTvpYsC_FC0Hq8bw8vJIdJTlY8XVvR3OVLNVH0by';
const cloudHeaders = { 'Content-Type': 'application/json', 'x-wb-webapp-access-key': CLOUD_KEY };

async function cloudFetch(path, body, bearer) {
  const headers = { ...cloudHeaders };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  const resp = await fetch(`${CLOUD_ENDPOINT}/.cloud/auth/v1${path}`, {
    method: body ? 'POST' : 'GET', headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const data = await resp.json().catch(() => null);
  return { ok: resp.ok, status: resp.status, data };
}

// 云端英文报错归一化为中文提示
function cloudErrMsg(desc, fallback) {
  const s = String(desc || '');
  if (/per minute|1 text message/i.test(s)) return '发送过于频繁，请60秒后重试';
  if (/already|exists|registered/i.test(s)) return '该手机号已注册，请直接登录';
  if (/not exist/i.test(s)) return '该手机号尚未注册，请先注册';
  return fallback;
}

// 发码：60秒间隔、单号单日10次（本地频控）+ 云端真实短信下发
r.post('/auth/sms-cloud', wrap(async (req, res) => {
  const { phone } = req.body || {};
  if (!/^1\d{10}$/.test(phone || '')) return fail(res, 40001, '手机号格式错误');
  if (smsIpLimited(req.ip || 'unknown')) return fail(res, 42901, '操作过于频繁，请10分钟后再试');
  const last = get('SELECT created_at FROM t_sms_code WHERE phone=? ORDER BY id DESC LIMIT 1', phone);
  if (last && now() - last.created_at < 60_000) return fail(res, 42902, '发送过于频繁，请60秒后重试');
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const cnt = get('SELECT COUNT(*) c FROM t_sms_code WHERE phone=? AND created_at>=?', phone, dayStart.getTime());
  if (cnt.c >= 10) return fail(res, 42901, '今日验证码次数已达上限');
  let r2;
  try { r2 = await cloudFetch('/verification', { phone_number: `+86 ${phone}`, target: 'ANY' }); }
  catch { return fail(res, 50001, '短信服务暂不可用，请稍后重试'); }
  if (!r2.ok || !r2.data?.verification_id) {
    return fail(res, 50001, cloudErrMsg(r2.data?.error_description, '验证码发送失败，请稍后重试'));
  }
  // verification_id 暂存于验证码表（code 列复用），5分钟有效；真实码只在用户手机短信里
  run('INSERT INTO t_sms_code(phone,code,expire_at,used,created_at) VALUES(?,?,?,0,?)',
    phone, r2.data.verification_id, now() + 5 * 60_000, now());
  ok(res, { expires_in: 300 });
}));

// ---- 验码登录/注册（唯一真实入口）----
// 云端为注册状态权威：signin 成功=老用户；404=新用户。
// 登录遇新用户 → 40010 引导注册；注册遇老用户 → 直接沿用资料登录成功（不再互相拒绝）。
// 任何情况下都不再要求「补填资料绑定」，杜绝登录↔注册死循环。
r.post('/auth/login/sms-cloud', wrap(async (req, res) => {
  const { phone, code, agreed, birth_date, birth_year, mode } = req.body || {};
  const isRegister = mode === 'register';
  if (!/^1\d{10}$/.test(phone || '')) return fail(res, 40001, '手机号格式错误');
  if (!/^\d{6}$/.test(String(code || ''))) return fail(res, 40001, '请输入6位验证码');
  if (smsIpLimited(req.ip || 'unknown')) return fail(res, 42901, '操作过于频繁，请10分钟后再试');
  if (mode && !isRegister && mode !== 'login') return fail(res, 40001, '登录模式参数错误');
  // 合规前置（P0-3）：新账号注册必须先过协议与生日校验，再消耗验证码/云端开户；
  // 本站已有档的老用户不要求补填，直接沿用既有资料。
  let regProfile = null;
  if (isRegister) {
    const pre = precheckRegister(req.body || {}, phone);
    if (pre.error) return fail(res, 40001, pre.error);
    regProfile = pre.profile;
  }
  const rec = get('SELECT * FROM t_sms_code WHERE phone=? AND used=0 ORDER BY id DESC LIMIT 1', phone);
  if (!rec) return fail(res, 40001, '请先获取验证码');
  if (rec.expire_at < now()) return fail(res, 40001, '验证码已过期，请重新获取');

  let verified;
  try { verified = await cloudFetch('/verification/verify', { verification_id: rec.code, verification_code: String(code) }); }
  catch { return fail(res, 50001, '短信服务暂不可用，请稍后重试'); }
  if (!verified.ok) {
    const msg = verified.data?.error_description || '';
    // 审计 P1-28：云端判错计入本地失败次数，错 5 次作废该验证码
    if (verified.status === 400 || /验证码|verification/i.test(msg)) return fail(res, 40001, smsFail(rec));
    return fail(res, 50001, '验证码校验失败，请稍后重试');
  }
  const vt = verified.data?.verification_token;
  if (!vt) return fail(res, 50001, '验证码校验异常，请重新获取');
  run('UPDATE t_sms_code SET used=1 WHERE id=?', rec.id);

  let session, cloudIsNew = false;
  try {
    const signin = await cloudFetch('/signin', { username: `+86 ${phone}`, verification_token: vt });
    if (signin.ok && signin.data?.access_token) {
      session = signin.data;
    } else if (signin.status === 404 || /not exist/i.test(signin.data?.error_description || '')) {
      // 云端无此账号：登录模式引导去注册；注册模式就地开户
      if (!isRegister) return fail(res, 40010, '该手机号尚未注册，请先注册');
      cloudIsNew = true;
      const signup = await cloudFetch('/signup', { phone_number: `+86 ${phone}`, verification_token: vt });
      if (signup.ok && signup.data?.access_token) session = signup.data;
      else if (/already|exists|registered/i.test(signup.data?.error_description || '')) {
        // 竞态兜底：云端已存在则复用同一凭证登录，沿用既有资料
        const retry = await cloudFetch('/signin', { username: `+86 ${phone}`, verification_token: vt });
        if (retry.ok && retry.data?.access_token) session = retry.data;
        else return fail(res, 50001, '登录失败，请重新获取验证码后重试');
      } else return fail(res, 50001, cloudErrMsg(signup.data?.error_description, '注册失败，请稍后重试'));
    } else return fail(res, 50001, cloudErrMsg(signin.data?.error_description, '登录失败，请稍后重试'));
  } catch { return fail(res, 50001, '短信服务暂不可用，请稍后重试'); }

  let identity;
  try { identity = await verifyCloudSession(session.access_token); }
  catch { return fail(res, 50001, '登录校验服务暂不可用，请稍后重试'); }
  if (!identity) return fail(res, 40101, '登录凭证无效或已过期，请重新获取验证码');
  if (!/^1\d{10}$/.test(identity.phone) || identity.phone !== phone) return fail(res, 40001, '云端账号手机号不匹配');

  try {
    // 仅「云端新账号 + 注册模式」要求资料；其余一律沿用既有资料或自动建档，绝不要求补填
    const needProfile = isRegister && cloudIsNew;
    const result = ensureLocalUser({
      cloudUid: identity.cloudUid, phone,
      profile: needProfile ? regProfile : null,
      requireProfile: needProfile,
    });
    ok(res, sessionOf(result));
  } catch (e) {
    if (e instanceof ApiError) return fail(res, e.code, e.message);
    throw e;
  }
}));

// 云端 user/me：gotrue 风格，用户 id 字段为 sub
async function verifyCloudSession(accessToken) {
  const resp = await fetch(`${CLOUD_ENDPOINT}/.cloud/auth/v1/user/me`, {
    headers: { Authorization: `Bearer ${accessToken}`, 'x-wb-webapp-access-key': CLOUD_KEY },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) return null;
  const data = await resp.json().catch(() => null);
  const u = data?.user || data?.data?.user || data?.data || data;
  const uid = u?.sub || u?.id || u?.uid;
  if (!u || !uid) return null;
  const raw = String(u.phone || u.phone_number || '').replace(/\D/g, '');
  const phone = raw.startsWith('86') && raw.length === 13 ? raw.slice(2) : raw;
  return { cloudUid: String(uid), phone };
}

// 前端已持有云端 access_token 时的直登通道（同样沿用/自动建档，无补填要求）
r.post('/auth/login/cloud', wrap(async (req, res) => {
  const { access_token } = req.body || {};
  if (!access_token || typeof access_token !== 'string') return fail(res, 40001, '缺少登录凭证');
  let identity;
  try { identity = await verifyCloudSession(access_token); }
  catch { return fail(res, 50001, '登录校验服务暂不可用，请稍后重试'); }
  if (!identity) return fail(res, 40101, '登录凭证无效或已过期，请重新获取验证码');
  if (!/^1\d{10}$/.test(identity.phone)) return fail(res, 40001, '云端账号缺少有效手机号');
  try {
    ok(res, sessionOf(ensureLocalUser({ cloudUid: identity.cloudUid, phone: identity.phone })));
  } catch (e) {
    if (e instanceof ApiError) return fail(res, e.code, e.message);
    throw e;
  }
}));

// ---- 本地开发验证码（仅 DEV_SMS，生产关闭）----
r.post('/auth/sms-code', (req, res) => {
  if (!DEV_SMS) return fail(res, 40001, '请使用短信验证码登录');
  const { phone } = req.body || {};
  if (!/^1\d{10}$/.test(phone || '')) return fail(res, 40001, '手机号格式错误');
  const last = get('SELECT created_at FROM t_sms_code WHERE phone=? ORDER BY id DESC LIMIT 1', phone);
  if (last && now() - last.created_at < 60_000) return fail(res, 42902, '发送过于频繁，请60秒后重试');
  const code = String(crypto.randomInt(100000, 1000000));
  run('INSERT INTO t_sms_code(phone,code,expire_at,used,created_at) VALUES(?,?,?,0,?)',
    phone, code, now() + 5 * 60_000, now());
  ok(res, { dev_code: code, expires_in: 300 });
});

r.post('/auth/login/phone', (req, res) => {
  if (!DEV_SMS) return fail(res, 40001, '请使用短信验证码登录');
  const { phone, code, agreed, birth_date, birth_year, mode } = req.body || {};
  const isRegister = mode === 'register';
  if (!/^1\d{10}$/.test(phone || '')) return fail(res, 40001, '手机号格式错误');
  // 合规前置（P0-3）：与云端链路一致，新账号注册先校验协议与生日
  let regProfile = null;
  if (isRegister) {
    const pre = precheckRegister(req.body || {}, phone);
    if (pre.error) return fail(res, 40001, pre.error);
    regProfile = pre.profile;
  }
  const rec = get('SELECT * FROM t_sms_code WHERE phone=? AND used=0 ORDER BY id DESC LIMIT 1', phone);
  if (!rec) return fail(res, 40001, '请先获取验证码');
  if (rec.expire_at < now()) return fail(res, 40001, '验证码已过期，请重新获取');
  // 审计 P1-28：本地验码同样错 5 次作废
  if (rec.code !== String(code)) return fail(res, 40001, smsFail(rec));
  const local = findLocalUser(phone);
  // 登录模式遇新号：不消耗验证码，直接引导去注册（与云端链路一致）
  if (!isRegister && !local) return fail(res, 40010, '该手机号尚未注册，请先注册');
  try {
    const result = ensureLocalUser({
      phone,
      profile: isRegister && !local ? regProfile : null,
      requireProfile: isRegister && !local,
    });
    run('UPDATE t_sms_code SET used=1 WHERE id=?', rec.id);
    ok(res, sessionOf(result));
  } catch (e) {
    if (e instanceof ApiError) return fail(res, e.code, e.message);
    throw e;
  }
});

r.post('/auth/refresh', (req, res) => {
  try {
    const uid = verifyRefresh(req.body?.refresh_token);
    const u = get('SELECT id,status FROM t_user WHERE id=? AND is_deleted=0', uid);
    // 审计 P1-20：注销冷静期旧 refresh 同样失效，须重新登录撤销注销
    if (!u || u.status === 3 || u.status === 4 || u.status === 5) return fail(res, 40103, '账号不可用');
    ok(res, { token: signToken(uid), refresh_token: signRefresh(uid) });
  } catch { fail(res, 40102, '令牌过期，请重新登录'); }
});

export default r;
