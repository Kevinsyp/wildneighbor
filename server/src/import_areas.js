// 全国省—市—区县三级行政区划导入（数据源：阿里 DataV areas_v3，GCJ02 坐标）
// 幂等：按 (parent_id, name) 去重；已有种子位置（杭州/北京/上海/成都等）保留原 id 不重建，
// 仅补齐缺失节点并回填 adcode，保证既有帖子的 location_id 引用不断链。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { get, run, now, tx, db } from './db.js';
import { geohashEncode } from './util.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CSV = path.join(__dirname, '..', 'data', 'areas_cn.csv');

if (!fs.existsSync(CSV)) {
  console.warn('[areas] 缺少 areas_cn.csv，跳过区划导入');
} else {
const rows = fs.readFileSync(CSV, 'utf8').trim().split('\n').slice(1)
  .map(l => {
    const [adcode, name, level, lng, lat, parent] = l.split(',');
    return { adcode, name, level: Number(level), lng: Number(lng), lat: Number(lat), parent };
  });

// 按层级排序保证父先于子
rows.sort((a, b) => a.level - b.level);

const byAdcode = new Map(); // adcode -> t_location.id
let created = 0, matched = 0;

tx(() => {
  for (const r of rows) {
    const parentId = r.parent === '100000' ? null : byAdcode.get(r.parent);
    if (r.level > 1 && parentId == null) continue; // 父缺失则跳过（如未抓到的子级）

    // 已有同名同级节点：复用（种子数据 adcode 可能为空，回填）
    const exist = parentId == null
      ? get('SELECT id,adcode FROM t_location WHERE parent_id IS NULL AND name=? AND level=?', r.name, r.level)
      : get('SELECT id,adcode FROM t_location WHERE parent_id=? AND name=? AND level=?', parentId, r.name, r.level);
    if (exist) {
      byAdcode.set(r.adcode, exist.id);
      if (!exist.adcode) run('UPDATE t_location SET adcode=? WHERE id=?', r.adcode, exist.id);
      matched++;
      continue;
    }
    const info = run(`INSERT INTO t_location(parent_id,level,name,adcode,lng,lat,geohash,source,audit_status,created_at)
      VALUES(?,?,?,?,?,?,?,1,1,?)`,
      parentId, r.level, r.name, r.adcode, r.lng, r.lat, geohashEncode(r.lng, r.lat), now());
    byAdcode.set(r.adcode, Number(info.lastInsertRowid));
    created++;
  }
});

const total = get('SELECT COUNT(*) c FROM t_location').c;
console.log(`区划导入完成：新建 ${created}，复用 ${matched}，t_location 共 ${total} 条`);
// 抽查
const dt = get("SELECT id,name,level,adcode,lng,lat FROM t_location WHERE name='大同市' AND level=2");
console.log('大同市:', JSON.stringify(dt));
if (dt) {
  const kids = db.prepare('SELECT name FROM t_location WHERE parent_id=?').all(dt.id);
  console.log('大同区县:', kids.map(k => k.name).join('、'));
}
}