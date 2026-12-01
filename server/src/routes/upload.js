import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { get, all, run, now } from '../db.js';
import { ok, fail, authRequired, adminRequired } from '../util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads');

// 审计 P1-29：扩展名白名单 + 大小上限 + magic bytes + 频次/日配额
const IMG_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic']);
const VIDEO_EXT = new Set(['.mp4', '.mov']);
const ALLOWED = new Set([...IMG_EXT, ...VIDEO_EXT]);
const MAX_IMG = 10 * 1024 * 1024;   // 图片 10MB
const MAX_VIDEO = 20 * 1024 * 1024; // 视频 20MB

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: MAX_VIDEO },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED.has(ext)) return cb(new Error('不支持的文件格式'));
    cb(null, true);
  },
});

// magic bytes 校验：文件头与扩展名类别必须一致（heic 放宽为 ftyp 盒）
function magicOk(filePath, ext) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    fs.readSync(fd, buf, 0, 16, 0);
    if (ext === '.jpg' || ext === '.jpeg') return buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
    if (ext === '.png') return buf.toString('hex', 0, 8) === '89504e470d0a1a0a';
    if (ext === '.webp') return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    if (buf.toString('ascii', 4, 8) === 'ftyp') return true; // mp4 / mov / heic 共用 ISO BMFF 盒
    return false;
  } catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// 频次：每分钟最多 10 次；日配额：图片 100MB / 视频 200MB
const uploadHits = new Map(); // uid -> { count, resetAt }
function rateLimited(uid) {
  const rec = uploadHits.get(uid);
  const t = now();
  if (!rec || t > rec.resetAt) { uploadHits.set(uid, { count: 1, resetAt: t + 60_000 }); return false; }
  rec.count++;
  return rec.count > 10;
}
function dayStart() { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }
function quotaOk(uid, size, isVideo) {
  const row = get('SELECT COALESCE(SUM(size),0) s FROM t_upload_log WHERE user_id=? AND is_video=? AND created_at>=?', uid, isVideo ? 1 : 0, dayStart());
  const cap = isVideo ? 200 * 1024 * 1024 : 100 * 1024 * 1024;
  return (row?.s || 0) + size <= cap;
}

function handleUpload(req, res, { adminOnlyImage = false } = {}) {
  upload.single('file')(req, res, (err) => {
    if (err) return fail(res, 40001, err.message === 'File too large' ? '文件超过20MB上限' : err.message);
    if (!req.file) return fail(res, 40001, '缺少文件');
    const ext = path.extname(req.file.filename).toLowerCase();
    const isVideo = VIDEO_EXT.has(ext);
    const cleanup = () => { try { fs.unlinkSync(req.file.path); } catch {} };
    if (adminOnlyImage && isVideo) { cleanup(); return fail(res, 40001, '管理端仅支持图片（jpg/png/webp）'); }
    if (isVideo && req.file.size > MAX_VIDEO) { cleanup(); return fail(res, 40001, '视频超过20MB上限'); }
    if (!isVideo && req.file.size > MAX_IMG) { cleanup(); return fail(res, 40001, '图片超过10MB上限'); }
    if (!magicOk(req.file.path, ext)) { cleanup(); return fail(res, 40001, '文件内容与格式不符，已拒绝'); }
    const uid = req.user?.id || req.admin?.id;
    if (!adminOnlyImage) {
      if (rateLimited(uid)) { cleanup(); return fail(res, 42901, '上传太频繁，请稍后再试'); }
      if (!quotaOk(uid, req.file.size, isVideo)) { cleanup(); return fail(res, 42901, '今日上传容量已达上限，请明天再试'); }
      run('INSERT INTO t_upload_log(user_id,size,is_video,created_at) VALUES(?,?,?,?)', uid, req.file.size, isVideo ? 1 : 0, now());
    }
    ok(res, {
      url: `/uploads/${req.file.filename}`,
      media_type: isVideo ? 2 : 1,
      size: Math.round(req.file.size / 1024),
    });
  });
}

// ---- 孤儿文件清理（审计 P2-17）：上传后未关联任何内容且超过 24h 的文件定期删除 ----
// 引用来源：帖子媒体/档案封面/用户头像/勋章图/Banner图/举报凭证/求助与档案 images JSON
function collectReferenced() {
  const set = new Set();
  const add = (u) => {
    if (typeof u !== 'string') return;
    const m = u.match(/\/uploads\/([^"'\s?#]+)/);
    if (m) set.add(m[1]);
  };
  const scanCol = (sql) => { try { for (const row of all(sql)) for (const v of Object.values(row)) add(v); } catch {} };
  scanCol('SELECT url, cover_url FROM t_post_media');
  scanCol('SELECT cover_url FROM t_animal');
  scanCol('SELECT avatar_url FROM t_user');
  scanCol('SELECT avatar_url FROM t_admin_user');
  scanCol('SELECT icon_url FROM t_badge');
  scanCol('SELECT image_url FROM t_banner');
  scanCol('SELECT evidence_url, images FROM t_report');
  scanCol('SELECT images FROM t_help_request');
  return set;
}
export function cleanOrphanUploads() {
  try {
    const referenced = collectReferenced();
    const cutoff = Date.now() - 24 * 3600_000;
    let removed = 0;
    for (const f of fs.readdirSync(UPLOAD_DIR)) {
      if (referenced.has(f)) continue;
      const fp = path.join(UPLOAD_DIR, f);
      const st = fs.statSync(fp);
      if (!st.isFile() || st.mtimeMs > cutoff) continue; // 24h 宽限：刚上传还没提交的不动
      fs.unlinkSync(fp);
      removed++;
    }
    if (removed) console.log(`[upload] 清理孤儿文件 ${removed} 个`);
  } catch (e) { console.error('cleanOrphanUploads:', e.message); }
}

const r = Router();
r.post('/upload', authRequired, (req, res) => handleUpload(req, res));

// 管理员上传（头像/运营位图片/勋章图片）：独立鉴权，不与用户令牌混用
r.post('/admin/upload', adminRequired, (req, res) => handleUpload(req, res, { adminOnlyImage: true }));

export default r;