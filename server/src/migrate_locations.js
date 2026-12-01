// 位置数据一致性修复（幂等，启动时执行）：
// 历史种子数据在直辖市下造了「省>市>区」三层链（北京市L1>北京市L2>朝阳区L3），
// 与全国行政区划导入的「省>区」两层链 adcode 重复，导致：
//   - geo-admin/POI 匹配到旧链节点，前端选城市却出现两份同名区县
//   - 旧链 L2 市节点与省级同名，城市筛选/标签展示混乱
// 本迁移把旧链引用整体迁到标准节点后删除重复节点，并补齐种子行政节点缺失的坐标。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { get, all, run, tx } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CSV = path.join(__dirname, '..', 'data', 'areas_cn.csv');

// 把 from 节点的全部引用迁到 to 节点，然后删除 from。
// 子位置若与 to 下同名节点冲突则递归合并；业务表引用直接改指。
function mergeNode(fromId, toId) {
  if (fromId === toId) return;
  tx(() => {
    for (const kid of all('SELECT * FROM t_location WHERE parent_id=?', fromId)) {
      const twin = get('SELECT id FROM t_location WHERE parent_id=? AND name=?', toId, kid.name);
      if (twin) mergeNode(kid.id, twin.id);
      else run('UPDATE t_location SET parent_id=? WHERE id=?', toId, kid.id);
    }
    for (const t of ['t_post', 't_animal', 't_sighting', 't_help_request']) {
      run(`UPDATE ${t} SET location_id=? WHERE location_id=?`, toId, fromId);
    }
    // t_animal_location 有 UNIQUE(animal_id,location_id)：先并计数再改指
    for (const al of all('SELECT * FROM t_animal_location WHERE location_id=?', fromId)) {
      const dup = get('SELECT * FROM t_animal_location WHERE animal_id=? AND location_id=?', al.animal_id, toId);
      if (dup) {
        run(`UPDATE t_animal_location SET record_count=record_count+?, last_record_at=MAX(last_record_at,?),
             lng=COALESCE(lng,?), lat=COALESCE(lat,?) WHERE id=?`,
          al.record_count, al.last_record_at, al.lng, al.lat, dup.id);
        run('DELETE FROM t_animal_location WHERE id=?', al.id);
      } else {
        run('UPDATE t_animal_location SET location_id=? WHERE id=?', toId, al.id);
      }
    }
    run('DELETE FROM t_location WHERE id=?', fromId);
  });
}

export function migrateLocations() {
  let merged = 0;

  // 1) 同 adcode 的 L2/L3 重复节点：保留标准链（区县父级为 L1 直辖市或 L2 市、名称非「片区」类），
  //    旧种子节点（父级为 L2 同名市 / 名称含「片区」）并入标准节点。
  const pairs = all(`SELECT a.id aid, a.name aname, a.parent_id ap, b.id bid, b.parent_id bp, a.adcode
    FROM t_location a JOIN t_location b ON a.adcode=b.adcode AND a.id<b.id
    WHERE a.adcode IS NOT NULL AND a.level IN (2,3) AND b.level IN (2,3) AND a.level=b.level`);
  for (const p of pairs) {
    const A = get('SELECT * FROM t_location WHERE id=?', p.aid);
    const B = get('SELECT * FROM t_location WHERE id=?', p.bid);
    if (!A || !B) continue;
    // 旧种子节点特征：名称带「片区」，或挂在直辖市旧三层链（省L1>同名市L2>区L3）下
    const parentOf = (n) => (n.parent_id ? get('SELECT * FROM t_location WHERE id=?', n.parent_id) : null);
    const pa = parentOf(A), pb = parentOf(B);
    const isLegacy = (n, par) => /片区/.test(n.name)
      || (par && par.level === 2 && par.parent_id != null
        && get('SELECT name FROM t_location WHERE id=?', par.parent_id)?.name === par.name);
    const legacyA = isLegacy(A, pa), legacyB = isLegacy(B, pb);
    let from = null, to = null;
    if (legacyA && !legacyB) { from = A; to = B; }
    else if (legacyB && !legacyA) { from = B; to = A; }
    if (from && to) { mergeNode(from.id, to.id); merged++; }
  }

  // 2) 直辖市下残留的同名 L2 市节点（如 北京市L1>北京市L2）：子区县上提到省级后删除。
  //    仅处理「L2 与其父 L1 同名」这一明确的旧链形态，不动正常省市。
  for (const dup of all(`SELECT c.id, c.parent_id FROM t_location c JOIN t_location p ON p.id=c.parent_id
    WHERE c.level=2 AND p.level=1 AND c.name=p.name`)) {
    mergeNode(dup.id, dup.parent_id);
    merged++;
  }

  // 3) 种子行政节点缺坐标：从行政区划 CSV 按 adcode 回填（含 geohash 由查询侧现算，无需存）。
  if (fs.existsSync(CSV)) {
    const coordByCode = new Map();
    for (const line of fs.readFileSync(CSV, 'utf8').trim().split('\n').slice(1)) {
      const [adcode, , , lng, lat] = line.split(',');
      coordByCode.set(adcode, [Number(lng), Number(lat)]);
    }
    for (const n of all('SELECT id, adcode FROM t_location WHERE level<=3 AND lng IS NULL AND adcode IS NOT NULL')) {
      const c = coordByCode.get(n.adcode);
      if (c && c[0] && c[1]) run('UPDATE t_location SET lng=?, lat=? WHERE id=?', c[0], c[1], n.id);
    }
  }

  if (merged) console.log(`[migrate] 位置数据修复：合并重复行政节点 ${merged} 个`);
  return merged;
}