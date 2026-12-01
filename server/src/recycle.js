import { get, all, run, now, tx } from './db.js';
import { recomputeAnimalRating, recomputeAnimalCounts, refreshTemperHealth, refreshUserStats } from './aggregate.js';
import { pushMessage } from './util.js';

export const RECYCLE_DAYS = 7;

// 管理员删帖统一入口：软删进回收站（7天冷却），评分/共标/点赞/收藏全部保留以便原样恢复。
// 冷却期内对全站不可见（各读接口均过滤 status=1），聚合重算自动剔除其贡献。
// auditRejected=true（审核拒绝路径）保留 audit_status=2 标记，恢复时据此回到待审重新过审。
export function recyclePost(p, reason, admin, auditRejected = false) {
  tx(() => {
    run('UPDATE t_post SET status=3, deleted_at=?, audit_status=?, updated_at=? WHERE id=?',
      now(), auditRejected ? 2 : p.audit_status, now(), p.id);
    run(`INSERT INTO t_audit_record(object_type,object_id,source,action,reason,operator_type,operator_id,created_at)
      VALUES(1,?,2,2,?,2,?,?)`, p.id, reason || '管理员删除', admin.id, now());
    pushMessage(p.author_id, 4, 2, null, 1, p.id,
      `你的帖子已被管理员删除${reason ? `：${reason}` : ''}，7天内可在回收站恢复`);
  });
  refreshPostAggregates(p);
}

// 恢复：回到正常展示；审核曾被拒绝的回到待审核重新过审，避免违规内容直接复活
export function restorePost(p, reason, admin) {
  tx(() => {
    run('UPDATE t_post SET status=1, deleted_at=NULL, audit_status=?, updated_at=? WHERE id=?',
      p.audit_status === 2 ? 0 : p.audit_status, now(), p.id);
    run(`INSERT INTO t_audit_record(object_type,object_id,source,action,reason,operator_type,operator_id,created_at)
      VALUES(1,?,2,0,?,2,?,?)`, p.id, reason || '回收站恢复', admin.id, now());
    pushMessage(p.author_id, 4, 1, null, 1, p.id, '你的帖子已由管理员恢复展示');
  });
  refreshPostAggregates(p);
}

// 彻底清除帖子及全部关联（不可恢复）。operatorId 为 null 表示系统到期自动清理。
export function purgePost(p, reason, operatorId) {
  tx(() => {
    // 评论（含楼中楼）及其点赞
    for (const c of all('SELECT id FROM t_comment WHERE object_type=1 AND object_id=?', p.id)) {
      run('DELETE FROM t_like WHERE object_type=3 AND object_id=?', c.id);
    }
    run('DELETE FROM t_comment WHERE object_type=1 AND object_id=?', p.id);
    // 评分附言点赞（object_type=4）→ 评分本体
    for (const rt of all('SELECT id FROM t_rating WHERE post_id=?', p.id)) {
      run('DELETE FROM t_like WHERE object_type=4 AND object_id=?', rt.id);
    }
    run('DELETE FROM t_rating WHERE post_id=?', p.id);
    // 帖子点赞/收藏
    run('DELETE FROM t_like WHERE object_type=1 AND object_id=?', p.id);
    run('DELETE FROM t_favorite WHERE object_type=1 AND object_id=?', p.id);
    // 媒体/标签/共标
    run('DELETE FROM t_post_media WHERE post_id=?', p.id);
    for (const t of all('SELECT tag_id FROM t_post_tag WHERE post_id=?', p.id)) {
      run('UPDATE t_tag SET use_count=MAX(use_count-1,0) WHERE id=?', t.tag_id);
    }
    run('DELETE FROM t_post_tag WHERE post_id=?', p.id);
    run('DELETE FROM t_post_cotag WHERE post_id=?', p.id);
    // 通知与举报工单（避免死链）
    run('DELETE FROM t_message WHERE object_type=1 AND object_id=?', p.id);
    run('DELETE FROM t_report WHERE object_type=1 AND object_id=?', p.id);
    run('DELETE FROM t_post WHERE id=?', p.id);
    run(`INSERT INTO t_audit_record(object_type,object_id,source,action,reason,operator_type,operator_id,created_at)
      VALUES(1,?,?,2,?,2,?,?)`, p.id, operatorId ? 2 : 0, reason || '彻底删除', operatorId, now());
  });
  refreshPostAggregates(p);
}

// 回收站7天到期自动彻底清除（挂 60s 周期任务）
export function purgeExpiredPosts() {
  const deadline = now() - RECYCLE_DAYS * 86400_000;
  const expired = all('SELECT * FROM t_post WHERE status=3 AND deleted_at IS NOT NULL AND deleted_at<?', deadline);
  for (const p of expired) purgePost(p, '回收站冷却期满，系统自动清除', null);
  if (expired.length) console.log(`[recycle] 到期清除 ${expired.length} 篇帖子`);
  return expired.length;
}

function refreshPostAggregates(p) {
  if (p.animal_id) { recomputeAnimalRating(p.animal_id); recomputeAnimalCounts(p.animal_id); refreshTemperHealth(p.animal_id); }
  refreshUserStats(p.author_id);
}
