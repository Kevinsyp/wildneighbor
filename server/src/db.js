import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, '..', 'data');
import fs from 'node:fs';
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(__dirname, '..', 'uploads'), { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'wildneighbor.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = OFF');

// 表结构按 PRD 第6章：t_ 前缀、枚举 TINYINT 编码、时间存毫秒时间戳、
// 计数冗余列、唯一索引兜底并发。SQLite 类型映射：BIGINT->INTEGER, DECIMAL->REAL, DATETIME(3)->INTEGER(ms)
db.exec(`
CREATE TABLE IF NOT EXISTS t_user (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_no TEXT NOT NULL UNIQUE,
  phone TEXT UNIQUE,
  phone_hash TEXT,
  wx_openid TEXT UNIQUE,
  nickname TEXT NOT NULL,
  avatar_url TEXT,
  gender INTEGER NOT NULL DEFAULT 3,
  birth_year INTEGER,
  signature TEXT,
  default_visibility INTEGER NOT NULL DEFAULT 3,
  default_location_show INTEGER NOT NULL DEFAULT 1,
  teen_mode INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 0,
  risk_flag INTEGER NOT NULL DEFAULT 0,
  agreed_at INTEGER,
  last_login_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_user_status ON t_user(status);
CREATE INDEX IF NOT EXISTS idx_user_phone_hash ON t_user(phone_hash);

CREATE TABLE IF NOT EXISTS t_user_setting (
  user_id INTEGER PRIMARY KEY,
  push_like INTEGER NOT NULL DEFAULT 1,
  push_comment INTEGER NOT NULL DEFAULT 1,
  push_follow INTEGER NOT NULL DEFAULT 1,
  push_system INTEGER NOT NULL DEFAULT 1,
  personalized_rec INTEGER NOT NULL DEFAULT 1,
  searchable_by_no INTEGER NOT NULL DEFAULT 1,
  follow_list_visibility INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS t_follow (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  follower_id INTEGER NOT NULL,
  target_type INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  is_mutual INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE(follower_id, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS idx_follow_target ON t_follow(target_type, target_id);

CREATE TABLE IF NOT EXISTS t_block (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  blocked_user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, blocked_user_id)
);

CREATE TABLE IF NOT EXISTS t_post (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT NOT NULL UNIQUE,
  author_id INTEGER NOT NULL,
  type INTEGER NOT NULL,
  title TEXT,
  content TEXT NOT NULL,
  animal_id INTEGER,
  location_id INTEGER,
  location_show INTEGER NOT NULL DEFAULT 1,
  lng REAL,
  lat REAL,
  geohash TEXT,
  visibility INTEGER NOT NULL DEFAULT 3,
  rating REAL,
  animal_health INTEGER,
  animal_temper INTEGER,
  rating_visible INTEGER NOT NULL DEFAULT 1,
  audit_status INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 0,
  like_count INTEGER NOT NULL DEFAULT 0,
  comment_count INTEGER NOT NULL DEFAULT 0,
  favorite_count INTEGER NOT NULL DEFAULT 0,
  view_count INTEGER NOT NULL DEFAULT 0,
  publish_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_author ON t_post(author_id, publish_at);
CREATE INDEX IF NOT EXISTS idx_post_animal ON t_post(animal_id, publish_at);
CREATE INDEX IF NOT EXISTS idx_post_feed ON t_post(visibility, status, audit_status, publish_at);
CREATE INDEX IF NOT EXISTS idx_post_loc ON t_post(location_id);
CREATE INDEX IF NOT EXISTS idx_post_geohash ON t_post(geohash);

CREATE TABLE IF NOT EXISTS t_post_media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  media_type INTEGER NOT NULL,
  url TEXT NOT NULL,
  cover_url TEXT,
  width INTEGER,
  height INTEGER,
  duration INTEGER,
  size INTEGER,
  sort INTEGER NOT NULL,
  audit_status INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_post ON t_post_media(post_id, sort);

CREATE TABLE IF NOT EXISTS t_tag (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  type INTEGER NOT NULL,
  use_count INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS t_post_tag (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  tag_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(post_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_pt_tag ON t_post_tag(tag_id);

CREATE TABLE IF NOT EXISTS t_draft (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type INTEGER NOT NULL,
  payload TEXT NOT NULL,
  animal_id INTEGER,
  updated_at INTEGER NOT NULL,
  expire_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_draft_user ON t_draft(user_id, updated_at);

CREATE TABLE IF NOT EXISTS t_animal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  animal_no TEXT NOT NULL UNIQUE,
  category INTEGER NOT NULL,
  custom_species TEXT,
  primary_name TEXT NOT NULL,
  dominant_temper INTEGER NOT NULL DEFAULT 6,
  current_health INTEGER NOT NULL DEFAULT 6,
  lifecycle INTEGER NOT NULL DEFAULT 1,
  is_neutered INTEGER NOT NULL DEFAULT 0,
  cover_url TEXT NOT NULL,
  cover_post_id INTEGER,
  location_id INTEGER,
  lng REAL,
  lat REAL,
  geohash TEXT,
  creator_id INTEGER NOT NULL,
  first_record_at INTEGER NOT NULL,
  last_record_at INTEGER NOT NULL,
  post_count INTEGER NOT NULL DEFAULT 0,
  media_count INTEGER NOT NULL DEFAULT 0,
  rating_avg REAL NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  like_count INTEGER NOT NULL DEFAULT 0,
  favorite_count INTEGER NOT NULL DEFAULT 0,
  follower_count INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  merged_to INTEGER,
  sensitive_level INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_animal_cat_loc ON t_animal(category, location_id);
CREATE INDEX IF NOT EXISTS idx_animal_geohash ON t_animal(geohash);
CREATE INDEX IF NOT EXISTS idx_animal_fresh ON t_animal(lifecycle, last_record_at);
CREATE INDEX IF NOT EXISTS idx_animal_creator ON t_animal(creator_id);

CREATE TABLE IF NOT EXISTS t_animal_name (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  animal_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  use_count INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  UNIQUE(animal_id, name)
);

CREATE TABLE IF NOT EXISTS t_animal_location (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  animal_id INTEGER NOT NULL,
  location_id INTEGER NOT NULL,
  lng REAL,
  lat REAL,
  record_count INTEGER NOT NULL DEFAULT 1,
  last_record_at INTEGER NOT NULL,
  UNIQUE(animal_id, location_id)
);

CREATE TABLE IF NOT EXISTS t_animal_status_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  animal_id INTEGER NOT NULL,
  dim INTEGER NOT NULL,
  from_value INTEGER,
  to_value INTEGER NOT NULL,
  operator_type INTEGER NOT NULL,
  operator_id INTEGER,
  confirm_count INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  evidence_url TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asl_animal ON t_animal_status_log(animal_id, created_at);

CREATE TABLE IF NOT EXISTS t_post_cotag (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  animal_id INTEGER NOT NULL,
  sort INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(post_id, animal_id)
);

CREATE TABLE IF NOT EXISTS t_like (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  object_type INTEGER NOT NULL,
  object_id INTEGER NOT NULL,
  is_author INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, object_type, object_id)
);
CREATE INDEX IF NOT EXISTS idx_like_object ON t_like(object_type, object_id);

CREATE TABLE IF NOT EXISTS t_favorite (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  object_type INTEGER NOT NULL,
  object_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, object_type, object_id)
);
CREATE INDEX IF NOT EXISTS idx_fav_object ON t_favorite(object_type, object_id);

CREATE TABLE IF NOT EXISTS t_rating (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER UNIQUE,
  animal_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  score REAL NOT NULL,
  content TEXT,
  visible INTEGER NOT NULL DEFAULT 1,
  is_counted INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rating_au ON t_rating(animal_id, user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_rating_counted ON t_rating(animal_id, is_counted);

CREATE TABLE IF NOT EXISTS t_comment (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  object_type INTEGER NOT NULL,
  object_id INTEGER NOT NULL,
  author_id INTEGER NOT NULL,
  root_id INTEGER,
  parent_id INTEGER,
  content TEXT NOT NULL,
  like_count INTEGER NOT NULL DEFAULT 0,
  author_liked INTEGER NOT NULL DEFAULT 0,
  audit_status INTEGER NOT NULL DEFAULT 1,
  status INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comment_object ON t_comment(object_type, object_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comment_root ON t_comment(root_id);

CREATE TABLE IF NOT EXISTS t_location (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER,
  level INTEGER NOT NULL,
  name TEXT NOT NULL,
  adcode TEXT,
  lng REAL,
  lat REAL,
  geohash TEXT,
  source INTEGER NOT NULL DEFAULT 2,
  audit_status INTEGER NOT NULL DEFAULT 1,
  animal_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE(parent_id, name)
);
CREATE INDEX IF NOT EXISTS idx_loc_level ON t_location(level, parent_id);
CREATE INDEX IF NOT EXISTS idx_loc_geohash ON t_location(geohash);

CREATE TABLE IF NOT EXISTS t_sighting (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  animal_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  type INTEGER NOT NULL,
  location_id INTEGER,
  lng REAL,
  lat REAL,
  valid INTEGER NOT NULL DEFAULT 1,
  source INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sighting_animal ON t_sighting(animal_id, type, created_at);

CREATE TABLE IF NOT EXISTS t_report (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL,
  object_type INTEGER NOT NULL,
  object_id INTEGER NOT NULL,
  reason_type INTEGER NOT NULL,
  description TEXT,
  images TEXT,
  priority INTEGER NOT NULL DEFAULT 1,
  status INTEGER NOT NULL DEFAULT 0,
  handler_id INTEGER,
  result TEXT,
  created_at INTEGER NOT NULL,
  handled_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_report_status ON t_report(priority, status, created_at);

CREATE TABLE IF NOT EXISTS t_audit_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  object_type INTEGER NOT NULL,
  object_id INTEGER NOT NULL,
  source INTEGER NOT NULL,
  action INTEGER NOT NULL,
  reason TEXT,
  operator_type INTEGER NOT NULL,
  operator_id INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_object ON t_audit_record(object_type, object_id);

CREATE TABLE IF NOT EXISTS t_protected_species (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  level INTEGER NOT NULL,
  city_code TEXT,
  keywords TEXT,
  status INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS t_message (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receiver_id INTEGER NOT NULL,
  type INTEGER NOT NULL,
  sub_type INTEGER,
  actor_id INTEGER,
  object_type INTEGER,
  object_id INTEGER,
  content TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg_receiver ON t_message(receiver_id, is_read, created_at);

CREATE TABLE IF NOT EXISTS t_user_stats (
  user_id INTEGER PRIMARY KEY,
  post_count INTEGER NOT NULL DEFAULT 0,
  record_count INTEGER NOT NULL DEFAULT 0,
  like_received INTEGER NOT NULL DEFAULT 0,
  comment_count INTEGER NOT NULL DEFAULT 0,
  location_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS t_sms_code (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL,
  code TEXT NOT NULL,
  expire_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sms_phone ON t_sms_code(phone, created_at);

CREATE TABLE IF NOT EXISTS t_search_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  keyword TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sh_user ON t_search_history(user_id, created_at);

-- 评论点赞（PRD 6.6 t_comment_like）：保留表定义以对齐 PRD；
-- 实际去重统一由 t_like(object_type=3) 承载，避免两条点赞路径各自计数导致翻倍
CREATE TABLE IF NOT EXISTS t_comment_like (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(comment_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_clike_comment ON t_comment_like(comment_id);

-- 用户设备（PRD 6.3 t_user_device）：同设备注册数、同设备评分限制、推送下发
CREATE TABLE IF NOT EXISTS t_user_device (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  platform INTEGER NOT NULL DEFAULT 3,
  push_token TEXT,
  last_ip TEXT,
  last_active_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, device_id)
);
CREATE INDEX IF NOT EXISTS idx_device_id ON t_user_device(device_id);

-- 领养信息（PRD 6.8 t_adoption）
CREATE TABLE IF NOT EXISTS t_adoption (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  animal_id INTEGER NOT NULL,
  publisher_id INTEGER NOT NULL,
  city_id INTEGER,
  contact_type INTEGER NOT NULL DEFAULT 1,
  contact TEXT,
  requirement TEXT,
  is_neutered INTEGER NOT NULL DEFAULT 0,
  is_vaccinated INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  audit_status INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_adoption_city ON t_adoption(city_id, status, audit_status);

-- 救助机构名录（PRD 6.8 t_rescue_org）
CREATE TABLE IF NOT EXISTS t_rescue_org (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  city_id INTEGER,
  phone TEXT,
  address TEXT,
  scope TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_org_city ON t_rescue_org(city_id, status);

-- 运营位配置（PRD 6.10 t_banner）
CREATE TABLE IF NOT EXISTS t_banner (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slot INTEGER NOT NULL,
  title TEXT NOT NULL,
  image_url TEXT,
  link_type INTEGER NOT NULL DEFAULT 1,
  link_value TEXT,
  city_id INTEGER,
  sort INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  start_at INTEGER,
  end_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_banner_slot ON t_banner(slot, status, sort);

-- 成就勋章（DB 驱动，管理端可增删改）：metric 统计维度 + threshold 解锁阈值
CREATE TABLE IF NOT EXISTS t_badge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  desc TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT 'medal-o',
  category TEXT NOT NULL DEFAULT '其他',
  metric TEXT NOT NULL,
  threshold INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 后台账号（PRD 6.10 t_admin_user）：1 审核员／2 运营主管／3 超级管理员
CREATE TABLE IF NOT EXISTS t_admin_user (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  real_name TEXT,
  role INTEGER NOT NULL DEFAULT 1,
  status INTEGER NOT NULL DEFAULT 1,
  last_login_at INTEGER,
  created_at INTEGER NOT NULL
);

-- 求助工单（PRD 4.9-4）：结构化求助，审核通过进待救助专区按紧急程度排序
CREATE TABLE IF NOT EXISTS t_help_request (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  urgency INTEGER NOT NULL,
  description TEXT NOT NULL,
  location_id INTEGER,
  address TEXT,
  lng REAL,
  lat REAL,
  contact TEXT,
  images TEXT,
  status INTEGER NOT NULL DEFAULT 1,
  audit_status INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_help_status ON t_help_request(status, audit_status, urgency, created_at);

-- 私信（PRD 4.11）：仅互关好友可发起；拉黑阻断；青少年禁用
CREATE TABLE IF NOT EXISTS t_dm (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id INTEGER NOT NULL,
  receiver_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  status INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dm_pair ON t_dm(sender_id, receiver_id, created_at);
CREATE INDEX IF NOT EXISTS idx_dm_recv ON t_dm(receiver_id, is_read);
`);

// ---- 增量迁移：对已存在的库补列（SQLite 无 IF NOT EXISTS for column）----
function addColumn(table, col, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some(c => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
}
// 定位可信度（PRD 5.6-3）：0 时地图降权并进入人工抽检
addColumn('t_post', 'location_trusted', 'INTEGER NOT NULL DEFAULT 1');
// 评分防刷（PRD 5.6-4）：记录评分来源设备与 IP 段
addColumn('t_rating', 'device_id', 'TEXT');
addColumn('t_rating', 'ip_segment', 'TEXT');
// 账号找回（PRD 4.1）：人工核验工单
addColumn('t_user', 'recover_ticket', 'TEXT');
// 档案评论计数：t_comment 支持 object_type=2，此前缺列会导致档案评论写入报错
addColumn('t_animal', 'comment_count', 'INTEGER NOT NULL DEFAULT 0');
// 评分附言可被点赞，复用 t_like（object_type=4），不另建表
addColumn('t_rating', 'like_count', 'INTEGER NOT NULL DEFAULT 0');
// 成就勋章佩戴（PRD 4.12）：存佩戴中的勋章 key，空串表示未佩戴
addColumn('t_user', 'badge_worn', "TEXT NOT NULL DEFAULT ''");
// 出生年月日（用户指令：年龄展示精确数字，覆盖 PRD 区间展示条款）；旧数据仅有 birth_year，兼容回退
addColumn('t_user', 'birth_date', 'TEXT');
// 真实短信登录：云服务 Auth 用户 id，云端验证通过后据此绑定本地账号
addColumn('t_user', 'cloud_uid', 'TEXT');
// 最近在线时间：鉴权请求时节流更新（5 分钟一次），后台用户管理展示
addColumn('t_user', 'last_active_at', 'INTEGER');
// 高德 POI id：真实小区/街道落库去重用（同一 POI 不重复建标签）
addColumn('t_location', 'amap_id', 'TEXT');
// 关注/粉丝列表可见范围：1仅自己 2好友 3所有人，默认仅自己（陌生人不可查看）
addColumn('t_user_setting', 'follow_list_visibility', 'INTEGER NOT NULL DEFAULT 1');
// 领养结构化字段对齐 PRD 表46（t_adoption 初版建表缺列）
addColumn('t_adoption', 'gender', 'INTEGER');
addColumn('t_adoption', 'age_range', 'TEXT');
addColumn('t_adoption', 'vaccine', 'TEXT');
addColumn('t_adoption', 'health', 'TEXT');
addColumn('t_adoption', 'temper', 'INTEGER');
addColumn('t_adoption', 'same_city', 'INTEGER NOT NULL DEFAULT 0');
addColumn('t_adoption', 'accept_visit', 'INTEGER NOT NULL DEFAULT 0');
addColumn('t_adoption', 'expire_at', 'INTEGER');
addColumn('t_adoption', 'reminded_at', 'INTEGER');
// 帖子回收站：管理员删除时间戳，7天冷却期内可恢复，期满彻底清除；用户自删不写入
addColumn('t_post', 'deleted_at', 'INTEGER');
// 勋章自定义图片：管理员上传的勋章照片URL，非空时优先于 Vant 图标展示
addColumn('t_badge', 'icon_url', 'TEXT');
// 历史已删除帖子无删除时间，按最后更新时间兜底，避免永久滞留回收站
run('UPDATE t_post SET deleted_at=updated_at WHERE status=3 AND deleted_at IS NULL');
// 验证码防暴力（审计 P1-28）：单条验证码失败计数，错 5 次作废
addColumn('t_sms_code', 'fail_count', 'INTEGER NOT NULL DEFAULT 0');
// 注销冷静期（审计 P1-20）：记录申请时间，15 天到期匿名化清理
addColumn('t_user', 'deactivated_at', 'INTEGER');
// 求助认领（审计 P1-25）：认领人与认领时间
addColumn('t_help_request', 'claimed_by', 'INTEGER');
addColumn('t_help_request', 'claimed_at', 'INTEGER');

// 求助认领跟进记录（审计 P1-25）
db.exec(`
CREATE TABLE IF NOT EXISTS t_help_claim (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  help_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_help_claim ON t_help_claim(help_id, created_at);
`);

// 领养联系申请（审计 P1-23）：未互关也可申请联系，发布者同意后成为好友可私信
db.exec(`
CREATE TABLE IF NOT EXISTS t_contact_request (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requester_id INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  scene INTEGER NOT NULL DEFAULT 1,
  object_id INTEGER,
  message TEXT,
  status INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  handled_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_cr_target ON t_contact_request(target_id, status);
CREATE INDEX IF NOT EXISTS idx_cr_requester ON t_contact_request(requester_id, created_at);
`);

// 上传日配额台账（审计 P1-29）
db.exec(`
CREATE TABLE IF NOT EXISTS t_upload_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  size INTEGER NOT NULL,
  is_video INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_upload_log ON t_upload_log(user_id, created_at);
`);

// 意见反馈（审计 P2-6）
db.exec(`
CREATE TABLE IF NOT EXISTS t_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_time ON t_feedback(created_at);
`);

export const now = () => Date.now();

export function get(sql, ...params) { return db.prepare(sql).get(...params); }
export function all(sql, ...params) { return db.prepare(sql).all(...params); }
export function run(sql, ...params) { return db.prepare(sql).run(...params); }
// 事务：用 SAVEPOINT 支持真正的嵌套回滚。
// 旧实现内层 tx 直接执行 fn，内层抛错只回滚外层，无法局部回滚；
// 且 txDepth 在 catch 后仍递减，异常路径下计数会漂移。
let txDepth = 0;
export function tx(fn) {
  const depth = txDepth;
  const sp = `sp_${depth}`;
  if (depth === 0) db.exec('BEGIN');
  else db.exec(`SAVEPOINT ${sp}`);
  txDepth = depth + 1;
  try {
    const r = fn();
    if (depth === 0) db.exec('COMMIT');
    else db.exec(`RELEASE SAVEPOINT ${sp}`);
    return r;
  } catch (e) {
    if (depth === 0) db.exec('ROLLBACK');
    else db.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
    throw e;
  } finally {
    txDepth = depth;
  }
}

// ---- 后台账号安全（审计 P0-1）----
// 初始口令一律随机生成（或 ADMIN_INIT_PASSWORD 注入），落盘 data/.admin_init_password 供首次登录；
// 任何历史弱口令（123456 / WildNeighbor@2026）启动时强制轮换；登录失败计数与锁定见 routes/admin.js。
function adminHash(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}$${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
addColumn('t_admin_user', 'fail_count', 'INTEGER NOT NULL DEFAULT 0');
addColumn('t_admin_user', 'lock_until', 'INTEGER NOT NULL DEFAULT 0');
addColumn('t_admin_user', 'must_change_pw', 'INTEGER NOT NULL DEFAULT 0');

const ADMIN_PW_FILE = path.join(DATA_DIR, '.admin_init_password');
function writeInitPassword(pw) {
  try { fs.writeFileSync(ADMIN_PW_FILE, pw, { mode: 0o600 }); } catch { /* 只读环境降级为仅日志 */ }
  console.log(`[security] 后台初始口令已生成（仅显示一次）：${pw}`);
  console.log(`[security] 同时写入 ${ADMIN_PW_FILE}，请立即登录后台修改口令，改密后删除该文件`);
}
function isWeakAdminHash(stored) {
  const [salt, hash] = String(stored || '').split('$');
  if (!salt || !hash) return true;
  for (const weak of ['123456', 'WildNeighbor@2026', 'admin123', 'admin']) {
    if (crypto.scryptSync(weak, salt, 64).toString('hex') === hash) return true;
  }
  return false;
}
if (!get('SELECT 1 FROM t_admin_user LIMIT 1')) {
  const pw = process.env.ADMIN_INIT_PASSWORD || crypto.randomBytes(9).toString('base64url');
  run('INSERT INTO t_admin_user(username,password_hash,real_name,role,status,must_change_pw,created_at) VALUES(?,?,?,?,1,1,?)',
    'admin', adminHash(pw), '超级管理员', 3, Date.now());
  writeInitPassword(pw);
} else {
  // 弱口令强制轮换：线上历史 admin/123456 等同敞开，启动即失效并生成随机新口令
  const weaks = all("SELECT * FROM t_admin_user WHERE status=1").filter(a => isWeakAdminHash(a.password_hash));
  for (const a of weaks) {
    const pw = crypto.randomBytes(9).toString('base64url');
    run('UPDATE t_admin_user SET password_hash=?, must_change_pw=1, fail_count=0, lock_until=0 WHERE id=?', adminHash(pw), a.id);
    writeInitPassword(pw);
  }
}

// 一次性口令重置通道（运维遗忘口令时使用，口令不可逆无法找回）：
// 在 data/admin_reset_pw.txt 放入新口令（≥8 位），启动时重置 admin 并立即删除该文件；
// 重置后 must_change_pw=1，首次登录强制改密。文件不落库、不随后续部署残留。
const ADMIN_RESET_FILE = path.join(DATA_DIR, 'admin_reset_pw.txt');
try {
  if (fs.existsSync(ADMIN_RESET_FILE)) {
    const pw = fs.readFileSync(ADMIN_RESET_FILE, 'utf8').trim();
    const a = get("SELECT id FROM t_admin_user WHERE username='admin' LIMIT 1");
    if (a && pw.length >= 8) {
      run('UPDATE t_admin_user SET password_hash=?, must_change_pw=1, fail_count=0, lock_until=0 WHERE id=?', adminHash(pw), a.id);
      console.log('[security] 管理员 admin 口令已通过一次性文件通道重置，首次登录须立即改密');
    } else {
      console.warn('[security] 口令重置文件无效（账号不存在或口令不足 8 位），已忽略');
    }
    fs.unlinkSync(ADMIN_RESET_FILE);
  }
} catch (e) { console.warn('[security] 口令重置文件处理失败：', e.message); }

// ---- 种子：救助机构示例名录（演示数据，正式运营前须逐条人工核实替换）----
if (!get('SELECT 1 FROM t_rescue_org LIMIT 1')) {
  const orgs = [
    ['330100', '杭州流浪动物救助示例站', '0571-88888888', '杭州市西湖区示例路1号', '猫犬收容 / 医疗救助 / 领养对接'],
    ['330100', '西湖区小动物保护示例协会', '0571-66666666', '杭州市西湖区示例街2号', 'TNR 绝育 / 伤病救助'],
    ['330200', '宁波流浪动物救助示例中心', '0574-88888888', '宁波市鄞州区示例路3号', '猫犬收容 / 领养对接'],
  ];
  for (const [city, name, phone, address, scope] of orgs) {
    run('INSERT INTO t_rescue_org(name,city_id,phone,address,scope,verified,status,created_at) VALUES(?,?,?,?,?,0,1,?)',
      name, city, phone, address, scope, Date.now());
  }
  console.log('[seed] 已写入救助机构示例名录（未认证，运营需核实）');
}

// ---- 种子：首页运营位示例（长期生效，运营可在后台替换）----
if (!get('SELECT 1 FROM t_banner LIMIT 1')) {
  const t = Date.now();
  const end = t + 365 * 86400_000;
  const banners = [
    [1, '领养代替购买，给Ta一个家', '/uploads/seed_cat_orange.jpg', 4, '/adoption', 1],
    [1, '遇到受伤流浪动物？求助专区帮你', '/uploads/seed_dog.jpg', 4, '/help', 2],
  ];
  for (const [slot, title, image, lt, lv, sort] of banners) {
    run('INSERT INTO t_banner(slot,title,image_url,link_type,link_value,sort,status,start_at,end_at,created_at) VALUES(?,?,?,?,?,?,1,?,?,?)',
      slot, title, image, lt, lv, sort, t, end, t);
  }
  console.log('[seed] 已写入首页运营位示例');
}