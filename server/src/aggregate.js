import { get, all, run, now, tx } from './db.js';
import { adoptionMaintenance } from './routes/adoption.js';
import { purgeExpiredPosts } from './recycle.js';

// 评分聚合（PRD 4.5.4）：仅公开帖计入；同用户同档案取最新一条；结果落冗余列，读接口只读列
export function recomputeAnimalRating(animalId) {
  tx(() => {
    run('UPDATE t_rating SET is_counted=0 WHERE animal_id=?', animalId);
    run(`UPDATE t_rating SET is_counted=1 WHERE id IN (
      SELECT r.id FROM t_rating r
      LEFT JOIN t_post p ON p.id=r.post_id
      WHERE r.animal_id=? AND r.visible=1
      AND (r.post_id IS NULL OR (p.visibility=3 AND p.status=1 AND p.audit_status=1))
      AND r.id = (SELECT r2.id FROM t_rating r2 WHERE r2.animal_id=r.animal_id AND r2.user_id=r.user_id
                  AND r2.visible=1 ORDER BY r2.created_at DESC, r2.id DESC LIMIT 1)
    )`, animalId);
    const agg = get(`SELECT AVG(score) avg, COUNT(*) c FROM t_rating WHERE animal_id=? AND is_counted=1`, animalId);
    run('UPDATE t_animal SET rating_avg=?, rating_count=?, updated_at=? WHERE id=?',
      Math.round((agg.avg || 0) * 10 + 1e-9) / 10, agg.c || 0, now(), animalId);
  });
}

export function ratingDistribution(animalId) {
  const rows = all(`SELECT score, COUNT(*) c FROM t_rating WHERE animal_id=? AND is_counted=1 GROUP BY score`, animalId);
  const dist = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let total = 0;
  for (const r of rows) {
    const bucket = Math.max(1, Math.min(5, Math.round(r.score)));
    dist[bucket] += r.c; total += r.c;
  }
  return { dist, total };
}

// 档案帖子/媒体计数与最近记录时间（公开帖才进聚合）
export function recomputeAnimalCounts(animalId) {
  const pc = get(`SELECT COUNT(*) c FROM t_post WHERE animal_id=? AND visibility=3 AND status=1 AND audit_status=1`, animalId).c;
  const mc = get(`SELECT COUNT(*) c FROM t_post_media m JOIN t_post p ON p.id=m.post_id
    WHERE p.animal_id=? AND p.visibility=3 AND p.status=1 AND p.audit_status=1`, animalId).c;
  const last = get(`SELECT MAX(publish_at) t FROM t_post WHERE animal_id=? AND visibility=3 AND status=1 AND audit_status=1`, animalId).t;
  const lastSight = get(`SELECT MAX(created_at) t FROM t_sighting WHERE animal_id=? AND type=1 AND valid=1`, animalId).t;
  const lastRecord = Math.max(last || 0, lastSight || 0);
  const cc = get(`SELECT COUNT(*) c FROM t_comment WHERE object_type=2 AND object_id=? AND status=1 AND audit_status=1`, animalId).c;
  const a = get('SELECT first_record_at FROM t_animal WHERE id=?', animalId);
  run('UPDATE t_animal SET post_count=?, media_count=?, comment_count=?, last_record_at=?, updated_at=? WHERE id=?',
    pc, mc, cc, Math.max(lastRecord, a?.first_record_at || 0), now(), animalId);
}

// 性格：近30天记录频次最高，样本<3显示不确定；健康：近15天，异常优先（PRD 4.5.1）
export function refreshTemperHealth(animalId) {
  const d30 = now() - 30 * 86400_000, d15 = now() - 15 * 86400_000;
  const tempers = all(`SELECT animal_temper v, COUNT(*) c FROM t_post
    WHERE animal_id=? AND animal_temper IS NOT NULL AND visibility=3 AND status=1 AND audit_status=1
    AND publish_at>=? GROUP BY animal_temper ORDER BY c DESC`, animalId, d30);
  const totalT = tempers.reduce((s, t) => s + t.c, 0);
  const temper = totalT >= 3 ? tempers[0].v : 6;
  const healths = all(`SELECT animal_health v, COUNT(*) c FROM t_post
    WHERE animal_id=? AND animal_health IS NOT NULL AND visibility=3 AND status=1 AND audit_status=1
    AND publish_at>=? GROUP BY animal_health ORDER BY c DESC`, animalId, d15);
  let health = healths.length ? healths[0].v : 6;
  if (healths.some(h => h.v === 2)) health = 2; // 受伤高亮优先
  run('UPDATE t_animal SET dominant_temper=?, current_health=?, updated_at=? WHERE id=?', temper, health, now(), animalId);
}

// 新鲜度三档（PRD 5.5）：<=30天新鲜 / 31-90一般 / >90陈旧 / >180待确认
export function freshness(lastRecordAt) {
  const days = (now() - lastRecordAt) / 86400_000;
  if (days <= 30) return 'fresh';
  if (days <= 90) return 'normal';
  if (days <= 180) return 'stale';
  return 'expired';
}

export function refreshUserStats(userId) {
  const postCount = get(`SELECT COUNT(*) c FROM t_post WHERE author_id=? AND status=1 AND audit_status=1`, userId).c;
  const recordCount = get(`SELECT COUNT(*) c FROM t_post WHERE author_id=? AND type=1 AND status=1 AND audit_status=1`, userId).c;
  const likePost = get(`SELECT COALESCE(SUM(p.like_count),0) c FROM t_post p WHERE p.author_id=? AND p.status=1`, userId).c;
  const likeComment = get(`SELECT COALESCE(SUM(c.like_count),0) c FROM t_comment c WHERE c.author_id=? AND c.status=1`, userId).c;
  const likeAnimal = get(`SELECT COALESCE(SUM(a.like_count),0) c FROM t_animal a WHERE a.creator_id=?`, userId).c;
  const commentCount = get(`SELECT COUNT(*) c FROM t_comment WHERE author_id=? AND status=1`, userId).c;
  const locCount = get(`SELECT COUNT(DISTINCT p.location_id) c FROM t_post p
    JOIN t_location l ON l.id=p.location_id
    WHERE p.author_id=? AND p.status=1 AND p.audit_status=1 AND l.level=4`, userId).c;
  run(`INSERT INTO t_user_stats(user_id,post_count,record_count,like_received,comment_count,location_count,updated_at)
    VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET post_count=excluded.post_count, record_count=excluded.record_count,
    like_received=excluded.like_received, comment_count=excluded.comment_count,
    location_count=excluded.location_count, updated_at=excluded.updated_at`,
    userId, postCount, recordCount, likePost + likeComment + likeAnimal, commentCount, locCount, now());
}

// 注销到期匿名化（审计 P1-20）：冷静期 15 天届满 → status=5 + 软删 + 抹除个人身份信息，
// 历史公开内容保留但不再可关联到本人；同手机号重新注册走新账号。
export function purgeDeactivatedUsers() {
  const expired = all(`SELECT id FROM t_user WHERE status=4 AND is_deleted=0 AND deactivated_at IS NOT NULL AND deactivated_at < ?`, now() - 15 * 86400_000);
  // 存量兼容：早期注销无申请时间的，以 updated_at 兜底，避免永远不清理
  const legacy = all(`SELECT id FROM t_user WHERE status=4 AND is_deleted=0 AND deactivated_at IS NULL AND updated_at < ?`, now() - 15 * 86400_000);
  for (const u of [...expired, ...legacy]) {
    tx(() => {
      run(`UPDATE t_user SET status=5, is_deleted=1, nickname='已注销用户', avatar_url=NULL, signature=NULL,
        phone=NULL, phone_hash=NULL, cloud_uid=NULL, birth_date=NULL, birth_year=NULL, teen_mode=0,
        badge_worn=NULL, deactivated_at=NULL, updated_at=? WHERE id=?`, now(), u.id);
      run('DELETE FROM t_follow WHERE (follower_id=? AND target_type=1) OR (target_type=1 AND target_id=?)', u.id, u.id);
      run('DELETE FROM t_block WHERE user_id=? OR blocked_user_id=?', u.id, u.id);
      run('DELETE FROM t_dm WHERE sender_id=? OR receiver_id=?', u.id, u.id);
      run('DELETE FROM t_message WHERE receiver_id=? OR actor_id=?', u.id, u.id);
      run('DELETE FROM t_user_setting WHERE user_id=?', u.id);
      run('DELETE FROM t_user_stats WHERE user_id=?', u.id);
    });
  }
  return expired.length;
}

// 审计 P2-16/P2-17：增量重算——写侧（发帖/评论/点赞/审核）已实时触发聚合，
// 周期任务只兜底近期有变动的档案/用户；全量重算降为每小时一次（sinceMs=0 即全量）。
export function refreshAllAggregates(sinceMs = 0) {
  const animals = sinceMs
    ? all(`SELECT DISTINCT a.id FROM t_animal a WHERE a.status IN (0,1) AND (a.updated_at>=? OR EXISTS (
        SELECT 1 FROM t_post p WHERE p.animal_id=a.id AND p.updated_at>=?) OR EXISTS (
        SELECT 1 FROM t_rating r WHERE r.animal_id=a.id AND r.updated_at>=?) OR EXISTS (
        SELECT 1 FROM t_comment c WHERE c.object_type=2 AND c.object_id=a.id AND c.created_at>=?))`, sinceMs, sinceMs, sinceMs, sinceMs)
    : all('SELECT id FROM t_animal WHERE status IN (0,1)');
  for (const a of animals) {
    recomputeAnimalRating(a.id);
    recomputeAnimalCounts(a.id);
    refreshTemperHealth(a.id);
  }
  const users = sinceMs
    ? all(`SELECT DISTINCT u.id FROM t_user u WHERE u.is_deleted=0 AND (u.updated_at>=? OR EXISTS (
        SELECT 1 FROM t_post p WHERE p.author_id=u.id AND p.updated_at>=?) OR EXISTS (
        SELECT 1 FROM t_comment c WHERE c.author_id=u.id AND c.created_at>=?))`, sinceMs, sinceMs, sinceMs)
    : all('SELECT id FROM t_user WHERE is_deleted=0');
  for (const u of users) refreshUserStats(u.id);
  // 生命周期：>90天无记录转待确认（已领养/已离世/已离开除外）；再次记录回活跃由写入侧处理
  run(`UPDATE t_animal SET lifecycle=2 WHERE lifecycle=1 AND last_record_at < ?`, now() - 90 * 86400_000);
  // 草稿7天清理
  run('DELETE FROM t_draft WHERE expire_at < ?', now());
  // 用户新建位置标签48小时自动过审（开发环境代运营）
  run('UPDATE t_location SET audit_status=1 WHERE audit_status=0 AND source=2 AND created_at < ?', now() - 48 * 3600_000);
  // 领养：30天无进展提醒（PRD 4.9）
  adoptionMaintenance();
  // 帖子回收站：7天冷却期满彻底清除
  purgeExpiredPosts();
  // 注销冷静期15天到期匿名化（审计 P1-20）
  purgeDeactivatedUsers();
}