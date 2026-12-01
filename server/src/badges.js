// 成就勋章（PRD 4.12）：DB 驱动（t_badge），管理端可增删改；节点触发、不设等级权益。
// 服务端唯一事实源：解锁判定与佩戴校验都走这里，前端只消费 /badges 返回。
import { get, all, run, now } from './db.js';

// 支持的统计维度（管理端新建勋章时可选）
export const BADGE_METRICS = {
  record_count: '发布记录数',
  note_count: '随手记数',
  species_count: '记录过的档案数',
  created_animals: '创建档案数',
  like_received: '累计获赞',
  like_given: '累计点赞他人',
  comment_count: '发表评论数',
  favorite_given: '收藏数',
  following_count: '关注用户数',
  followers_count: '粉丝数',
  friend_count: '好友数（互关）',
  location_count: '足迹位置数',
  rating_count: '评分次数',
  photo_count: '上传图片数',
  video_count: '上传视频数',
  active_days: '活跃天数',
  account_days: '注册天数',
};

// 计算用户各维度当前值（只统计有效内容：status=1 且过审）
export function badgeMetrics(userId) {
  const c = (sql, ...p) => get(sql, ...p)?.c || 0;
  const u = get('SELECT created_at FROM t_user WHERE id=?', userId);
  return {
    record_count: c(`SELECT COUNT(*) c FROM t_post WHERE author_id=? AND type=1 AND status=1 AND audit_status=1`, userId),
    note_count: c(`SELECT COUNT(*) c FROM t_post WHERE author_id=? AND type=2 AND status=1 AND audit_status=1`, userId),
    species_count: c(`SELECT COUNT(DISTINCT animal_id) c FROM t_post WHERE author_id=? AND type=1 AND animal_id IS NOT NULL AND status=1 AND audit_status=1`, userId),
    created_animals: c('SELECT COUNT(*) c FROM t_animal WHERE creator_id=?', userId),
    like_received: get('SELECT like_received FROM t_user_stats WHERE user_id=?', userId)?.like_received || 0,
    like_given: c('SELECT COUNT(*) c FROM t_like WHERE user_id=? AND is_author=0', userId),
    comment_count: c('SELECT COUNT(*) c FROM t_comment WHERE author_id=? AND status=1 AND audit_status=1', userId),
    favorite_given: c('SELECT COUNT(*) c FROM t_favorite WHERE user_id=?', userId),
    following_count: c('SELECT COUNT(*) c FROM t_follow WHERE follower_id=? AND target_type=1', userId),
    followers_count: c('SELECT COUNT(*) c FROM t_follow WHERE target_type=1 AND target_id=?', userId),
    friend_count: c('SELECT COUNT(*) c FROM t_follow WHERE follower_id=? AND target_type=1 AND is_mutual=1', userId),
    location_count: c(`SELECT COUNT(DISTINCT location_id) c FROM t_post WHERE author_id=? AND location_id IS NOT NULL AND status=1 AND audit_status=1`, userId),
    rating_count: c('SELECT COUNT(*) c FROM t_rating WHERE user_id=?', userId),
    photo_count: c(`SELECT COUNT(*) c FROM t_post_media m JOIN t_post p ON p.id=m.post_id WHERE p.author_id=? AND m.media_type=1 AND p.status=1`, userId),
    video_count: c(`SELECT COUNT(*) c FROM t_post_media m JOIN t_post p ON p.id=m.post_id WHERE p.author_id=? AND m.media_type=2 AND p.status=1`, userId),
    active_days: c(`SELECT COUNT(DISTINCT date(created_at/1000,'unixepoch','localtime')) c FROM t_post WHERE author_id=? AND status!=3`, userId),
    account_days: u ? Math.floor((now() - u.created_at) / 86400_000) : 0,
  };
}

// 全部启用勋章定义（管理端列表用 allBadges 含停用）
export function activeBadges() {
  return all('SELECT * FROM t_badge WHERE status=1 ORDER BY sort, id');
}

// 计算某用户的全部勋章状态（含进度），供勋章集与佩戴校验复用
export function userBadges(userId) {
  const metrics = badgeMetrics(userId);
  const worn = get('SELECT badge_worn FROM t_user WHERE id=?', userId)?.badge_worn || '';
  return activeBadges().map(b => {
    const current = metrics[b.metric] || 0;
    return {
      key: b.key, name: b.name, desc: b.desc, icon: b.icon, icon_url: b.icon_url || null, category: b.category,
      threshold: b.threshold, current,
      unlocked: current >= b.threshold,
      worn: worn === b.key,
    };
  });
}

// ---- 种子：52 枚勋章（仅空表时写入；key 与旧版兼容，佩戴记录不失效）----
const SEED_BADGES = [
  // 记录之路
  ['first_record', '初次遇见', '发布首条记录', 'flag-o', '记录之路', 'record_count', 1],
  ['record_5', '观察新手', '累计发布5条记录', 'eye-o', '记录之路', 'record_count', 5],
  ['record_20', '常客邻居', '累计发布20条记录', 'todo-list-o', '记录之路', 'record_count', 20],
  ['record_50', '资深观察员', '累计发布50条记录', 'medal-o', '记录之路', 'record_count', 50],
  ['record_100', '百次相遇', '累计发布100条记录', 'award-o', '记录之路', 'record_count', 100],
  ['record_300', '记录大师', '累计发布300条记录', 'diamond-o', '记录之路', 'record_count', 300],
  // 随手记
  ['note_1', '随手一记', '发布首条随手记', 'edit', '随手记', 'note_count', 1],
  ['note_10', '生活分享家', '累计发布10条随手记', 'notes-o', '随手记', 'note_count', 10],
  ['note_50', '随笔达人', '累计发布50条随手记', 'bookmark-o', '随手记', 'note_count', 50],
  // 建档
  ['first_create', '建档先锋', '创建首个档案', 'add-o', '建档之路', 'created_animals', 1],
  ['create_5', '档案管理员', '创建5个档案', 'orders-o', '建档之路', 'created_animals', 5],
  ['create_20', '建档专家', '创建20个档案', 'cluster-o', '建档之路', 'created_animals', 20],
  ['create_50', '社区守护者', '创建50个档案', 'shield-o', '建档之路', 'created_animals', 50],
  // 物种图鉴
  ['species_3', '三位邻居', '记录3个不同档案', 'friends-o', '物种图鉴', 'species_count', 3],
  ['ten_species', '十种邻居', '记录10个不同档案', 'flower-o', '物种图鉴', 'species_count', 10],
  ['species_30', '图鉴收藏家', '记录30个不同档案', 'photo-o', '物种图鉴', 'species_count', 30],
  ['species_100', '百科行者', '记录100个不同档案', 'gem-o', '物种图鉴', 'species_count', 100],
  // 人气
  ['warm_neighbor', '热心邻居', '累计获赞10次', 'like-o', '人气之星', 'like_received', 10],
  ['like_50', '小有名气', '累计获赞50次', 'fire-o', '人气之星', 'like_received', 50],
  ['like_200', '人气邻居', '累计获赞200次', 'star-o', '人气之星', 'like_received', 200],
  ['like_1000', '社区明星', '累计获赞1000次', 'award-o', '人气之星', 'like_received', 1000],
  // 互动
  ['like_given_10', '点赞之交', '累计点赞他人10次', 'good-job-o', '互动达人', 'like_given', 10],
  ['like_given_100', '热心点赞手', '累计点赞他人100次', 'thumb-circle-o', '互动达人', 'like_given', 100],
  ['comment_1', '首次发声', '发表首条评论', 'chat-o', '互动达人', 'comment_count', 1],
  ['comment_20', '活跃评论员', '累计评论20条', 'comment-o', '互动达人', 'comment_count', 20],
  ['comment_100', '讨论核心', '累计评论100条', 'comment-circle-o', '互动达人', 'comment_count', 100],
  ['fav_5', '收藏新手', '收藏5条内容', 'star', '互动达人', 'favorite_given', 5],
  ['fav_30', '收藏家', '收藏30条内容', 'goods-collect-o', '互动达人', 'favorite_given', 30],
  // 社交
  ['follow_1', '迈出第一步', '关注首位邻居', 'plus', '社交网络', 'following_count', 1],
  ['follow_20', '广结善缘', '关注20位邻居', 'link-o', '社交网络', 'following_count', 20],
  ['follow_100', '社交达人', '关注100位邻居', 'share-o', '社交网络', 'following_count', 100],
  ['fans_1', '首位粉丝', '收获首位粉丝', 'smile-o', '社交网络', 'followers_count', 1],
  ['fans_10', '十人瞩目', '收获10位粉丝', 'smile-comment-o', '社交网络', 'followers_count', 10],
  ['fans_50', '五十粉丝', '收获50位粉丝', 'contact', '社交网络', 'followers_count', 50],
  ['fans_200', '人气焦点', '收获200位粉丝', 'vip-card-o', '社交网络', 'followers_count', 200],
  ['friend_1', '首位好友', '与1位邻居互相关注', 'user-o', '社交网络', 'friend_count', 1],
  ['friend_10', '好友成群', '与10位邻居互相关注', 'manager-o', '社交网络', 'friend_count', 10],
  ['friend_30', '挚友满园', '与30位邻居互相关注', 'user-circle-o', '社交网络', 'friend_count', 30],
  // 足迹
  ['loc_3', '三地足迹', '在3个不同位置留下记录', 'location-o', '足迹地图', 'location_count', 3],
  ['loc_10', '街区探索者', '在10个不同位置留下记录', 'map-marked', '足迹地图', 'location_count', 10],
  ['loc_30', '城市漫游者', '在30个不同位置留下记录', 'guide-o', '足迹地图', 'location_count', 30],
  // 评分
  ['rate_1', '首次评价', '完成首次评分', 'star-o', '评价之声', 'rating_count', 1],
  ['rate_20', '评价达人', '累计评分20次', 'balance-o', '评价之声', 'rating_count', 20],
  ['rate_100', '公正评审', '累计评分100次', 'certificate', '评价之声', 'rating_count', 100],
  // 影像
  ['photo_10', '摄影新手', '上传10张图片', 'photograph', '影像记录', 'photo_count', 10],
  ['photo_100', '影像达人', '上传100张图片', 'video-o', '影像记录', 'photo_count', 100],
  ['video_1', '动态捕捉', '上传首条视频', 'play-circle-o', '影像记录', 'video_count', 1],
  // 坚持
  ['days_7', '七日之约', '累计7天发布记录', 'calendar-o', '坚持不懈', 'active_days', 7],
  ['days_30', '月度坚持', '累计30天发布记录', 'clock-o', '坚持不懈', 'active_days', 30],
  ['days_100', '百日同行', '累计100天发布记录', 'underway', '坚持不懈', 'active_days', 100],
  ['reg_30', '满月邻居', '注册满30天', 'birthday-cake-o', '时光印记', 'account_days', 30],
  ['reg_365', '周年老友', '注册满365天', 'gift-o', '时光印记', 'account_days', 365],
];

if (!get('SELECT 1 FROM t_badge LIMIT 1')) {
  const t = now();
  SEED_BADGES.forEach(([key, name, desc, icon, category, metric, threshold], i) => {
    run(`INSERT INTO t_badge(key,name,desc,icon,category,metric,threshold,sort,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,1,?,?)`, key, name, desc, icon, category, metric, threshold, i + 1, t, t);
  });
  console.log(`[seed] 已写入 ${SEED_BADGES.length} 枚成就勋章`);
}
