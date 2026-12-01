import { get, all, run, now, tx } from './db.js';
import { genNo, phoneHash, geohashEncode } from './util.js';
import { refreshAllAggregates } from './aggregate.js';

if (get('SELECT COUNT(*) c FROM t_user').c > 0) {
  console.log('已有数据，跳过种子。如需重置请删除 server/data/wildneighbor.db');
  // 被 app.js 启动时动态 import 时不能 process.exit（会杀掉服务）；仅 CLI 直接运行时退出
  if (process.argv[1] && process.argv[1].endsWith('seed.js')) process.exit(0);
} else {

const D = 86400_000, H = 3600_000;
const t = (daysAgo) => now() - daysAgo * D;

function mkLoc(parentId, level, name, lng, lat, adcode) {
  const info = run(`INSERT INTO t_location(parent_id,level,name,adcode,lng,lat,geohash,source,audit_status,created_at)
    VALUES(?,?,?,?,?,?,?,1,1,?)`, parentId, level, name, adcode || null, lng, lat,
    lng != null ? geohashEncode(lng, lat) : null, t(200));
  return Number(info.lastInsertRowid);
}

// ---- 位置：四级标签（坐标为 GCJ02 近似值）----
const zj = mkLoc(null, 1, '浙江省', null, null);
const hz = mkLoc(zj, 2, '杭州市', 120.1551, 30.2741, '330100');
const xh = mkLoc(hz, 3, '西湖区', 120.1300, 30.2700, '330106');
const bj = mkLoc(hz, 3, '滨江片区', 120.2100, 30.2080, '330108');
const locCuiyuan = mkLoc(xh, 4, '翠苑小区', 120.1230, 30.2870);
const locWensan = mkLoc(xh, 4, '文三路数码港', 120.1350, 30.2800);
const locHuanglong = mkLoc(xh, 4, '黄龙体育中心', 120.1300, 30.2670);
const locYuquan = mkLoc(xh, 4, '浙大玉泉校区', 120.1230, 30.2630);
const locBaolong = mkLoc(bj, 4, '滨江宝龙城', 120.2110, 30.2080);
const locGongyuan = mkLoc(xh, 4, '西溪公园', 120.0700, 30.2750);

const bjProv = mkLoc(null, 1, '北京市', null, null);
const bjCity = mkLoc(bjProv, 2, '北京市', 116.4074, 39.9042, '110100');
const cy = mkLoc(bjCity, 3, '朝阳区', 116.4800, 39.9500, '110105');
const locWangjing = mkLoc(cy, 4, '望京小街', 116.4810, 39.9930);

const shProv = mkLoc(null, 1, '上海市', null, null);
const shCity = mkLoc(shProv, 2, '上海市', 121.4737, 31.2304, '310100');
const xuhui = mkLoc(shCity, 3, '徐汇区', 121.4370, 31.1880, '310104');
mkLoc(xuhui, 4, '田子坊', 121.4680, 31.2100);

const scProv = mkLoc(null, 1, '四川省', null, null);
const cdCity = mkLoc(scProv, 2, '成都市', 104.0665, 30.5723, '510100');
const jj = mkLoc(cdCity, 3, '锦江区', 104.0830, 30.6570, '510104');
mkLoc(jj, 4, '太古里', 104.0820, 30.6530);

// ---- 演示用户 ----
function mkUser(phone, nickname, birthYear, gender, signature) {
  const info = run(`INSERT INTO t_user(user_no,phone,phone_hash,nickname,gender,birth_year,signature,agreed_at,last_login_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`, genNo(), phone, phoneHash(phone), nickname, gender, birthYear, signature, t(100), t(1), t(100), now());
  const uid = Number(info.lastInsertRowid);
  run('INSERT INTO t_user_setting(user_id,updated_at) VALUES(?,?)', uid, now());
  run('INSERT INTO t_user_stats(user_id,updated_at) VALUES(?,?)', uid, now());
  return uid;
}
const u1 = mkUser('13800000001', '巷口观察员', 1995, 1, '记录小区里的每一只毛孩子');
const u2 = mkUser('13800000002', '喂猫的王姨', 1978, 2, '定点投喂十年，翠苑的猫都认识我');
const u3 = mkUser('13800000003', '观鸟小周', 2001, 1, '城市观鸟爱好者，镜头不离手');
const u4 = mkUser('13800000004', '路过的小鹿', 1998, 2, '随手拍，随缘记录');

// ---- 标签 ----
function mkTag(name, type, useCount = 0) {
  const info = run('INSERT INTO t_tag(name,type,use_count,status,created_at) VALUES(?,?,?,1,?)', name, type, useCount, t(90));
  return Number(info.lastInsertRowid);
}
const tagKepu = mkTag('科普', 1, 12);
const tagQiuzhu = mkTag('求助', 1, 5);
const tagLingyang = mkTag('领养', 1, 8);
const tagTNR = mkTag('TNR', 2, 6);
const tagJuMao = mkTag('橘猫', 2, 15);
const tagGuanNiao = mkTag('观鸟', 2, 9);
const tagXiaoQuMao = mkTag('小区猫', 2, 20);

// ---- 敏感物种名单 ----
run(`INSERT INTO t_protected_species(name,level,keywords,status) VALUES('红隼',2,'红隼,隼',1)`);
run(`INSERT INTO t_protected_species(name,level,keywords,status) VALUES('长耳鸮',2,'长耳鸮,猫头鹰,鸮',1)`);
run(`INSERT INTO t_protected_species(name,level,keywords,status) VALUES('鸳鸯',2,'鸳鸯',1)`);

// ---- 档案与帖子 ----
function mkAnimal(o) {
  const info = run(`INSERT INTO t_animal(animal_no,category,custom_species,primary_name,dominant_temper,current_health,
    cover_url,location_id,lng,lat,geohash,creator_id,first_record_at,last_record_at,status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)`,
    genNo(), o.category, o.custom || null, o.name, o.temper, o.health, o.cover, o.loc, o.lng, o.lat,
    geohashEncode(o.lng, o.lat), o.creator, o.first, o.first, now(), now());
  const aid = Number(info.lastInsertRowid);
  run('INSERT INTO t_animal_name(animal_id,name,user_id,is_primary,use_count,created_at) VALUES(?,?,?,1,1,?)', aid, o.name, o.creator, o.first);
  run('INSERT INTO t_animal_location(animal_id,location_id,lng,lat,record_count,last_record_at) VALUES(?,?,?,?,1,?)', aid, o.loc, o.lng, o.lat, o.first);
  run('UPDATE t_location SET animal_count=animal_count+1 WHERE id=?', o.loc);
  if (o.alias) run('INSERT INTO t_animal_name(animal_id,name,user_id,is_primary,use_count,created_at) VALUES(?,?,?,0,2,?)', aid, o.alias, u2, o.first + D);
  return aid;
}

let postSeq = 0;
function mkPost(o) {
  postSeq++;
  const uuid = `seed${String(postSeq).padStart(28, '0')}`;
  const info = run(`INSERT INTO t_post(uuid,author_id,type,title,content,animal_id,location_id,location_show,lng,lat,geohash,
    visibility,rating,animal_health,animal_temper,rating_visible,audit_status,status,publish_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,1,?,?,?)`,
    uuid, o.author, o.type || 1, o.title || null, o.content, o.animal || null, o.loc || null,
    o.locShow ?? 1, o.lng ?? null, o.lat ?? null, o.lng != null ? geohashEncode(o.lng, o.lat) : null,
    o.vis ?? 3, o.rating ?? null, o.health ?? null, o.temper ?? null, (o.vis ?? 3) === 3 ? 1 : 0, o.ts, o.ts, o.ts);
  const pid = Number(info.lastInsertRowid);
  if (o.cover) run(`INSERT INTO t_post_media(post_id,media_type,url,width,height,sort,audit_status,created_at) VALUES(?,1,?,1024,1024,1,1,?)`, pid, o.cover, o.ts);
  for (const tid of o.tags || []) {
    run('INSERT OR IGNORE INTO t_post_tag(post_id,tag_id,created_at) VALUES(?,?,?)', pid, tid, o.ts);
    run('UPDATE t_tag SET use_count=use_count+1 WHERE id=?', tid);
  }
  if (o.animal && o.rating != null) {
    run(`INSERT INTO t_rating(post_id,animal_id,user_id,score,content,visible,is_counted,created_at,updated_at)
      VALUES(?,?,?,?,?,?,1,?,?)`, pid, o.animal, o.author, o.rating, o.review || null, (o.vis ?? 3) === 3 ? 1 : 0, o.ts, o.ts);
  }
  return pid;
}

const aOrange = mkAnimal({ name: '大橘', alias: '橘座', category: 1, temper: 1, health: 1, cover: '/uploads/seed_cat_orange.jpg', loc: locCuiyuan, lng: 120.1232, lat: 30.2872, creator: u2, first: t(80) });
const aOreo = mkAnimal({ name: '奥利奥', category: 1, temper: 2, health: 1, cover: '/uploads/seed_cat_tuxedo.jpg', loc: locWensan, lng: 120.1352, lat: 30.2803, creator: u1, first: t(50) });
const aHuahua = mkAnimal({ name: '花花', category: 1, temper: 4, health: 4, cover: '/uploads/seed_cat_calico.jpg', loc: locHuanglong, lng: 120.1305, lat: 30.2672, creator: u1, first: t(120) });
const aDog = mkAnimal({ name: '大黄', category: 2, temper: 1, health: 3, cover: '/uploads/seed_dog.jpg', loc: locBaolong, lng: 120.2113, lat: 30.2083, creator: u4, first: t(90) });
const aBird = mkAnimal({ name: '白颊椋鸟', category: 3, custom: null, temper: 6, health: 1, cover: '/uploads/seed_bird.jpg', loc: locYuquan, lng: 120.1234, lat: 30.2635, creator: u3, first: t(40) });
const aBlack = mkAnimal({ name: '小黑', category: 1, temper: 5, health: 6, cover: '/uploads/seed_cat_black.jpg', loc: locWangjing, lng: 116.4812, lat: 39.9932, creator: u1, first: t(200) });

// 大橘：近期活跃，多用户反复记录（北极星场景）
const p1 = mkPost({ author: u2, animal: aOrange, loc: locCuiyuan, lng: 120.1232, lat: 30.2872, ts: t(2), rating: 5, review: '会主动蹭腿，随便摸，性格满分', health: 1, temper: 1, cover: '/uploads/seed_cat_orange.jpg', title: '大橘今天又来门口蹲饭了', content: '下午五点准时出现在单元门口，冲我叫了两声。今天带了鸡胸肉，吃得很香。最近毛色亮了不少，应该过得不错。', tags: [tagJuMao, tagXiaoQuMao] });
const p2 = mkPost({ author: u1, animal: aOrange, loc: locCuiyuan, lng: 120.1235, lat: 30.2869, ts: t(5), rating: 4.5, review: '亲人但不爱被抱，摸头可以', health: 1, temper: 1, cover: '/uploads/seed_cat_orange.jpg', content: '在翠苑三区的花坛边遇到大橘，晒着太阳打盹，靠近到一米才睁眼看我。胖了一圈。', tags: [tagXiaoQuMao] });
mkPost({ author: u4, animal: aOrange, loc: locCuiyuan, lng: 120.1228, lat: 30.2875, ts: t(12), rating: 4.5, health: 1, temper: 1, cover: '/uploads/seed_cat_orange.jpg', content: '第一次遇到传说中的大橘，果然名不虚传的圆润。远远拍了张照，没敢打扰它睡觉。' });
mkPost({ author: u2, animal: aOrange, loc: locCuiyuan, lng: 120.1232, lat: 30.2872, ts: t(30), rating: 5, health: 1, temper: 1, cover: '/uploads/seed_cat_orange.jpg', content: '带大橘去做了绝育，恢复得很好。放归后精神不错，耳朵上有剪耳标记，大家看到不用担心。', tags: [tagTNR, tagKepu] });
run('UPDATE t_animal SET is_neutered=1 WHERE id=?', aOrange);

// 奥利奥
mkPost({ author: u1, animal: aOreo, loc: locWensan, lng: 120.1352, lat: 30.2803, ts: t(8), rating: 3.5, review: '有点警惕，保持两米距离比较好', health: 1, temper: 2, cover: '/uploads/seed_cat_tuxedo.jpg', title: '数码港楼下的奶牛猫', content: '奥利奥躲在电动车棚下面，远远地盯着我。放了点猫粮在台阶上，等我走远它才出来吃。', tags: [tagXiaoQuMao] });
mkPost({ author: u4, animal: aOreo, loc: locWensan, lng: 120.1348, lat: 30.2806, ts: t(15), rating: 3, health: 1, temper: 2, cover: '/uploads/seed_cat_tuxedo.jpg', content: '下班路过看到一只奶牛猫，黑白配色很精神，就是不太让人靠近。' });

// 花花：45天前记录（一般档），怀孕
mkPost({ author: u1, animal: aHuahua, loc: locHuanglong, lng: 120.1305, lat: 30.2672, ts: t(45), rating: 3, review: '怕人，别追', health: 4, temper: 4, cover: '/uploads/seed_cat_calico.jpg', title: '花花好像怀孕了', content: '黄龙体育馆后面的绿化带，花花肚子明显大了，走路也慢。请大家不要追逐惊吓它，远远观察就好。', tags: [tagKepu] });
mkPost({ author: u2, animal: aHuahua, loc: locHuanglong, lng: 120.1308, lat: 30.2669, ts: t(70), rating: 3.5, health: 1, temper: 4, cover: '/uploads/seed_cat_calico.jpg', content: '花花最近固定在体育馆西门附近活动，每天傍晚出来觅食。' });

// 大黄：60天前（一般档），瘦弱
mkPost({ author: u4, animal: aDog, loc: locBaolong, lng: 120.2113, lat: 30.2083, ts: t(60), rating: 4.5, review: '性格超好，就是太瘦了', health: 3, temper: 1, cover: '/uploads/seed_dog.jpg', title: '宝龙城门口的大黄', content: '大黄趴在便利店门口，脖子上有旧项圈，应该是走丢或被弃养的。很亲人，一叫就摇尾巴。有点瘦，便利店店员说经常喂它。', tags: [tagQiuzhu] });

// 白颊椋鸟：观鸟记录
mkPost({ author: u3, animal: aBird, loc: locYuquan, lng: 120.1234, lat: 30.2635, ts: t(20), rating: 4, review: '不太怕人，但请保持观察距离', health: 1, temper: 6, cover: '/uploads/seed_bird.jpg', title: '玉泉校区的一群白颊椋鸟', content: '傍晚在玉泉校区的大樟树上看到十几只白颊椋鸟集群夜栖，叫声很热闹。城市里常见的椋鸟科鸟类，脸颊白斑是识别要点。', tags: [tagGuanNiao, tagKepu] });

// 小黑：120天前（陈旧档，默认地图隐藏）
mkPost({ author: u1, animal: aBlack, loc: locWangjing, lng: 116.4812, lat: 39.9932, ts: t(120), rating: 2, review: '有攻击性，别伸手', health: 6, temper: 5, cover: '/uploads/seed_cat_black.jpg', title: '望京小街的黑猫', content: '小黑蹲在砖墙上，我靠近想拍照，它哈气伸爪了。提醒大家不要贸然接近，远拍就好。', tags: [tagXiaoQuMao] });

// 随手记
mkPost({ author: u2, type: 2, ts: t(1), title: '今天投喂点的日常', content: '数了一下，今晚来了六只猫，大橘带着两只没见过的幼崽。新来的小三花特别胆小，只敢在外围吃。打算明天带点驱虫药问问兽医。', loc: locCuiyuan, lng: 120.123, lat: 30.287, tags: [tagXiaoQuMao] });
mkPost({ author: u3, type: 2, ts: t(3), title: '城市观鸟入门小贴士', content: '很多人问小区里怎么观鸟：清晨和傍晚最活跃；先听声再找影；不要为了拍清楚而靠近巢穴；遇到不认识的鸟先记录位置和时间，回来再查图鉴。', tags: [tagKepu, tagGuanNiao] });
mkPost({ author: u4, type: 2, ts: t(6), content: '看到有人在小区群里发领养信息，提醒一下：正规领养不收费，要求签协议、接受回访的才是负责任的送养人。', loc: locBaolong, tags: [tagLingyang, tagKepu] });

// 私密帖（验证：不进公共流、评分不计均分）
mkPost({ author: u1, animal: aOrange, loc: locCuiyuan, lng: 120.1232, lat: 30.2872, ts: t(1), vis: 1, rating: 1, review: '私密测试评分', health: 1, temper: 1, content: '这条仅自己可见：今天大橘好像有点跛行，明天再观察一下，先不公开免得大家担心。' });

// 好友可见帖（u1 与 u2 互关）
mkPost({ author: u2, animal: aOreo, loc: locWensan, lng: 120.135, lat: 30.28, ts: t(2), vis: 2, rating: 4, content: '好友可见：奥利奥今天让我摸了一下头！进步巨大，先跟你们分享。' });

// ---- 互动 ----
run('INSERT INTO t_follow(follower_id,target_type,target_id,is_mutual,created_at) VALUES(?,1,?,1,?)', u1, u2, t(60));
run('INSERT INTO t_follow(follower_id,target_type,target_id,is_mutual,created_at) VALUES(?,1,?,1,?)', u2, u1, t(60));
run('INSERT INTO t_follow(follower_id,target_type,target_id,is_mutual,created_at) VALUES(?,1,?,0,?)', u3, u1, t(30));
run('INSERT INTO t_follow(follower_id,target_type,target_id,is_mutual,created_at) VALUES(?,2,?,0,?)', u1, aOrange, t(50));
run('INSERT INTO t_follow(follower_id,target_type,target_id,is_mutual,created_at) VALUES(?,2,?,0,?)', u4, aOrange, t(20));
run('UPDATE t_animal SET follower_count=2 WHERE id=?', aOrange);

function like(uid, ot, oid, ts) {
  run('INSERT OR IGNORE INTO t_like(user_id,object_type,object_id,is_author,created_at) VALUES(?,?,?,0,?)', uid, ot, oid, ts);
}
like(u1, 1, p1, t(2)); like(u3, 1, p1, t(1)); like(u4, 1, p1, t(1));
like(u2, 1, p2, t(4)); like(u4, 1, p2, t(3));
run('UPDATE t_post SET like_count=3 WHERE id=?', p1);
run('UPDATE t_post SET like_count=2 WHERE id=?', p2);

run(`INSERT INTO t_comment(object_type,object_id,author_id,content,like_count,audit_status,status,created_at)
  VALUES(1,?,?,?,0,1,1,?)`, p1, u1, '大橘真的是小区团宠，上次看到它睡在快递柜上', t(1.8));
run(`INSERT INTO t_comment(object_type,object_id,author_id,content,like_count,audit_status,status,created_at)
  VALUES(1,?,?,?,0,1,1,?)`, p1, u4, '请问投喂点什么比较好？想试试', t(1.5));
const c1 = get('SELECT id FROM t_comment WHERE object_id=? ORDER BY id LIMIT 1', p1).id;
run(`INSERT INTO t_comment(object_type,object_id,author_id,root_id,parent_id,content,audit_status,status,created_at)
  VALUES(1,?,?,?,?,?,1,1,?)`, p1, u2, c1, c1, '猫粮为主，鸡胸肉偶尔加餐，别喂牛奶和剩菜哦', t(1.2));
run('UPDATE t_post SET comment_count=3 WHERE id=?', p1);

// 打卡
run(`INSERT INTO t_sighting(animal_id,user_id,type,location_id,valid,source,created_at) VALUES(?,?,1,?,1,1,?)`, aOrange, u3, locCuiyuan, t(0.5));

refreshAllAggregates();
// 演示新鲜度档位：花花45天(一般)、大黄60天(一般)、小黑120天(陈旧) 由帖子时间自然形成
console.log('种子数据完成：');
console.log('  演示账号 13800000001 ~ 13800000004（验证码登录时开发模式直接返回）');
console.log(`  档案 ${get('SELECT COUNT(*) c FROM t_animal').c} 条，帖子 ${get('SELECT COUNT(*) c FROM t_post').c} 条`);
console.log(`  大橘均分: ${get('SELECT rating_avg,rating_count FROM t_animal WHERE id=?', aOrange).rating_avg}（私密帖1分不应计入）`);
}