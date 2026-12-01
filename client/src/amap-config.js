// 高德地图 Key 配置：真实值放 client/src/amap-config.local.js（已 gitignore，不上传）。
// 复制 amap-config.local.example.js 为 amap-config.local.js 并填入你在 lbs.amap.com 申请的 Key。
// ⚠️ Web端 Key 会出现在前端代码中，请在高德控制台配置域名（Referer）白名单防盗用。
import * as local from './amap-config.local.js';
export const AMAP_KEY = local.AMAP_KEY || '';
export const AMAP_SECURITY_CODE = local.AMAP_SECURITY_CODE || '';
