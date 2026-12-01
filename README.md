# 野邻 WildNeighbor

城市流浪动物记录与社区互助平台 —— 移动端 Web App（PWA）。记录身边的流浪猫狗鸟，建立动物档案，社区交流、领养对接、救助求助。

> 全栈独立开发项目：Vue 3 前端 + Express/SQLite 后端，含完整管理后台、内容审核与风控体系。

## 功能一览

| 模块 | 说明 |
|---|---|
| 动物档案 | 建档/别名共标/性格与健康状态众包确认/评分评价/敏感物种保护降级 |
| 记录发布 | 图文/视频发布、位置选择（高德 POI）、可见范围（公开/好友/仅自己）、草稿箱 |
| 社区 | 推荐流（地理+时间+互动混合打分）、关注流、论坛分类、搜索（全文+分页）、点赞/评论/收藏 |
| 地图 | 高德地图点位聚合、城市筛选、附近档案、敏感位置模糊化 |
| 领养/求助 | 结构化领养信息发布与审核、救助求助认领、救助机构名录 |
| 私信 | 互关好友私信、联系申请、拉黑 |
| 账号 | 手机号短信验证码注册登录（云端 Auth）、JWT 双令牌、注销冷静期、青少年模式 |
| 管理后台 | 内容审核、举报处置、用户管理（封禁/禁言/登录与在线时间）、回收站（7 天冷却）、Banner 运营位、勋章管理、数据清理与全库导出 |
| 工程 | PWA 离线安装、深色模式、无障碍、请求日志、增量聚合任务、上传配额与孤儿文件清理 |

## 技术栈

- **前端**：Vue 3.5 + Vant 4 + Vue Router 4 + Vite 5，设计 Token CSS 变量体系，PWA（Service Worker + manifest）
- **后端**：Node.js 22 + Express 4 + `node:sqlite`（零 ORM 依赖），JWT 鉴权，Multer 上传
- **地图**：高德 JS API 2.0 + Web 服务 API（POI 搜索/逆地理）
- **安全**：scrypt 加盐口令、登录失败锁定、IP 限流、验证码防暴力、敏感词过滤、内容审核流、处置审计留痕

## 目录结构

```
client/          Vue 3 前端（views 24 页 / components / composables）
server/
  src/
    app.js       入口：安全头、限流、请求日志、聚合任务
    db.js        SQLite 建表与增量迁移（40 表）
    auth-core.js 短信登录唯一实现（云端 Auth 对接）
    routes/      16 个路由模块（feed/posts/animals/map/admin/...）
    aggregate.js 异步聚合：评分/统计/新鲜度/回收站清理
    recycle.js   帖子回收站（软删 7 天冷却）
  data/          运行时数据库（不入库）
  uploads/       用户上传图片（不入库，仅保留演示图）
```

## 本地运行

要求：Node.js ≥ 22（`node:sqlite` 实验特性）。

```bash
# 后端（首次启动自动建库 + 种子数据 + 全国行政区划导入）
cd server
npm install
npm start            # http://localhost:3000

# 前端开发
cd client
npm install
cp src/amap-config.local.example.js src/amap-config.local.js  # 填入你的高德 Key
npm run dev          # http://localhost:5173（代理 /api → 3000）
```

生产构建：`cd client && npm run build`，产物拷入 `server/public/`，单端口 3000 部署。

### 环境变量

| 变量 | 说明 |
|---|---|
| `JWT_SECRET` | 生产必填（≥32 字符）；开发环境自动生成落盘 |
| `AMAP_WEB_KEY` | 高德 Web 服务 Key（POI 搜索）；或写 `server/data/.amap_web_key` |
| `ADMIN_INIT_PASSWORD` | 可选，后台初始口令；缺省随机生成并打印一次 |
| `PORT` | 服务端口，默认 3000 |

后台入口 `/admin`，初始账号 `admin`，首次登录强制改密。

## 安全与隐私说明

- 用户数据库、密钥文件、真实用户上传内容均不入库（见 `.gitignore`）
- 高德 Key 通过本地配置文件注入，仓库仅含示例占位
- 管理后台操作全量审计留痕；删除走回收站软删，7 天冷却后才可彻底清除

## License

MIT
