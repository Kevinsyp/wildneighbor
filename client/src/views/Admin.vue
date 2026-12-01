<template>
  <div class="admin-page">
    <!-- 登录态：深色科技感 -->
    <template v-if="!admin">
      <div class="login-wrap">
        <div class="login-card">
          <div class="login-logo">🌿</div>
          <div class="login-title">野邻管理后台</div>
          <div class="login-sub">WILDNEIGHBOR · ADMIN CONSOLE</div>
          <van-field v-model="loginForm.username" label="账号" placeholder="管理员账号" class="lg-field" />
          <van-field v-model="loginForm.password" type="password" label="密码" placeholder="密码" class="lg-field" @keydown.enter="doLogin" />
          <van-button block type="primary" class="lg-btn" :loading="logging" @click="doLogin">登 录</van-button>
        </div>
      </div>
    </template>

    <!-- 工作台 -->
    <template v-else>
      <!-- 左侧深色导航 -->
      <aside class="sidebar" :class="{ open: navOpen }">
        <div class="brand">
          <div class="brand-logo">🌿</div>
          <div class="brand-text">
            <div class="brand-name">野邻管理后台</div>
            <div class="brand-sub">ADMIN</div>
          </div>
          <van-icon name="cross" class="brand-close" @click="navOpen = false" />
        </div>
        <nav class="nav">
          <div v-for="g in NAV_GROUPS" :key="g.label" class="nav-group">
            <div class="nav-group-label">{{ g.label }}</div>
            <div v-for="n in g.items" :key="n.key" class="nav-item" :class="{ active: tab === n.key }" @click="goTab(n.key)">
              <van-icon :name="n.icon" class="nav-icon" :style="{ color: n.color }" />
              <span class="nav-text">{{ n.label }}</span>
              <span v-if="navBadge(n.key)" class="nav-badge">{{ navBadge(n.key) }}</span>
            </div>
          </div>
        </nav>
        <div class="sidebar-foot">野邻管理后台 · v1.0.0</div>
      </aside>
      <div v-if="navOpen" class="nav-mask" @click="navOpen = false"></div>

      <!-- 右侧主区 -->
      <div class="main">
        <header class="header">
          <div class="header-left">
            <van-icon name="wap-nav" class="hamburger" @click="navOpen = true" />
            <div class="crumb">首页<span class="crumb-sep">/</span><b>{{ META[tab]?.label }}</b></div>
          </div>
          <div class="header-right">
            <van-popover v-model:show="adminMenu" placement="bottom-end" theme="dark" :offset="[0, 10]">
              <div class="admin-menu">
                <div class="am-item" @click="adminMenu = false; openPwChange()"><van-icon name="lock" />修改口令</div>
                <div class="am-item" @click="adminMenu = false; doLogout()"><van-icon name="exchange" />退出登录</div>
              </div>
              <template #reference>
                <div class="admin-chip">
                  <span class="admin-avatar">{{ (admin.real_name || admin.username)[0] }}</span>
                  <span class="admin-meta">
                    <span class="admin-name">{{ admin.real_name || admin.username }}</span>
                    <span class="admin-role">{{ ROLE[admin.role] }}</span>
                  </span>
                  <van-icon name="arrow-down" class="admin-caret" />
                </div>
              </template>
            </van-popover>
          </div>
        </header>

        <main class="content">
          <!-- 读失败错误态（审计 P1-32）：不再伪装空态 -->
          <div v-if="tabError" class="empty" style="padding:32px 0;">
            {{ tabError }}
            <div style="margin-top:12px;"><van-button size="small" type="primary" @click="runTab">重试</van-button></div>
          </div>
          <!-- 模块头：大标题 + 副标题 + 统计微件 -->
          <div class="page-head">
            <div class="ph-title">{{ META[tab]?.label }}<span class="ph-en">{{ META[tab]?.en }}</span></div>
            <div class="ph-sub">{{ META[tab]?.sub }}</div>
            <div v-if="tab === 'users'" class="ph-stats">
              <div class="mini-stat"><span class="ms-num mono">{{ stats.users ?? '—' }}</span><span class="ms-lbl">总用户数</span></div>
              <div class="mini-stat"><span class="ms-num mono accent">+{{ stats.new_users_today ?? 0 }}</span><span class="ms-lbl">今日新增</span></div>
              <div class="mini-stat"><span class="ms-num mono" :class="{ danger: bannedRate > 0 }">{{ bannedRate }}%</span><span class="ms-lbl">封禁率</span></div>
            </div>
          </div>

          <!-- 概览 -->
          <div v-if="tab === 'stats'">
            <div class="stat-grid">
              <div class="stat-card" @click="goTab('audits')"><div class="num warn mono">{{ stats.pending_audits ?? '—' }}</div><div class="lbl">待审核内容</div><div class="sc-icon"><van-icon name="todo-list-o" /></div></div>
              <div class="stat-card" @click="goTab('reports')"><div class="num warn mono">{{ stats.pending_reports ?? '—' }}</div><div class="lbl">待处理举报</div><div class="sc-icon"><van-icon name="warning-o" /></div></div>
              <div class="stat-card"><div class="num mono">{{ stats.users ?? '—' }}</div><div class="lbl">注册用户</div><div class="sc-icon"><van-icon name="friends-o" /></div></div>
              <div class="stat-card"><div class="num mono">{{ stats.banned_users ?? '—' }}</div><div class="lbl">处置中账号</div><div class="sc-icon"><van-icon name="shield-o" /></div></div>
              <div class="stat-card"><div class="num mono">{{ stats.posts ?? '—' }}</div><div class="lbl">在线帖子</div><div class="sc-icon"><van-icon name="notes-o" /></div></div>
              <div class="stat-card"><div class="num mono">{{ stats.animals ?? '—' }}</div><div class="lbl">动物档案</div><div class="sc-icon"><van-icon name="flower-o" /></div></div>
            </div>
            <div class="today-strip">
              <span>今日新增用户 <b class="mono accent">{{ stats.new_users_today ?? 0 }}</b></span>
              <span class="ts-divider"></span>
              <span>今日新帖 <b class="mono accent">{{ stats.new_posts_today ?? 0 }}</b></span>
            </div>
          </div>

          <!-- 审核队列 -->
          <div v-else-if="tab === 'audits'">
            <div v-if="loading" class="skeleton-list"><div v-for="i in 3" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div><div class="sk-line w40"></div></div></div>
            <template v-else>
              <div v-for="item in audits" :key="item.type + '-' + item.id" class="a-card">
                <div class="a-head">
                  <span class="tag">{{ AUDIT_TYPE[item.type] }} <span class="mono">#{{ item.id }}</span></span>
                  <span class="a-meta">{{ item.author?.nickname }} · <span class="mono">{{ fmtTime(item.created_at) }}</span></span>
                </div>
                <div v-if="item.title" class="a-title">{{ item.title }}</div>
                <div class="a-content">{{ item.content }}</div>
                <div v-if="item.target" class="a-meta">所在{{ item.target.type === 1 ? '帖子' : '档案' }}：{{ item.target.title }}</div>
                <div v-if="item.media && item.media.length" class="a-media">
                  <img v-for="(m, i) in item.media" :key="i" :src="m.cover_url || m.url" />
                </div>
                <div class="a-actions">
                  <van-button size="small" type="primary" :disabled="auditPending" @click="decide(item, 1)">通过</van-button>
                  <van-button size="small" plain type="danger" :disabled="auditPending" @click="decide(item, 2)">删除</van-button>
                </div>
              </div>
              <div v-if="!audits.length" class="empty">审核队列已清空</div>
            </template>
          </div>

          <!-- 举报工单 -->
          <div v-else-if="tab === 'reports'">
            <div class="toolbar">
              <div class="filter-row">
                <span v-for="f in REPORT_FILTERS" :key="f.v" class="filter-chip" :class="{ on: reportFilter === f.v }" @click="reportFilter = f.v; loadReports()">{{ f.label }}</span>
              </div>
            </div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 3" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div><div class="sk-line w40"></div></div></div>
            <template v-else>
              <div v-for="rp in reports" :key="rp.id" class="a-card">
                <div class="a-head">
                  <span class="tag" :class="{ hot: rp.priority >= 3 }">{{ rp.priority >= 3 ? '加急' : '普通' }}</span>
                  <span class="tag">{{ OBJ[rp.object_type] }} <span class="mono">#{{ rp.object_id }}</span></span>
                  <span class="a-meta mono">{{ fmtTime(rp.created_at) }}</span>
                </div>
                <div class="a-title">{{ rp.reason_label }}<span v-if="rp.target" class="a-meta">　{{ rp.target.title }}</span></div>
                <div v-if="rp.description" class="a-content">{{ rp.description }}</div>
                <div class="a-meta">举报人：{{ rp.reporter?.nickname }}<span v-if="rp.handler"> · 处理人：{{ rp.handler.real_name || rp.handler.username }}</span></div>
                <div v-if="rp.status >= 2" class="a-result">已办结：{{ rp.result }}</div>
                <div v-else class="a-actions">
                  <van-button v-if="rp.status === 0" size="small" plain @click="handleReport(rp, 4)">受理</van-button>
                  <van-button size="small" plain @click="handleReport(rp, 1)">驳回</van-button>
                  <van-button v-if="rp.object_type !== 4" size="small" plain type="danger" @click="handleReport(rp, 2)">删除内容</van-button>
                  <van-button v-if="rp.object_type === 4 && admin.role >= 2" size="small" type="danger" @click="handleReport(rp, 3)">封禁账号</van-button>
                  <van-button v-if="rp.object_type === 3 && admin.role >= 2" size="small" plain type="primary" @click="openMerge(rp)">合并档案</van-button>
                </div>
              </div>
              <div v-if="!reports.length" class="empty">暂无{{ reportFilter === 0 ? '待处理' : '' }}工单</div>
            </template>
          </div>

          <!-- 用户管理：Toolbar + 网格列表 + 操作降噪 -->
          <div v-else-if="tab === 'users'">
            <div class="toolbar">
              <van-search v-model="userKw" class="tb-search" placeholder="搜索昵称 / 野邻号 / 手机号" @search="resetPage(userOffset, loadUsers)" @clear="resetPage(userOffset, loadUsers)" />
              <div class="tb-right">
                <van-popover v-model:show="userFilterPop" placement="bottom-end" :offset="[0, 6]">
                  <div class="filter-pop">
                    <van-checkbox v-model="showDeleted" icon-size="15" shape="square" @change="loadUsers">含已删除账号</van-checkbox>
                  </div>
                  <template #reference>
                    <van-button size="small" plain icon="filter-o" class="tb-filter">筛选</van-button>
                  </template>
                </van-popover>
                <van-button size="small" type="primary" icon="plus" @click="openCreateUser">新建账号</van-button>
              </div>
            </div>
            <div class="list-meta">共 <b class="mono">{{ userTotal }}</b> 个账号</div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 4" :key="i" class="sk-card sk-row"><div class="sk-avatar"></div><div class="sk-lines"><div class="sk-line w40"></div><div class="sk-line w70"></div></div></div></div>
            <template v-else>
              <div class="u-table">
                <div class="u-thead">
                  <span class="c-user">用户</span><span class="c-id">账号ID</span><span class="c-phone">手机号</span><span class="c-date">注册时间</span><span class="c-date">最近登录</span><span class="c-date">最近在线</span><span class="c-status">状态</span><span class="c-ops">操作</span>
                </div>
                <div v-for="u in users" :key="u.id" class="u-row">
                  <div class="c-user">
                    <span class="u-dot" :class="u.status === 3 ? 'bad' : u.status > 0 ? 'warn' : 'ok'"></span>
                    <img v-if="u.avatar_url" :src="u.avatar_url" class="u-avatar" />
                    <span v-else class="avatar-fallback u-avatar">{{ u.nickname[0] }}</span>
                    <span class="u-nick">{{ u.nickname }}<span v-if="u.is_deleted" class="tag hot">已删除</span></span>
                  </div>
                  <div class="c-id mono">{{ u.user_no }}</div>
                  <div class="c-phone mono">{{ u.phone || '—' }}</div>
                  <div class="c-date mono">{{ fmtDate(u.created_at) }}</div>
                  <div class="c-login mono">{{ u.last_login_at ? fmtTime(u.last_login_at) : '从未登录' }}</div>
                  <div class="c-active mono" :class="{ online: isOnline(u.last_active_at) }">{{ activeLabel(u.last_active_at) }}</div>
                  <div class="c-status"><span class="tag" :class="u.status === 3 ? 'hot' : u.status > 0 ? 'warn' : 'ok'">{{ u.status_label }}</span></div>
                  <div class="c-ops">
                    <van-button size="small" type="primary" plain @click="openUserDetail(u)">查看详情</van-button>
                    <van-popover v-model:show="morePop[u.id]" placement="bottom-end" :offset="[0, 6]">
                      <div class="more-menu">
                        <div class="mm-item" @click="morePop[u.id] = false; openUserRelations(u)"><van-icon name="friends-o" />关注 / 粉丝</div>
                        <template v-if="u.status === 0">
                          <div class="mm-item" @click="morePop[u.id] = false; setUserStatus(u, 1)"><van-icon name="edit" />限制发布</div>
                          <div class="mm-item" @click="morePop[u.id] = false; setUserStatus(u, 2)"><van-icon name="volume-o" />禁言</div>
                          <div class="mm-divider"></div>
                          <div class="mm-item danger" @click="morePop[u.id] = false; setUserStatus(u, 3)"><van-icon name="shield-o" />封禁账号</div>
                        </template>
                        <div v-else class="mm-item accent" @click="morePop[u.id] = false; setUserStatus(u, 0)"><van-icon name="replay" />恢复正常</div>
                      </div>
                      <template #reference>
                        <van-button size="small" plain icon="ellipsis" class="more-btn" />
                      </template>
                    </van-popover>
                  </div>
                </div>
              </div>
              <div v-if="!users.length" class="empty">未找到用户</div>
              <div v-if="userTotal > PAGE_SIZE" class="pager">
                <van-button size="small" plain :disabled="userOffset === 0" @click="turnPage(userOffset, userTotal, loadUsers, -1)">上一页</van-button>
                <span class="mono">第 {{ pageOf(userOffset) }} / {{ Math.ceil(userTotal / PAGE_SIZE) }} 页</span>
                <van-button size="small" plain :disabled="userOffset + PAGE_SIZE >= userTotal" @click="turnPage(userOffset, userTotal, loadUsers, 1)">下一页</van-button>
              </div>
            </template>
          </div>

          <!-- 帖子管理 -->
          <div v-else-if="tab === 'posts'">
            <div class="toolbar">
              <van-search v-model="postKw" class="tb-search" placeholder="标题 / 正文关键词" @search="resetPage(postOffset, loadPosts)" @clear="resetPage(postOffset, loadPosts)" />
              <div class="tb-right"><span class="list-meta">共 <b class="mono">{{ postTotal }}</b> 条</span></div>
            </div>
            <div class="filter-row">
              <span v-for="f in POST_FILTERS" :key="f.v" class="filter-chip" :class="{ on: postFilter === f.v }" @click="postFilter = f.v; resetPage(postOffset, loadPosts)">{{ f.label }}</span>
            </div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 3" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div><div class="sk-line w40"></div></div></div>
            <template v-else>
              <div v-for="p in adminPosts" :key="p.id" class="a-card">
                <div class="a-head">
                  <span class="tag">{{ p.type === 1 ? '记录Ta' : '随手记' }} <span class="mono">#{{ p.id }}</span></span>
                  <span class="tag" :class="{ hot: p.status !== 1 || p.audit_status !== 1 }">{{ POST_STATE(p) }}</span>
                  <span class="a-meta">{{ p.author?.nickname }} · <span class="mono">{{ fmtTime(p.created_at) }}</span></span>
                </div>
                <div v-if="p.title" class="a-title">{{ p.title }}</div>
                <div class="a-content">{{ p.content }}</div>
                <div class="a-meta">赞 <span class="mono">{{ p.like_count }}</span> · 评论 <span class="mono">{{ p.comment_count }}</span> · 可见 {{ VIS_LABEL[p.visibility] }}<span v-if="p.animal_id"> · 档案 <span class="mono">#{{ p.animal_id }}</span></span></div>
                <div class="a-actions">
                  <van-button size="small" type="primary" plain @click="openPostEdit(p)">编辑 / 处置</van-button>
                  <van-button size="small" plain type="danger" @click="deletePost(p)">删除</van-button>
                </div>
              </div>
              <div v-if="!adminPosts.length" class="empty">未找到帖子</div>
              <div v-if="postTotal > PAGE_SIZE" class="pager">
                <van-button size="small" plain :disabled="postOffset === 0" @click="turnPage(postOffset, postTotal, loadPosts, -1)">上一页</van-button>
                <span class="mono">第 {{ pageOf(postOffset) }} / {{ Math.ceil(postTotal / PAGE_SIZE) }} 页</span>
                <van-button size="small" plain :disabled="postOffset + PAGE_SIZE >= postTotal" @click="turnPage(postOffset, postTotal, loadPosts, 1)">下一页</van-button>
              </div>
            </template>
          </div>

          <!-- 帖子回收站 -->
          <div v-else-if="tab === 'recycle'">
            <div class="notice-bar"><van-icon name="info-o" />管理员删除的帖子在此保留 {{ recycleDays }} 天，期内可恢复；期满系统自动彻底清除，也可提前手动清除。</div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 2" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div></div></div>
            <template v-else>
              <div v-for="p in recyclePosts" :key="p.id" class="a-card">
                <div class="a-head">
                  <span class="tag">{{ p.type === 1 ? '记录Ta' : '随手记' }} <span class="mono">#{{ p.id }}</span></span>
                  <span class="tag" :class="{ hot: p.remain_days <= 1 }">剩余 {{ p.remain_days }} 天</span>
                  <span class="a-meta">{{ p.author?.nickname }} · 删除于 <span class="mono">{{ fmtTime(p.deleted_at) }}</span></span>
                </div>
                <div v-if="p.title" class="a-title">{{ p.title }}</div>
                <div class="a-content">{{ p.content }}</div>
                <div class="a-meta">赞 <span class="mono">{{ p.like_count }}</span> · 评论 <span class="mono">{{ p.comment_count }}</span><span v-if="p.animal_id"> · 档案 <span class="mono">#{{ p.animal_id }}</span></span><span v-if="p.audit_status === 2"> · 审核曾拒绝（恢复后需重新过审）</span></div>
                <div class="a-actions">
                  <van-button size="small" type="primary" @click="restorePost(p)">恢复帖子</van-button>
                  <van-button size="small" plain type="danger" @click="purgePost(p)">彻底删除</van-button>
                </div>
              </div>
              <div v-if="!recyclePosts.length" class="empty">回收站为空</div>
            </template>
          </div>

          <!-- 动物档案 -->
          <div v-else-if="tab === 'animals'">
            <div class="toolbar">
              <van-search v-model="animalKw" class="tb-search" placeholder="名称 / 档案编号" @search="resetPage(animalOffset, loadAnimals)" @clear="resetPage(animalOffset, loadAnimals)" />
              <div class="tb-right">
                <span class="list-meta">共 <b class="mono">{{ animalTotal }}</b> 个</span>
                <van-button size="small" type="primary" icon="plus" @click="openAnimalForm()">新建档案</van-button>
              </div>
            </div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 3" :key="i" class="sk-card sk-row"><div class="sk-avatar"></div><div class="sk-lines"><div class="sk-line w40"></div><div class="sk-line w70"></div></div></div></div>
            <template v-else>
              <div v-for="a in adminAnimals" :key="a.id" class="a-card entity-card">
                <div class="entity-line">
                  <img v-if="a.cover_url" :src="a.cover_url" class="entity-cover" />
                  <span v-else class="avatar-fallback entity-cover">{{ a.primary_name[0] }}</span>
                  <div class="entity-info">
                    <div class="entity-name">{{ a.primary_name }}<span class="tag">{{ CATEGORY_LABEL[a.category] }}</span><span class="tag" :class="{ hot: a.status !== 1 }">{{ ANIMAL_STATE(a) }}</span></div>
                    <div class="a-meta"><span class="mono">#{{ a.id }} · {{ a.animal_no }}</span> · {{ LIFECYCLE_LABEL[a.lifecycle] }} · 记录 {{ a.post_count }} · 创建人 {{ a.creator?.nickname }}</div>
                  </div>
                  <div class="entity-ops">
                    <van-button size="small" type="primary" plain @click="openAnimalForm(a)">编辑</van-button>
                    <van-button v-if="a.status !== 4" size="small" plain type="danger" @click="deleteAnimal(a)">下架</van-button>
                    <van-button v-else size="small" type="primary" @click="restoreAnimal(a)">恢复上架</van-button>
                  </div>
                </div>
              </div>
              <div v-if="!adminAnimals.length" class="empty">未找到档案</div>
              <div v-if="animalTotal > PAGE_SIZE" class="pager">
                <van-button size="small" plain :disabled="animalOffset === 0" @click="turnPage(animalOffset, animalTotal, loadAnimals, -1)">上一页</van-button>
                <span class="mono">第 {{ pageOf(animalOffset) }} / {{ Math.ceil(animalTotal / PAGE_SIZE) }} 页</span>
                <van-button size="small" plain :disabled="animalOffset + PAGE_SIZE >= animalTotal" @click="turnPage(animalOffset, animalTotal, loadAnimals, 1)">下一页</van-button>
              </div>
            </template>
          </div>

          <!-- 评论管理 -->
          <div v-else-if="tab === 'comments'">
            <div class="toolbar">
              <van-search v-model="commentKw" class="tb-search" placeholder="评论内容关键词" @search="resetPage(commentOffset, loadComments)" @clear="resetPage(commentOffset, loadComments)" />
              <div class="tb-right"><span class="list-meta">共 <b class="mono">{{ commentTotal }}</b> 条在线评论</span></div>
            </div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 3" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div></div></div>
            <template v-else>
              <div v-for="c in adminComments" :key="c.id" class="a-card">
                <div class="a-head">
                  <span class="tag">评论 <span class="mono">#{{ c.id }}</span></span>
                  <span class="a-meta">{{ c.author?.nickname }} · <span class="mono">{{ fmtTime(c.created_at) }}</span></span>
                </div>
                <div class="a-content">{{ c.content }}</div>
                <div class="a-meta">所在{{ c.object_type === 1 ? '帖子' : '档案' }}：{{ c.target?.title || c.target?.primary_name || ('#' + c.object_id) }} · 赞 <span class="mono">{{ c.like_count }}</span></div>
                <div class="a-actions">
                  <van-button size="small" plain type="danger" @click="deleteComment(c)">删除</van-button>
                </div>
              </div>
              <div v-if="!adminComments.length" class="empty">未找到评论</div>
              <div v-if="commentTotal > PAGE_SIZE" class="pager">
                <van-button size="small" plain :disabled="commentOffset === 0" @click="turnPage(commentOffset, commentTotal, loadComments, -1)">上一页</van-button>
                <span class="mono">第 {{ pageOf(commentOffset) }} / {{ Math.ceil(commentTotal / PAGE_SIZE) }} 页</span>
                <van-button size="small" plain :disabled="commentOffset + PAGE_SIZE >= commentTotal" @click="turnPage(commentOffset, commentTotal, loadComments, 1)">下一页</van-button>
              </div>
            </template>
          </div>

          <!-- 领养管理（审计 P1-26） -->
          <div v-else-if="tab === 'adoptions'">
            <div class="toolbar">
              <van-search v-model="adoptKw" class="tb-search" placeholder="档案名 / 领养要求 / 联系方式" @search="resetPage(adoptOffset, loadAdoptions)" @clear="resetPage(adoptOffset, loadAdoptions)" />
              <div class="tb-right"><span class="list-meta">共 <b class="mono">{{ adoptTotal }}</b> 条</span></div>
            </div>
            <div class="filter-row">
              <span v-for="f in ADOPT_FILTERS" :key="f.v" class="filter-chip" :class="{ on: adoptFilter === f.v }" @click="adoptFilter = f.v; resetPage(adoptOffset, loadAdoptions)">{{ f.label }}</span>
            </div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 3" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div></div></div>
            <template v-else>
              <div v-for="a in adminAdoptions" :key="a.id" class="a-card">
                <div class="a-head">
                  <span class="tag">领养 <span class="mono">#{{ a.id }}</span></span>
                  <span class="tag" :class="{ hot: a.status === 4 || a.audit_status !== 1 }">{{ a.status_label }}</span>
                  <span v-if="a.audit_label" class="tag hot">{{ a.audit_label }}</span>
                  <span class="a-meta">{{ a.publisher?.nickname }} · <span class="mono">{{ fmtTime(a.created_at) }}</span></span>
                </div>
                <div class="a-title">{{ a.animal_name || ('档案#' + a.animal_id) }}</div>
                <div v-if="a.requirement" class="a-content">{{ a.requirement }}</div>
                <div class="a-meta">
                  <span v-if="a.age_range">{{ a.age_range }} · </span>
                  {{ a.contact_type === 1 ? '站内私信' : ('联系方式：' + (a.contact || '—')) }}
                  <span v-if="a.expire_at && a.status === 3"> · {{ Math.max(0, Math.ceil((a.expire_at - Date.now()) / 86400000)) }} 天后下架</span>
                </div>
                <div class="a-actions">
                  <van-button size="small" type="primary" plain @click="router.push(`/adoption/${a.id}`)">查看详情</van-button>
                  <van-button v-if="a.status !== 4" size="small" plain type="danger" :disabled="govPending" @click="takedownAdopt(a)">下架</van-button>
                </div>
              </div>
              <div v-if="!adminAdoptions.length" class="empty">未找到领养信息</div>
              <div v-if="adoptTotal > PAGE_SIZE" class="pager">
                <van-button size="small" plain :disabled="adoptOffset === 0" @click="turnPage(adoptOffset, adoptTotal, loadAdoptions, -1)">上一页</van-button>
                <span class="mono">第 {{ pageOf(adoptOffset) }} / {{ Math.ceil(adoptTotal / PAGE_SIZE) }} 页</span>
                <van-button size="small" plain :disabled="adoptOffset + PAGE_SIZE >= adoptTotal" @click="turnPage(adoptOffset, adoptTotal, loadAdoptions, 1)">下一页</van-button>
              </div>
            </template>
          </div>

          <!-- 求助管理（审计 P1-26） -->
          <div v-else-if="tab === 'helps'">
            <div class="toolbar">
              <van-search v-model="helpKw" class="tb-search" placeholder="描述 / 位置 / 联系方式" @search="resetPage(helpOffset, loadHelps)" @clear="resetPage(helpOffset, loadHelps)" />
              <div class="tb-right"><span class="list-meta">共 <b class="mono">{{ helpTotal }}</b> 条</span></div>
            </div>
            <div class="filter-row">
              <span v-for="f in HELP_FILTERS" :key="f.v" class="filter-chip" :class="{ on: helpFilter === f.v }" @click="helpFilter = f.v; resetPage(helpOffset, loadHelps)">{{ f.label }}</span>
            </div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 3" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div></div></div>
            <template v-else>
              <div v-for="h in adminHelps" :key="h.id" class="a-card">
                <div class="a-head">
                  <span class="tag">求助 <span class="mono">#{{ h.id }}</span></span>
                  <span class="tag" :class="{ hot: h.urgency === 1 }">{{ HELP_URGENCY[h.urgency] }}</span>
                  <span class="tag" :class="{ hot: h.status === 4 || h.audit_status !== 1 }">{{ h.status_label }}</span>
                  <span v-if="h.audit_label" class="tag hot">{{ h.audit_label }}</span>
                  <span class="a-meta">{{ h.user?.nickname }} · <span class="mono">{{ fmtTime(h.created_at) }}</span></span>
                </div>
                <div class="a-content">{{ h.description }}</div>
                <div class="a-meta">
                  <span v-if="h.address">{{ h.address }} · </span>
                  联系方式：{{ h.contact || '—' }}
                  <span v-if="h.claimed_by"> · 认领人：{{ h.claimed_by.nickname }}</span>
                </div>
                <div class="a-actions">
                  <van-button size="small" type="primary" plain @click="router.push(`/help?id=${h.id}`)">查看详情</van-button>
                  <van-button v-if="h.status !== 4" size="small" plain type="danger" :disabled="govPending" @click="takedownHelp(h)">下架</van-button>
                </div>
              </div>
              <div v-if="!adminHelps.length" class="empty">未找到求助</div>
              <div v-if="helpTotal > PAGE_SIZE" class="pager">
                <van-button size="small" plain :disabled="helpOffset === 0" @click="turnPage(helpOffset, helpTotal, loadHelps, -1)">上一页</van-button>
                <span class="mono">第 {{ pageOf(helpOffset) }} / {{ Math.ceil(helpTotal / PAGE_SIZE) }} 页</span>
                <van-button size="small" plain :disabled="helpOffset + PAGE_SIZE >= helpTotal" @click="turnPage(helpOffset, helpTotal, loadHelps, 1)">下一页</van-button>
              </div>
            </template>
          </div>

          <!-- 勋章成就 -->
          <div v-else-if="tab === 'badges'">
            <div class="toolbar">
              <span class="list-meta">共 <b class="mono">{{ adminBadges.length }}</b> 枚 · 修改即时生效，用户端按新规则解锁</span>
              <div class="tb-right"><van-button size="small" type="primary" icon="plus" @click="openBadgeForm()">新建勋章</van-button></div>
            </div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 3" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div></div></div>
            <template v-else>
              <div v-for="b in adminBadges" :key="b.id" class="a-card entity-card">
                <div class="entity-line">
                  <img v-if="b.icon_url" :src="b.icon_url" class="badge-img" />
                  <span v-else class="badge-icon-box"><van-icon :name="b.icon" size="20" /></span>
                  <div class="entity-info">
                    <div class="entity-name">{{ b.name }}<span class="tag">{{ b.category }}</span><span v-if="!b.status" class="tag hot">已停用</span></div>
                    <div class="a-meta">{{ b.desc }} · {{ badgeMetrics[b.metric] || b.metric }} ≥ <span class="mono">{{ b.threshold }}</span> · 标识 <span class="mono">{{ b.key }}</span> · 排序 <span class="mono">{{ b.sort }}</span></div>
                  </div>
                  <div class="entity-ops">
                    <van-button size="small" type="primary" plain @click="openBadgeForm(b)">编辑</van-button>
                    <van-popover v-model:show="morePop['b' + b.id]" placement="bottom-end" :offset="[0, 6]">
                      <div class="more-menu">
                        <div class="mm-item" @click="morePop['b' + b.id] = false; toggleBadge(b)"><van-icon :name="b.status ? 'pause-circle-o' : 'play-circle-o'" />{{ b.status ? '停用' : '启用' }}</div>
                        <div class="mm-divider"></div>
                        <div class="mm-item danger" @click="morePop['b' + b.id] = false; deleteBadge(b)"><van-icon name="delete-o" />删除勋章</div>
                      </div>
                      <template #reference><van-button size="small" plain icon="ellipsis" class="more-btn" /></template>
                    </van-popover>
                  </div>
                </div>
              </div>
              <div v-if="!adminBadges.length" class="empty">暂无勋章</div>
            </template>
          </div>

          <!-- 救助机构 -->
          <div v-else-if="tab === 'orgs'">
            <div class="toolbar">
              <span class="list-meta">共 <b class="mono">{{ adminOrgs.length }}</b> 家机构</span>
              <div class="tb-right"><van-button size="small" type="primary" icon="plus" @click="openOrgForm()">新增机构</van-button></div>
            </div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 2" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div></div></div>
            <template v-else>
              <div v-for="o in adminOrgs" :key="o.id" class="a-card entity-card">
                <div class="entity-line">
                  <div class="entity-info">
                    <div class="entity-name">{{ o.name }}<span class="tag" :class="{ hot: !o.verified }">{{ o.verified ? '已认证' : '待核实' }}</span><span v-if="!o.status" class="tag hot">已停用</span></div>
                    <div class="a-meta">{{ cityName(o.city_id) }} · {{ o.phone || '无电话' }} · {{ o.scope || '无范围说明' }}</div>
                    <div v-if="o.address" class="a-meta">{{ o.address }}</div>
                  </div>
                  <div class="entity-ops">
                    <van-button size="small" type="primary" plain @click="openOrgForm(o)">编辑</van-button>
                    <van-popover v-model:show="morePop['o' + o.id]" placement="bottom-end" :offset="[0, 6]">
                      <div class="more-menu">
                        <div class="mm-item" @click="morePop['o' + o.id] = false; toggleOrgVerify(o)"><van-icon name="certificate" />{{ o.verified ? '取消认证' : '认证机构' }}</div>
                        <div class="mm-item" @click="morePop['o' + o.id] = false; toggleOrgStatus(o)"><van-icon :name="o.status ? 'pause-circle-o' : 'play-circle-o'" />{{ o.status ? '停用' : '启用' }}</div>
                        <div class="mm-divider"></div>
                        <div class="mm-item danger" @click="morePop['o' + o.id] = false; deleteOrg(o)"><van-icon name="delete-o" />删除机构</div>
                      </div>
                      <template #reference><van-button size="small" plain icon="ellipsis" class="more-btn" /></template>
                    </van-popover>
                  </div>
                </div>
              </div>
              <div v-if="!adminOrgs.length" class="empty">暂无机构</div>
            </template>
          </div>

          <!-- 运营位 -->
          <div v-else-if="tab === 'banners'">
            <div class="toolbar">
              <span class="list-meta">共 <b class="mono">{{ adminBanners.length }}</b> 个运营位</span>
              <div class="tb-right"><van-button size="small" type="primary" icon="plus" @click="openBannerForm()">新增运营位</van-button></div>
            </div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 2" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div></div></div>
            <template v-else>
              <div v-for="b in adminBanners" :key="b.id" class="a-card entity-card">
                <div class="entity-line">
                  <img v-if="b.image_url" :src="b.image_url" class="banner-thumb" />
                  <span v-else class="banner-thumb banner-ph"><van-icon name="photo-o" /></span>
                  <div class="entity-info">
                    <div class="entity-name"><span class="tag">{{ SLOT[b.slot] }}</span>{{ b.title }}<span v-if="!b.status" class="tag hot">已停用</span><span v-else-if="b.end_at < Date.now()" class="tag hot">已过期</span></div>
                    <div class="a-meta">{{ LINK_TYPE[b.link_type] }}：{{ b.link_value || '—' }} · 排序 <span class="mono">{{ b.sort }}</span> · {{ b.city_id ? cityName(b.city_id) : '全国投放' }}</div>
                    <div class="a-meta">生效 <span class="mono">{{ fmtDate(b.start_at) }}</span> ~ <span class="mono">{{ fmtDate(b.end_at) }}</span></div>
                  </div>
                  <div class="entity-ops">
                    <van-button size="small" type="primary" plain @click="openBannerForm(b)">编辑</van-button>
                    <van-popover v-model:show="morePop['n' + b.id]" placement="bottom-end" :offset="[0, 6]">
                      <div class="more-menu">
                        <div class="mm-item" @click="morePop['n' + b.id] = false; toggleBanner(b)"><van-icon :name="b.status ? 'pause-circle-o' : 'play-circle-o'" />{{ b.status ? '停用' : '启用' }}</div>
                        <div class="mm-divider"></div>
                        <div class="mm-item danger" @click="morePop['n' + b.id] = false; deleteBanner(b)"><van-icon name="delete-o" />删除运营位</div>
                      </div>
                      <template #reference><van-button size="small" plain icon="ellipsis" class="more-btn" /></template>
                    </van-popover>
                  </div>
                </div>
              </div>
              <div v-if="!adminBanners.length" class="empty">暂无运营位</div>
            </template>
          </div>

          <!-- 位置审核 -->
          <div v-else-if="tab === 'locations'">
            <div v-if="loading" class="skeleton-list"><div v-for="i in 2" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w40"></div></div></div>
            <template v-else>
              <div v-for="l in locations" :key="l.id" class="a-card">
                <div class="a-head">
                  <span class="tag">位置 <span class="mono">#{{ l.id }}</span></span>
                  <span class="a-meta"><span class="mono">{{ fmtTime(l.created_at) }}</span> · 关联帖子 {{ l.post_count }}</span>
                </div>
                <div class="a-title">{{ l.name }}</div>
                <div class="a-actions">
                  <van-button size="small" type="primary" :disabled="locPending" @click="reviewLocation(l, 1)">通过</van-button>
                  <van-button size="small" plain type="danger" :disabled="locPending" @click="reviewLocation(l, 2)">驳回</van-button>
                </div>
              </div>
              <div v-if="!locations.length" class="empty">没有待审核的位置标签</div>
            </template>
          </div>

          <!-- 意见反馈（审计 P2-6） -->
          <div v-else-if="tab === 'feedback'">
            <div class="toolbar"><span class="list-meta">共 <b class="mono">{{ adminFeedback.length }}</b> 条留言（最近 200 条）</span></div>
            <div v-if="loading" class="skeleton-list"><div v-for="i in 3" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w90"></div></div></div>
            <template v-else>
              <div v-for="f in adminFeedback" :key="f.id" class="a-card">
                <div class="a-head">
                  <span class="tag">反馈 <span class="mono">#{{ f.id }}</span></span>
                  <span class="a-meta">{{ f.user?.nickname || ('用户#' + f.user_id) }} · <span class="mono">{{ fmtTime(f.created_at) }}</span></span>
                </div>
                <div class="a-content">{{ f.content }}</div>
              </div>
              <div v-if="!adminFeedback.length" class="empty">暂无用户反馈</div>
            </template>
          </div>

          <!-- 处置日志 -->
          <div v-else-if="tab === 'logs'">
            <div v-if="loading" class="skeleton-list"><div v-for="i in 4" :key="i" class="sk-card"><div class="sk-line w60"></div><div class="sk-line w40"></div></div></div>
            <template v-else>
              <div v-for="g in logs" :key="g.id" class="a-card log-card">
                <div class="log-line">
                  <span class="tag">{{ LOG_ACTION[g.action] || '处置' }}</span>
                  <span>{{ LOG_OBJ[g.object_type] || '对象' }} <span class="mono">#{{ g.object_id }}</span></span>
                </div>
                <div class="a-meta">{{ g.operator?.real_name || g.operator?.username || '系统' }} · <span class="mono">{{ fmtTime(g.created_at) }}</span><span v-if="g.reason"> · {{ g.reason }}</span></div>
              </div>
              <div v-if="!logs.length" class="empty">暂无处置记录</div>
            </template>
          </div>
        </main>
      </div>

      <!-- 理由输入 -->
      <van-dialog v-model:show="reasonVisible" :title="reasonTitle" show-cancel-button @confirm="confirmReason">
        <van-field v-model="reasonText" rows="2" autosize type="textarea" maxlength="200" placeholder="填写处置理由（将通知用户并留痕）" />
      </van-dialog>

      <!-- 档案合并 -->
      <van-dialog v-model:show="mergeVisible" title="合并档案" show-cancel-button @confirm="confirmMerge">
        <div class="merge-tip">将档案 #{{ mergeForm.dupId }} 并入主档案，关联内容自动迁移，重复档案保留只读跳转。</div>
        <van-field v-model="mergeForm.mainId" type="digit" label="主档案ID" placeholder="保留下来的档案 ID" />
      </van-dialog>

      <!-- 用户全量信息 + 一键修改 -->
      <van-popup v-model:show="userDetailVisible" position="bottom" round :style="{ maxHeight: '88vh' }">
        <div class="ud-panel" v-if="userDetail">
          <div class="ud-head">
            <span>账号 <span class="mono">#{{ userDetail.id }}</span> 全量信息</span>
            <van-icon name="cross" @click="userDetailVisible = false" />
          </div>
          <div class="ud-body">
            <div class="ud-sec">只读信息</div>
            <div class="ud-ro">
              <div>野邻号：<span class="mono">{{ userDetail.user_no }}</span></div>
              <div>云端UID：<span class="mono">{{ userDetail.cloud_uid || '—（本地/种子账号）' }}</span></div>
              <div>年龄：{{ userDetail.age != null ? userDetail.age + '岁' : '未填写' }} · 注册时间：<span class="mono">{{ fmtTime(userDetail.created_at) }}</span></div>
              <div>最近登录：<span class="mono">{{ userDetail.last_login_at ? fmtTime(userDetail.last_login_at) : '从未登录' }}</span> · 最近在线：<span class="mono">{{ activeLabel(userDetail.last_active_at) }}</span> · 协议同意：<span class="mono">{{ userDetail.agreed_at ? fmtTime(userDetail.agreed_at) : '—' }}</span></div>
              <div>发帖 {{ userDetail.stats.post_count }} · 建档 {{ userDetail.stats.animals }} · 记录 {{ userDetail.stats.record_count }} · 评论 {{ userDetail.stats.comment_count }} · 获赞 {{ userDetail.stats.like_received }}</div>
              <div>关注 {{ userDetail.stats.following }} · 粉丝 {{ userDetail.stats.followers }} · 领养发布 {{ userDetail.stats.adoptions }}</div>
            </div>

            <div class="ud-sec">可修改字段（一次提交全部生效）</div>
            <van-field v-model="userForm.nickname" label="昵称" placeholder="2—20字" maxlength="20" />
            <van-field v-model="userForm.phone" label="手机号" type="tel" maxlength="11" placeholder="11位手机号" />
            <van-field name="gender" label="性别">
              <template #input><van-radio-group v-model="userForm.gender" direction="horizontal"><van-radio :name="1">男</van-radio><van-radio :name="2">女</van-radio><van-radio :name="3">保密</van-radio></van-radio-group></template>
            </van-field>
            <van-field :model-value="userForm.birth_date" label="出生日期" placeholder="点击选择，留空清除" readonly is-link @click="openBirthPicker('edit')" />
            <van-field v-model="userForm.signature" label="个性签名" placeholder="上限60字" maxlength="60" />
            <van-field name="avatar" label="头像">
              <template #input>
                <div class="avatar-edit">
                  <img v-if="userForm.avatar_url" :src="userForm.avatar_url" class="ae-img" />
                  <span v-else class="avatar-fallback ae-img">{{ (userForm.nickname || '邻')[0] }}</span>
                  <van-button size="small" plain icon="photograph" :loading="uploading === 'avatar'" @click="pickImage('avatar')">上传照片</van-button>
                  <van-button v-if="userForm.avatar_url" size="small" plain @click="userForm.avatar_url = ''">清除</van-button>
                </div>
              </template>
            </van-field>
            <van-field name="status" label="账号状态">
              <template #input>
                <van-radio-group v-model="userForm.status" direction="horizontal">
                  <van-radio v-for="(l, v) in USER_STATUS" :key="v" :name="Number(v)">{{ l }}</van-radio>
                </van-radio-group>
              </template>
            </van-field>
            <van-field name="vis" label="默认可见">
              <template #input><van-radio-group v-model="userForm.default_visibility" direction="horizontal"><van-radio :name="1">仅自己</van-radio><van-radio :name="2">关注</van-radio><van-radio :name="3">公开</van-radio></van-radio-group></template>
            </van-field>
            <div class="ud-switches">
              <van-cell title="青少年模式" center><template #right-icon><van-switch v-model="userForm.teen_mode" size="20" /></template></van-cell>
              <van-cell title="风险标记" center><template #right-icon><van-switch v-model="userForm.risk_flag" size="20" /></template></van-cell>
              <van-cell title="默认展示位置" center><template #right-icon><van-switch v-model="userForm.default_location_show" size="20" /></template></van-cell>
              <van-cell title="账号已删除（关闭即恢复）" center><template #right-icon><van-switch v-model="userForm.is_deleted" size="20" /></template></van-cell>
            </div>
            <div class="ud-sec">推送与隐私设置</div>
            <div class="ud-switches">
              <van-cell v-for="s in SETTING_ITEMS" :key="s.key" :title="s.label" center>
                <template #right-icon><van-switch v-model="userForm[s.key]" size="20" /></template>
              </van-cell>
            </div>
            <van-field name="flvis" label="关注/粉丝列表">
              <template #input>
                <van-radio-group v-model="userForm.follow_list_visibility" direction="horizontal">
                  <van-radio :name="1">仅自己</van-radio><van-radio :name="2">好友</van-radio><van-radio :name="3">所有人</van-radio>
                </van-radio-group>
              </template>
            </van-field>
            <van-field v-model="userForm.reason" label="修改理由" placeholder="选填，将记入处置日志" maxlength="200" />
            <div class="ud-save">
              <van-button type="primary" block :loading="userSaving" @click="saveUser">一键保存全部修改</van-button>
            </div>
          </div>
        </div>
      </van-popup>

      <!-- 机构表单 -->
      <van-dialog v-model:show="orgFormVisible" :title="orgForm.id ? '编辑机构' : '新增机构'" show-cancel-button @confirm="saveOrg">
        <van-field v-model="orgForm.name" label="名称" placeholder="机构名称" maxlength="64" />
        <van-field :model-value="orgCityText" label="所在城市" placeholder="点击选择城市" readonly is-link @click="openCityPicker('org')" />
        <van-field v-model="orgForm.phone" label="电话" placeholder="选填" />
        <van-field v-model="orgForm.address" label="地址" placeholder="选填" />
        <van-field v-model="orgForm.scope" label="范围" placeholder="如：猫犬收容 / 医疗救助" />
      </van-dialog>

      <!-- 运营位表单：图片上传 + 城市 + 起止日期 + 字段说明 -->
      <van-popup v-model:show="bannerFormVisible" position="bottom" round :style="{ maxHeight: '88vh' }">
        <div class="ud-panel">
          <div class="ud-head"><span>{{ bannerForm.id ? '编辑运营位' : '新增运营位' }}</span><van-icon name="cross" @click="bannerFormVisible = false" /></div>
          <div class="ud-body">
            <van-field name="slot" label="运营位">
              <template #input><van-radio-group v-model="bannerForm.slot" direction="horizontal"><van-radio v-for="(l, v) in SLOT" :key="v" :name="Number(v)">{{ l }}</van-radio></van-radio-group></template>
            </van-field>
            <van-field v-model="bannerForm.title" label="标题" placeholder="展示文案" maxlength="60" />
            <van-field name="bimg" label="图片">
              <template #input>
                <div class="img-upload">
                  <img v-if="bannerForm.image_url" :src="bannerForm.image_url" class="iu-preview" />
                  <span v-else class="iu-preview iu-ph"><van-icon name="photo-o" size="22" /></span>
                  <div class="iu-btns">
                    <van-button size="small" plain icon="photograph" :loading="uploading === 'banner'" @click="pickImage('banner')">上传图片</van-button>
                    <van-button v-if="bannerForm.image_url" size="small" plain @click="bannerForm.image_url = ''">移除</van-button>
                  </div>
                </div>
              </template>
            </van-field>
            <div class="field-tip">建议尺寸 750×280，支持 jpg / png / webp；不上传则仅展示文字。</div>
            <van-field name="link_type" label="跳转类型">
              <template #input><van-radio-group v-model="bannerForm.link_type" direction="horizontal"><van-radio v-for="(l, v) in LINK_TYPE" :key="v" :name="Number(v)">{{ l }}</van-radio></van-radio-group></template>
            </van-field>
            <van-field v-model="bannerForm.link_value" label="跳转目标" :placeholder="LINK_PLACEHOLDER[bannerForm.link_type]" />
            <div class="field-tip">{{ LINK_HINT[bannerForm.link_type] }}</div>
            <van-field :model-value="bannerCityText" label="投放城市" placeholder="点击选择，留空全国投放" readonly is-link @click="openCityPicker('banner')" />
            <div class="field-tip">选择城市后仅对该城市用户展示；「全国投放」对所有城市可见。</div>
            <van-field v-model="bannerForm.sort" type="digit" label="排序权重" placeholder="0" />
            <div class="field-tip">数字越小越靠前；同一运营位内按此值升序展示，相同则按创建先后。</div>
            <van-field :model-value="bannerForm.start_date" label="开始日期" placeholder="留空 = 立即生效" readonly is-link @click="openDatePicker('bannerStart')" />
            <van-field :model-value="bannerForm.end_date" label="结束日期" placeholder="必填，当日 23:59 失效" readonly is-link @click="openDatePicker('bannerEnd')" />
            <div class="ud-save"><van-button type="primary" block :loading="bannerSaving" @click="saveBanner">保存运营位</van-button></div>
          </div>
        </div>
      </van-popup>

      <!-- 帖子编辑 / 处置 -->
      <van-popup v-model:show="postEditVisible" position="bottom" round :style="{ maxHeight: '88vh' }">
        <div class="ud-panel" v-if="postEdit">
          <div class="ud-head"><span>帖子 <span class="mono">#{{ postEdit.id }}</span> 编辑 / 处置</span><van-icon name="cross" @click="postEditVisible = false" /></div>
          <div class="ud-body">
            <div class="ud-ro" style="padding-top:8px;">作者：{{ postEdit.author?.nickname }} · 发布 <span class="mono">{{ fmtTime(postEdit.publish_at) }}</span> · 赞 {{ postEdit.like_count }} · 评论 {{ postEdit.comment_count }}</div>
            <div v-if="postEdit.media && postEdit.media.length" class="a-media" style="padding:8px 16px 0;">
              <img v-for="(m, i) in postEdit.media" :key="i" :src="m.cover_url || m.url" />
            </div>
            <van-field v-model="postForm.title" label="标题" placeholder="留空清除" maxlength="30" />
            <van-field v-model="postForm.content" type="textarea" rows="5" autosize label="正文" maxlength="1000" show-word-limit />
            <van-field name="pvis" label="可见范围">
              <template #input><van-radio-group v-model="postForm.visibility" direction="horizontal"><van-radio :name="1">仅自己</van-radio><van-radio :name="2">好友</van-radio><van-radio :name="3">公开</van-radio></van-radio-group></template>
            </van-field>
            <van-field name="paudit" label="审核状态">
              <template #input><van-radio-group v-model="postForm.audit_status" direction="horizontal"><van-radio :name="0">待审核</van-radio><van-radio :name="1">已过审</van-radio><van-radio :name="2">已拒绝</van-radio></van-radio-group></template>
            </van-field>
            <van-field name="pstatus" label="展示状态">
              <template #input><van-radio-group v-model="postForm.status" direction="horizontal"><van-radio :name="1">正常</van-radio><van-radio :name="0">下架</van-radio></van-radio-group></template>
            </van-field>
            <van-cell title="展示精确位置" center><template #right-icon><van-switch v-model="postForm.location_show" size="20" /></template></van-cell>
            <van-field v-model="postForm.reason" label="处置理由" placeholder="选填，记入日志并通知作者" maxlength="200" />
            <div class="ud-save"><van-button type="primary" block :loading="postSaving" @click="savePost">保存修改</van-button></div>
          </div>
        </div>
      </van-popup>

      <!-- 档案表单 -->
      <van-popup v-model:show="animalFormVisible" position="bottom" round :style="{ maxHeight: '88vh' }">
        <div class="ud-panel">
          <div class="ud-head"><span>{{ animalForm.id ? `档案 #${animalForm.id} 编辑` : '新建档案' }}</span><van-icon name="cross" @click="animalFormVisible = false" /></div>
          <div class="ud-body">
            <van-field v-model="animalForm.primary_name" label="名称" placeholder="如：大橘" maxlength="20" />
            <van-field name="acat" label="类别">
              <template #input><van-radio-group v-model="animalForm.category" direction="horizontal"><van-radio v-for="(l, v) in CATEGORY_LABEL" :key="v" :name="Number(v)">{{ l }}</van-radio></van-radio-group></template>
            </van-field>
            <van-field v-model="animalForm.custom_species" label="物种" placeholder="选填，如：中华田园猫" maxlength="20" />
            <van-field v-model="animalForm.cover_url" label="封面URL" placeholder="图片地址" />
            <van-field v-model="animalForm.location_id" type="digit" label="位置ID" placeholder="常出没位置标签 ID，选填" />
            <van-field name="alife" label="生命状态">
              <template #input><van-radio-group v-model="animalForm.lifecycle" direction="horizontal"><van-radio v-for="(l, v) in LIFECYCLE_LABEL" :key="v" :name="Number(v)">{{ l }}</van-radio></van-radio-group></template>
            </van-field>
            <van-field name="atemper" label="亲人性">
              <template #input><van-radio-group v-model="animalForm.dominant_temper" direction="horizontal"><van-radio v-for="(l, v) in TEMPER_LABEL" :key="v" :name="Number(v)">{{ l }}</van-radio></van-radio-group></template>
            </van-field>
            <van-field name="ahealth" label="健康度">
              <template #input><van-radio-group v-model="animalForm.current_health" direction="horizontal"><van-radio v-for="(l, v) in HEALTH_LABEL" :key="v" :name="Number(v)">{{ l }}</van-radio></van-radio-group></template>
            </van-field>
            <van-cell title="已绝育" center><template #right-icon><van-switch v-model="animalForm.is_neutered" size="20" /></template></van-cell>
            <van-cell title="敏感物种（城市级降级展示）" center><template #right-icon><van-switch v-model="animalForm.sensitive_level" size="20" /></template></van-cell>
            <van-field v-if="!animalForm.id" v-model="animalForm.creator_id" type="digit" label="归属用户ID" placeholder="选填，缺省归首个用户" />
            <van-field v-model="animalForm.reason" label="修改理由" placeholder="选填，记入日志" maxlength="200" />
            <div class="ud-save"><van-button type="primary" block :loading="animalSaving" @click="saveAnimal">保存</van-button></div>
          </div>
        </div>
      </van-popup>

      <!-- 勋章表单：支持上传勋章照片 -->
      <van-popup v-model:show="badgeFormVisible" position="bottom" round :style="{ maxHeight: '88vh' }">
        <div class="ud-panel">
          <div class="ud-head"><span>{{ badgeForm.id ? `勋章「${badgeForm.name}」编辑` : '新建勋章' }}</span><van-icon name="cross" @click="badgeFormVisible = false" /></div>
          <div class="ud-body">
            <van-field v-model="badgeForm.key" label="标识" placeholder="小写字母/数字/下划线，创建后不可改" :disabled="!!badgeForm.id" maxlength="32" />
            <van-field v-model="badgeForm.name" label="名称" placeholder="勋章名称" maxlength="20" />
            <van-field v-model="badgeForm.desc" label="描述" placeholder="解锁条件说明" maxlength="60" />
            <van-field name="bicon" label="勋章图片">
              <template #input>
                <div class="img-upload">
                  <img v-if="badgeForm.icon_url" :src="badgeForm.icon_url" class="iu-preview iu-square" />
                  <span v-else class="iu-preview iu-square iu-ph"><van-icon :name="badgeForm.icon || 'medal-o'" size="22" /></span>
                  <div class="iu-btns">
                    <van-button size="small" plain icon="photograph" :loading="uploading === 'badge'" @click="pickImage('badge')">上传照片</van-button>
                    <van-button v-if="badgeForm.icon_url" size="small" plain @click="badgeForm.icon_url = ''">移除</van-button>
                  </div>
                </div>
              </template>
            </van-field>
            <div class="field-tip">上传后用户端优先展示该照片（建议正方形）；未上传时使用下方内置图标。</div>
            <van-field v-model="badgeForm.icon" label="内置图标" placeholder="Vant 图标名，如 medal-o（无照片时展示）" maxlength="32" />
            <van-field v-model="badgeForm.category" label="分类" placeholder="如：记录之路" maxlength="12" />
            <van-field name="bmetric" label="统计维度" is-link readonly :value="badgeMetrics[badgeForm.metric] || '请选择'" @click="metricPickerVisible = true" />
            <div class="field-tip">系统按该维度累计用户行为，达到阈值自动解锁。</div>
            <van-field v-model="badgeForm.threshold" type="digit" label="解锁阈值" placeholder="达到该数值即解锁" />
            <van-field v-model="badgeForm.sort" type="digit" label="排序权重" placeholder="数字越小越靠前" />
            <div class="ud-save"><van-button type="primary" block :loading="badgeSaving" @click="saveBadge">保存</van-button></div>
          </div>
        </div>
      </van-popup>
      <van-popup v-model:show="metricPickerVisible" position="bottom" round>
        <van-picker :columns="metricColumns" title="选择统计维度" @confirm="onMetricConfirm" @cancel="metricPickerVisible = false" />
      </van-popup>

      <!-- 用户关注 / 粉丝管理 -->
      <van-popup v-model:show="relVisible" position="bottom" round :style="{ height: '80%' }">
        <div class="ud-panel" style="height:100%;" v-if="relUser">
          <div class="ud-head"><span>{{ relUser.nickname }} 的关注 / 粉丝</span><van-icon name="cross" @click="relVisible = false" /></div>
          <van-tabs v-model:active="relTab">
            <van-tab :title="`关注 ${relations.following.length}`" name="following" />
            <van-tab :title="`粉丝 ${relations.followers.length}`" name="followers" />
            <van-tab :title="`订阅档案 ${relations.animals.length}`" name="animals" />
          </van-tabs>
          <div class="ud-body" style="flex:1;">
            <div v-if="relTab !== 'animals'" style="display:flex;gap:8px;padding:10px 16px 0;">
              <van-field v-model="relTargetId" type="digit" label="用户ID" placeholder="代建关注关系" style="flex:1;background:#F4F7F9;border-radius:8px;" />
              <van-button size="small" type="primary" @click="addFollow">添加关注</van-button>
            </div>
            <template v-if="relTab === 'following'">
              <div v-for="u in relations.following" :key="u.id" class="rel-row">
                <span class="rel-name">{{ u.nickname }}<span class="a-meta"> <span class="mono">#{{ u.id }}</span></span><span v-if="u.is_mutual" class="tag">互关</span></span>
                <van-button size="mini" plain type="danger" @click="removeFollow(u, 'out')">解除</van-button>
              </div>
              <div v-if="!relations.following.length" class="empty">没有关注任何人</div>
            </template>
            <template v-else-if="relTab === 'followers'">
              <div v-for="u in relations.followers" :key="u.id" class="rel-row">
                <span class="rel-name">{{ u.nickname }}<span class="a-meta"> <span class="mono">#{{ u.id }}</span></span><span v-if="u.is_mutual" class="tag">互关</span></span>
                <van-button size="mini" plain type="danger" @click="removeFollow(u, 'in')">移除粉丝</van-button>
              </div>
              <div v-if="!relations.followers.length" class="empty">还没有粉丝</div>
            </template>
            <template v-else>
              <div v-for="a in relations.animals" :key="a.id" class="rel-row">
                <span class="rel-name">{{ a.primary_name }}<span class="a-meta"> <span class="mono">#{{ a.id }}</span> · {{ fmtDate(a.created_at) }} 订阅</span></span>
              </div>
              <div v-if="!relations.animals.length" class="empty">没有订阅档案</div>
            </template>
          </div>
        </div>
      </van-popup>

      <!-- 新建账号 -->
      <van-dialog v-model:show="createUserVisible" title="新建账号" show-cancel-button @confirm="createUser">
        <van-field v-model="createUserForm.nickname" label="昵称" placeholder="2—20字" maxlength="20" />
        <van-field v-model="createUserForm.phone" label="手机号" type="tel" maxlength="11" placeholder="选填，留空为本地账号" />
        <van-field name="cgender" label="性别">
          <template #input><van-radio-group v-model="createUserForm.gender" direction="horizontal"><van-radio :name="1">男</van-radio><van-radio :name="2">女</van-radio><van-radio :name="3">保密</van-radio></van-radio-group></template>
        </van-field>
        <van-field :model-value="createUserForm.birth_date" label="出生日期" placeholder="点击选择，选填" readonly is-link @click="openBirthPicker('create')" />
        <van-field v-model="createUserForm.signature" label="签名" placeholder="选填" maxlength="60" />
      </van-dialog>

      <!-- 出生日期选择器（编辑 / 新建共用） -->
      <van-popup v-model:show="birthPickerVisible" position="bottom" round>
        <van-date-picker v-model="birthPickerValue" title="选择出生日期" :min-date="BIRTH_MIN" :max-date="BIRTH_MAX" @confirm="onBirthConfirm" @cancel="birthPickerVisible = false" />
        <div class="picker-clear" @click="onBirthClear">清除出生日期</div>
      </van-popup>

      <!-- 通用日期选择器（运营位起止） -->
      <van-popup v-model:show="datePickerVisible" position="bottom" round>
        <van-date-picker v-model="datePickerValue" :title="datePickerTitle" :min-date="DAY_MIN" :max-date="DAY_MAX" @confirm="onDateConfirm" @cancel="datePickerVisible = false" />
        <div v-if="datePickerTarget === 'bannerStart'" class="picker-clear" @click="onDateClear">清除（立即生效）</div>
      </van-popup>

      <!-- 城市选择器（运营位 / 机构共用，支持搜索） -->
      <van-popup v-model:show="cityPickerVisible" position="bottom" round :style="{ height: '70%' }">
        <div class="city-panel">
          <div class="ud-head"><span>选择城市</span><van-icon name="cross" @click="cityPickerVisible = false" /></div>
          <van-search v-model="cityKw" placeholder="搜索城市名称" />
          <div class="city-list">
            <div v-if="cityTarget === 'banner'" class="city-item" :class="{ on: !bannerForm.city_id }" @click="onCityPick(null)">全国投放（不限城市）</div>
            <div v-for="c in filteredCities" :key="c.id" class="city-item" :class="{ on: citySelectedId === c.id }" @click="onCityPick(c)">{{ c.name }}<span class="mono city-code">{{ c.adcode }}</span></div>
            <div v-if="!filteredCities.length" class="empty">未找到城市</div>
          </div>
        </div>
      </van-popup>

      <!-- 修改口令（审计 P0-1 / P2-14）：首次登录强制，平时可从头像菜单进入 -->
      <van-dialog v-model:show="pwVisible" title="修改口令" :show-cancel-button="!pwForced"
        :close-on-click-overlay="!pwForced" confirm-button-text="确认修改" :before-close="onPwBeforeClose">
        <div style="padding: 8px 16px 16px;">
          <van-notice-bar v-if="pwForced" left-icon="warning-o" wrapable text="当前为初始随机口令，必须先修改后才能继续使用后台。" />
          <van-field v-model="pwForm.old_password" type="password" label="原口令" placeholder="当前口令" />
          <van-field v-model="pwForm.new_password" type="password" label="新口令" placeholder="至少8位，含字母与数字" />
          <van-field v-model="pwForm.confirm" type="password" label="确认新口令" placeholder="再次输入新口令" />
        </div>
      </van-dialog>

      <!-- 隐藏文件选择（头像 / 运营位 / 勋章图片上传） -->
      <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp" style="display:none" @change="onFileChosen" />
    </template>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { showToast, showConfirmDialog } from 'vant';
import { request, adminUploadFile } from '../api.js';
import { compressImage } from '../geo.js';
import { CATEGORY_LABEL, LIFECYCLE_LABEL, TEMPER_LABEL, HEALTH_LABEL } from '../store.js';

const route = useRoute();
const router = useRouter();

const ROLE = { 1: '审核员', 2: '运营主管', 3: '超级管理员' };
const OBJ = { 1: '帖子', 2: '评论', 3: '档案', 4: '用户', 5: '领养', 6: '求助' };
const LOG_OBJ = { 1: '帖子', 2: '评论', 3: '档案', 4: '用户', 5: '领养', 6: '求助/位置', 8: '勋章' };
const LOG_ACTION = { 0: '恢复正常', 1: '通过/新建', 2: '删除', 3: '封禁', 4: '合并', 5: '资料修改', 6: '代建关注', 7: '解除关注' };
const VIS_LABEL = { 1: '仅自己', 2: '好友', 3: '公开' };
const POST_FILTERS = [{ v: '', label: '全部' }, { v: 'audit0', label: '待审核' }, { v: 'off', label: '已下架' }];
const POST_STATE = (p) => p.status === 3 ? '已删除' : p.status === 0 ? '已下架' : p.audit_status === 0 ? '待审核' : p.audit_status === 2 ? '审核拒绝' : '正常';
const ANIMAL_STATE = (a) => a.status === 4 ? '已下架' : a.status === 3 ? '已合并' : a.status === 2 ? '待合并' : a.status === 0 ? '待审核' : '正常';
const USER_STATUS = { 0: '正常', 1: '限制发布', 2: '禁言', 3: '封禁', 4: '注销冷静期', 5: '已注销' };
const SETTING_ITEMS = [
  { key: 'push_like', label: '点赞通知' }, { key: 'push_comment', label: '评论通知' },
  { key: 'push_follow', label: '关注通知' }, { key: 'push_system', label: '系统通知' },
  { key: 'personalized_rec', label: '个性化推荐' }, { key: 'searchable_by_no', label: '允许野邻号搜索' },
];
const AUDIT_TYPE = { 1: '帖子', 2: '评论', 3: '领养', 4: '求助' };
const SLOT = { 1: '首页横幅', 2: '今日观察位', 3: '图鉴入口' };
const LINK_TYPE = { 1: '帖子', 2: '档案', 3: '外链', 4: '活动页' };
const LINK_PLACEHOLDER = { 1: '帖子 ID，如 123', 2: '档案 ID，如 45', 3: 'https:// 开头的外部链接', 4: '站内路径，如 /adoption' };
const LINK_HINT = {
  1: '点击横幅跳转到指定帖子详情页，请填写帖子 ID（纯数字）。',
  2: '点击横幅跳转到指定动物档案页，请填写档案 ID（纯数字）。',
  3: '点击横幅在浏览器打开外部链接，须以 http:// 或 https:// 开头。',
  4: '点击横幅跳转到站内页面，填写路径即可，如 /adoption、/help。',
};
const REPORT_FILTERS = [{ v: 0, label: '待处理' }, { v: 1, label: '处理中' }, { v: 'all', label: '全部' }];
// 领养/求助治理（审计 P1-26）：全状态检索 + 下架
const ADOPT_FILTERS = [{ v: '', label: '全部' }, { v: 'audit0', label: '待审核' }, { v: 's1', label: '待领养' }, { v: 's2', label: '沟通中' }, { v: 's3', label: '已领养' }, { v: 's4', label: '已关闭' }];
const HELP_FILTERS = [{ v: '', label: '全部' }, { v: 'audit0', label: '待审核' }, { v: 's1', label: '待救助' }, { v: 's2', label: '救助中' }, { v: 's3', label: '已解决' }, { v: 's4', label: '已关闭' }];
const HELP_URGENCY = { 1: '受伤', 2: '被困', 3: '幼崽', 4: '走失宠物' };
function govQuery(f) {
  if (!f) return '';
  if (f === 'audit0') return '&audit=0';
  return `&status=${f.slice(1)}`;
}

// 侧边导航分组（角色门槛与后端一致：用户/机构/运营位需运营主管及以上）
// 按角色过滤（审计 P1-32）：审核员看不到也无权进入运营主管模块
const NAV_GROUPS_RAW = [
  { label: '总览', items: [{ key: 'stats', label: '概览', icon: 'chart-trending-o', color: '#4ADE80' }] },
  { label: '内容治理', items: [
    { key: 'audits', label: '审核', icon: 'todo-list-o', color: '#FBBF24' },
    { key: 'reports', label: '举报', icon: 'warning-o', color: '#F87171' },
    { key: 'posts', label: '帖子', icon: 'notes-o', color: '#60A5FA' },
    { key: 'recycle', label: '回收站', icon: 'delete-o', color: '#F87171' },
    { key: 'animals', label: '档案', icon: 'flower-o', color: '#34D399' },
    { key: 'comments', label: '评论', icon: 'chat-o', color: '#A78BFA' },
    { key: 'adoptions', label: '领养', icon: 'like-o', color: '#F472B6' },
    { key: 'helps', label: '求助', icon: 'volume-o', color: '#FB923C' },
  ] },
  { label: '用户与运营', items: [
    { key: 'users', label: '用户', icon: 'friends-o', color: '#60A5FA', role: 2 },
    { key: 'badges', label: '勋章', icon: 'medal-o', color: '#FBBF24' },
    { key: 'orgs', label: '机构', icon: 'shop-o', color: '#34D399', role: 2 },
    { key: 'banners', label: '运营位', icon: 'photo-o', color: '#F472B6', role: 2 },
  ] },
  { label: '系统', items: [
    { key: 'locations', label: '位置', icon: 'location-o', color: '#2DD4BF' },
    { key: 'feedback', label: '反馈', icon: 'comment-o', color: '#FBBF24' },
    { key: 'logs', label: '日志', icon: 'description', color: '#94A3B8' },
  ] },
];
const NAV_GROUPS = computed(() => {
  const role = admin.value?.role || 1;
  return NAV_GROUPS_RAW
    .map(g => ({ ...g, items: g.items.filter(n => !n.role || role >= n.role) }))
    .filter(g => g.items.length);
});
const META = {
  stats: { label: '概览', en: 'OVERVIEW', sub: '平台核心数据与待办一览' },
  audits: { label: '内容审核', en: 'AUDIT QUEUE', sub: '机审拦截内容的人工放行 / 删除' },
  reports: { label: '举报工单', en: 'REPORTS', sub: '用户举报的受理与处置' },
  users: { label: '用户管理', en: 'USER MANAGEMENT', sub: '管理平台中的所有注册用户' },
  posts: { label: '帖子管理', en: 'POSTS', sub: '任意帖子的查询、编辑与处置' },
  recycle: { label: '帖子回收站', en: 'RECYCLE BIN', sub: '管理员删除的帖子，7 天冷却期内可恢复' },
  animals: { label: '动物档案', en: 'ANIMAL PROFILES', sub: '档案的建档、编辑与上下架' },
  comments: { label: '评论管理', en: 'COMMENTS', sub: '在线评论的巡查与删除' },
  adoptions: { label: '领养管理', en: 'ADOPTIONS', sub: '领养信息全状态检索与下架' },
  helps: { label: '求助管理', en: 'HELP REQUESTS', sub: '求助信息全状态检索与下架' },
  badges: { label: '勋章成就', en: 'BADGES', sub: '勋章规则维护，修改即时生效' },
  orgs: { label: '救助机构', en: 'RESCUE ORGS', sub: '合作救助机构的收录与认证' },
  banners: { label: '运营位管理', en: 'BANNERS', sub: '首页横幅 / 今日观察位 / 图鉴入口的投放' },
  locations: { label: '位置审核', en: 'LOCATIONS', sub: '用户新建位置标签的审核' },
  feedback: { label: '意见反馈', en: 'FEEDBACK', sub: '用户站内留言，按时间倒序' },
  logs: { label: '处置日志', en: 'AUDIT LOGS', sub: '全部管理操作留痕，保留不少于 6 个月' },
};

const admin = ref(null);
// tab 落 URL（审计 P1-7）：刷新/深链/后退不丢当前模块
const tab = ref(META[route.query.tab] ? route.query.tab : 'stats');
const navOpen = ref(false);
const adminMenu = ref(false);
const loading = ref(false);
const tabError = ref(''); // 读失败不再伪装空态（审计 P1-32）
const stats = ref({});
const audits = ref([]);
const reports = ref([]);
const reportFilter = ref(0);
const users = ref([]);
const userKw = ref('');
const userTotal = ref(0);
const userOffset = ref(0);
const showDeleted = ref(false);
const userFilterPop = ref(false);
const morePop = reactive({});
const adminOrgs = ref([]);
const adminBanners = ref([]);
const bannerSaving = ref(false);
const locations = ref([]);
const logs = ref([]);
const adminPosts = ref([]);
const postKw = ref('');
const postFilter = ref('');
const postTotal = ref(0);
const postOffset = ref(0);
const recyclePosts = ref([]);
const recycleDays = ref(7);
const adminAnimals = ref([]);
const animalKw = ref('');
const animalTotal = ref(0);
const animalOffset = ref(0);
const adminComments = ref([]);
const commentKw = ref('');
const commentTotal = ref(0);
const commentOffset = ref(0);
const adminAdoptions = ref([]);
const adoptKw = ref('');
const adoptFilter = ref('');
const adoptTotal = ref(0);
const adoptOffset = ref(0);
const adminHelps = ref([]);
const helpKw = ref('');
const helpFilter = ref('');
const helpTotal = ref(0);
const helpOffset = ref(0);
const govPending = ref(false);
const adminFeedback = ref([]);
// 分页（审计 P1-32）：上一页/下一页
const PAGE_SIZE = 20;
function pageOf(offset) { return Math.floor(offset / PAGE_SIZE) + 1; }
function turnPage(offsetRef, totalRef, loader, dir) {
  const next = offsetRef.value + dir * PAGE_SIZE;
  if (next < 0 || next >= totalRef.value) return;
  offsetRef.value = next;
  loader();
}
function resetPage(offsetRef, loader) { offsetRef.value = 0; loader(); }
const adminBadges = ref([]);
const badgeMetrics = ref({});
const cities = ref([]);

const bannedRate = computed(() => {
  const t = stats.value.users || 0;
  return t ? Math.round(((stats.value.banned_users || 0) / t) * 1000) / 10 : 0;
});
function navBadge(key) {
  if (key === 'audits') return stats.value.pending_audits || 0;
  if (key === 'reports') return stats.value.pending_reports || 0;
  if (key === 'recycle') return stats.value.recycle_posts || 0;
  return 0;
}
function cityName(id) {
  if (!id) return '全国';
  return cities.value.find(c => c.id === Number(id))?.name || `城市#${id}`;
}

// ---- 登录 ----
const loginForm = reactive({ username: '', password: '' });
const logging = ref(false);
async function doLogin() {
  if (!loginForm.username || !loginForm.password) return showToast('请输入账号和密码');
  logging.value = true;
  try {
    const d = await request('/admin/login', { method: 'POST', body: { ...loginForm }, auth: false });
    localStorage.setItem('wn_admin_token', d.token);
    admin.value = d.admin;
    loadStats(); loadCities();
    runTab(); // 重登录重载当前 tab（审计 P1-7）
    // 初始随机口令强制改密（审计 P0-1）
    if (d.must_change_pw) {
      showToast('首次登录请修改初始口令');
      openPwChange(true);
    }
  } catch {}
  logging.value = false;
}
function doLogout() {
  localStorage.removeItem('wn_admin_token');
  admin.value = null;
}

// ---- 数据加载 ----
function guard(e) { if (e.code === 40101 || e.code === 40102) admin.value = null; }
async function loadStats() { try { stats.value = await request('/admin/stats', { silent: true }); } catch (e) { guard(e); } }
async function loadCities() { try { cities.value = (await request('/admin/cities', { silent: true })).list; } catch (e) { guard(e); } }
// 列表加载统一：失败抛给 runTab 显示错误态（审计 P1-32），不再静默成假空态
async function loadAudits() { audits.value = (await request('/admin/audits', { silent: true })).list; }
async function loadReports() { reports.value = (await request(`/admin/reports?status=${reportFilter.value}`, { silent: true })).list; }
async function loadUsers() {
  const d = await request(`/admin/users?keyword=${encodeURIComponent(userKw.value)}${showDeleted.value ? '&include_deleted=1' : ''}&offset=${userOffset.value}&limit=20`, { silent: true });
  users.value = d.list; userTotal.value = d.total;
}
async function loadAdminOrgs() { adminOrgs.value = (await request('/admin/rescue-orgs', { silent: true })).list; }
async function loadAdminBanners() { adminBanners.value = (await request('/admin/banners', { silent: true })).list; }
async function loadLocations() { locations.value = (await request('/admin/locations', { silent: true })).list; }
async function loadLogs() { logs.value = (await request('/admin/audit-logs?limit=100', { silent: true })).list; }
async function loadFeedback() { adminFeedback.value = (await request('/admin/feedback', { silent: true })).list; }
async function loadPosts() {
  let q = `keyword=${encodeURIComponent(postKw.value)}&offset=${postOffset.value}&limit=20`;
  if (postFilter.value === 'audit0') q += '&audit=0&status=1';
  if (postFilter.value === 'off') q += '&status=0';
  const d = await request(`/admin/posts?${q}`, { silent: true });
  adminPosts.value = d.list; postTotal.value = d.total;
}
async function loadRecycle() {
  const d = await request('/admin/posts/recycle', { silent: true });
  recyclePosts.value = d.list; recycleDays.value = d.recycle_days;
}
async function loadAnimals() {
  const d = await request(`/admin/animals?keyword=${encodeURIComponent(animalKw.value)}&offset=${animalOffset.value}&limit=20`, { silent: true });
  adminAnimals.value = d.list; animalTotal.value = d.total;
}
async function loadComments() {
  const d = await request(`/admin/comments?keyword=${encodeURIComponent(commentKw.value)}&offset=${commentOffset.value}&limit=20`, { silent: true });
  adminComments.value = d.list; commentTotal.value = d.total;
}
async function loadBadges() {
  const d = await request('/admin/badges', { silent: true });
  adminBadges.value = d.list; badgeMetrics.value = d.metrics;
}
async function loadAdoptions() {
  const d = await request(`/admin/adoptions?keyword=${encodeURIComponent(adoptKw.value)}${govQuery(adoptFilter.value)}&offset=${adoptOffset.value}&limit=20`, { silent: true });
  adminAdoptions.value = d.list; adoptTotal.value = d.total;
}
async function loadHelps() {
  const d = await request(`/admin/helps?keyword=${encodeURIComponent(helpKw.value)}${govQuery(helpFilter.value)}&offset=${helpOffset.value}&limit=20`, { silent: true });
  adminHelps.value = d.list; helpTotal.value = d.total;
}
// 下架（二次确认 + 理由 + 防重复，审计 P1-26/P2-14）
function takedownAdopt(a) {
  askReason(`下架领养 #${a.id}`, async (reason) => {
    if (govPending.value) return;
    govPending.value = true;
    try { await request(`/admin/adoptions/${a.id}/takedown`, { method: 'POST', body: { reason: reason || undefined } }); showToast('已下架'); loadAdoptions(); } catch {}
    govPending.value = false;
  });
}
function takedownHelp(h) {
  askReason(`下架求助 #${h.id}`, async (reason) => {
    if (govPending.value) return;
    govPending.value = true;
    try { await request(`/admin/helps/${h.id}/takedown`, { method: 'POST', body: { reason: reason || undefined } }); showToast('已下架'); loadHelps(); } catch {}
    govPending.value = false;
  });
}

const LOADERS = {
  audits: loadAudits, reports: loadReports, users: loadUsers, posts: loadPosts,
  recycle: loadRecycle, animals: loadAnimals, comments: loadComments, badges: loadBadges,
  adoptions: loadAdoptions, helps: loadHelps,
  orgs: loadAdminOrgs, banners: loadAdminBanners, locations: loadLocations, feedback: loadFeedback, logs: loadLogs,
};
// 审计 P2-14：tab 加载代次——快速切 tab 时旧响应不得清掉新 tab 的 loading/错误态
let tabSeq = 0;
async function runTab() {
  loadStats();
  const fn = LOADERS[tab.value];
  if (!fn) return;
  const my = ++tabSeq;
  loading.value = true;
  tabError.value = '';
  try { await fn(); }
  catch (e) { guard(e); if (my === tabSeq && admin.value) tabError.value = '加载失败，请重试'; }
  finally { if (my === tabSeq) loading.value = false; }
}
function goTab(key) {
  const item = NAV_GROUPS_RAW.flatMap(g => g.items).find(n => n.key === key);
  if (item?.role && (admin.value?.role || 1) < item.role) return showToast('权限不足');
  tab.value = key;
  navOpen.value = false;
  router.replace({ query: { ...route.query, tab: key === 'stats' ? undefined : key } });
  runTab();
}
// 浏览器后退/前进同步 tab
watch(() => route.query.tab, (t) => {
  if (route.path !== '/admin') return;
  const v = META[t] ? t : 'stats';
  if (v !== tab.value) { tab.value = v; if (admin.value) runTab(); }
});

// ---- 图片上传（头像 / 运营位 / 勋章）----
const fileInput = ref(null);
const uploading = ref('');
let uploadTarget = '';
function pickImage(target) {
  uploadTarget = target;
  fileInput.value?.click();
}
async function onFileChosen(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return showToast('仅支持 jpg / png / webp 图片');
  uploading.value = uploadTarget;
  try {
    const maxEdge = uploadTarget === 'badge' ? 512 : uploadTarget === 'avatar' ? 800 : 1600;
    const compressed = await compressImage(file, maxEdge, 0.85);
    const d = await adminUploadFile(compressed);
    if (uploadTarget === 'avatar') userForm.avatar_url = d.url;
    else if (uploadTarget === 'banner') bannerForm.image_url = d.url;
    else if (uploadTarget === 'badge') badgeForm.icon_url = d.url;
    showToast('上传成功');
  } catch {} finally { uploading.value = ''; }
}

// ---- 出生日期选择器 ----
const BIRTH_MIN = new Date(1906, 0, 1);
const BIRTH_MAX = new Date(new Date().getFullYear() - 14, new Date().getMonth(), new Date().getDate());
const birthPickerVisible = ref(false);
const birthPickerValue = ref([]);
let birthTarget = 'edit';
function openBirthPicker(target) {
  birthTarget = target;
  const cur = target === 'edit' ? userForm.birth_date : createUserForm.birth_date;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cur || '');
  const base = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(1995, 0, 1);
  birthPickerValue.value = [String(base.getFullYear()), String(base.getMonth() + 1).padStart(2, '0'), String(base.getDate()).padStart(2, '0')];
  birthPickerVisible.value = true;
}
function onBirthConfirm({ selectedValues }) {
  const s = selectedValues.join('-');
  if (birthTarget === 'edit') userForm.birth_date = s;
  else createUserForm.birth_date = s;
  birthPickerVisible.value = false;
}
function onBirthClear() {
  if (birthTarget === 'edit') userForm.birth_date = '';
  else createUserForm.birth_date = '';
  birthPickerVisible.value = false;
}

// ---- 通用日期选择器（运营位起止）----
const DAY_MIN = new Date(2024, 0, 1);
const DAY_MAX = new Date(2035, 11, 31);
const datePickerVisible = ref(false);
const datePickerValue = ref([]);
const datePickerTarget = ref('');
const datePickerTitle = computed(() => datePickerTarget.value === 'bannerStart' ? '选择开始日期' : '选择结束日期');
function openDatePicker(target) {
  datePickerTarget.value = target;
  const cur = target === 'bannerStart' ? bannerForm.start_date : bannerForm.end_date;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(cur || '');
  const base = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date();
  datePickerValue.value = [String(base.getFullYear()), String(base.getMonth() + 1).padStart(2, '0'), String(base.getDate()).padStart(2, '0')];
  datePickerVisible.value = true;
}
function onDateConfirm({ selectedValues }) {
  const s = selectedValues.join('-');
  if (datePickerTarget.value === 'bannerStart') bannerForm.start_date = s;
  else bannerForm.end_date = s;
  datePickerVisible.value = false;
}
function onDateClear() {
  bannerForm.start_date = '';
  datePickerVisible.value = false;
}

// ---- 城市选择器 ----
const cityPickerVisible = ref(false);
const cityKw = ref('');
const cityTarget = ref('banner');
const filteredCities = computed(() => {
  const kw = cityKw.value.trim();
  return kw ? cities.value.filter(c => c.name.includes(kw)) : cities.value;
});
// 机构按 adcode 存城市（city_code），高亮需按 adcode 反查节点 id，不能把 adcode 当 location id
const citySelectedId = computed(() => {
  if (cityTarget.value === 'banner') return Number(bannerForm.city_id) || 0;
  return cities.value.find(c => String(c.adcode) === String(orgForm.city_code))?.id || 0;
});
const bannerCityText = computed(() => bannerForm.city_id ? cityName(bannerForm.city_id) : '');
const orgCityText = computed(() => {
  if (!orgForm.city_code) return '';
  const c = cities.value.find(x => String(x.adcode) === String(orgForm.city_code));
  return c ? c.name : orgForm.city_code;
});
function openCityPicker(target) {
  cityTarget.value = target;
  cityKw.value = '';
  cityPickerVisible.value = true;
}
function onCityPick(c) {
  if (cityTarget.value === 'banner') bannerForm.city_id = c ? String(c.id) : '';
  else orgForm.city_code = c ? String(c.adcode) : '';
  cityPickerVisible.value = false;
}

// ---- 理由弹窗（通用）----
const reasonVisible = ref(false);
const reasonTitle = ref('');
const reasonText = ref('');
let reasonCb = null;
function askReason(title, cb) {
  reasonTitle.value = title;
  reasonText.value = '';
  reasonCb = cb;
  reasonVisible.value = true;
}
function confirmReason() {
  if (reasonCb) reasonCb(reasonText.value.trim());
  reasonCb = null;
}

// ---- 审核（审计 P2-14：操作锁防连点重复提交）----
const auditPending = ref(false);
function decide(item, action) {
  if (auditPending.value) return;
  if (action === 1) {
    auditPending.value = true;
    request('/admin/audits/decide', { method: 'POST', body: { type: item.type, id: item.id, action: 1 } })
      .then(() => { showToast('已通过'); loadAudits(); loadStats(); })
      .catch(() => {})
      .finally(() => { auditPending.value = false; });
    return;
  }
  askReason('删除内容', async (reason) => {
    if (auditPending.value) return;
    auditPending.value = true;
    try {
      await request('/admin/audits/decide', { method: 'POST', body: { type: item.type, id: item.id, action: 2, reason } });
      showToast(item.type === 1 ? '已移入回收站，7天内可恢复' : '已删除'); loadAudits(); loadStats();
    } catch {} finally { auditPending.value = false; }
  });
}

// ---- 举报 ----
function handleReport(rp, action) {
  const titles = { 1: '驳回举报', 2: '删除被举报内容', 3: '封禁该用户', 4: '受理工单' };
  const run = async (result) => {
    try {
      await request(`/admin/reports/${rp.id}/handle`, { method: 'POST', body: { action, result } });
      showToast('已处理'); loadReports(); loadStats();
    } catch {}
  };
  if (action === 4) return run(null);
  if (action === 3) {
    showConfirmDialog({ title: '封禁账号', message: `确认封禁用户「${rp.target?.title}」？封禁后该账号无法登录。` })
      .then(() => askReason(titles[action], run)).catch(() => {});
    return;
  }
  askReason(titles[action], run);
}

// ---- 用户处置 ----
function setUserStatus(u, status) {
  const labels = { 0: '恢复正常', 1: '限制发布', 2: '禁言', 3: '封禁' };
  const run = async (reason) => {
    try {
      await request(`/admin/users/${u.id}/status`, { method: 'POST', body: { status, reason } });
      showToast('已处置'); loadUsers(); loadStats();
    } catch {}
  };
  if (status === 0) return run(null);
  if (status === 3) {
    showConfirmDialog({ title: '封禁账号', message: `确认封禁「${u.nickname}」？封禁后无法登录。` })
      .then(() => askReason(labels[status], run)).catch(() => {});
    return;
  }
  askReason(labels[status], run);
}

// ---- 用户全量信息 + 一键修改 ----
const userDetailVisible = ref(false);
const userDetail = ref(null);
const userSaving = ref(false);
const userForm = reactive({
  nickname: '', phone: '', gender: 3, birth_date: '', signature: '', avatar_url: '',
  status: 0, teen_mode: false, risk_flag: false, default_visibility: 3, default_location_show: true, is_deleted: false,
  push_like: true, push_comment: true, push_follow: true, push_system: true, personalized_rec: true, searchable_by_no: true,
  follow_list_visibility: 1, reason: '',
});
async function openUserDetail(u) {
  try {
    const d = await request(`/admin/users/${u.id}`, { silent: true });
    userDetail.value = d;
    Object.assign(userForm, {
      nickname: d.nickname || '', phone: d.phone || '', gender: d.gender || 3,
      birth_date: d.birth_date || (d.birth_year ? `${d.birth_year}-01-01` : ''),
      signature: d.signature || '', avatar_url: d.avatar_url || '',
      status: d.status, teen_mode: !!d.teen_mode, risk_flag: !!d.risk_flag,
      default_visibility: d.default_visibility || 3, default_location_show: !!d.default_location_show,
      is_deleted: !!d.is_deleted, follow_list_visibility: d.setting.follow_list_visibility || 1, reason: '',
    });
    for (const s of SETTING_ITEMS) userForm[s.key] = !!d.setting[s.key];
    userDetailVisible.value = true;
  } catch (e) { guard(e); }
}
async function saveUser() {
  if (!userDetail.value) return;
  const nick = userForm.nickname.trim();
  if (nick.length < 2 || nick.length > 20) return showToast('昵称须为2—20个字符');
  if (userForm.phone && !/^1\d{10}$/.test(userForm.phone.trim())) return showToast('手机号格式错误');
  if (userForm.birth_date && !/^\d{4}-\d{2}-\d{2}$/.test(userForm.birth_date.trim())) return showToast('出生日期须为 YYYY-MM-DD');
  userSaving.value = true;
  try {
    const body = {
      nickname: nick, phone: userForm.phone.trim(), gender: userForm.gender,
      birth_date: userForm.birth_date.trim(), signature: userForm.signature.trim(), avatar_url: userForm.avatar_url.trim(),
      status: userForm.status, teen_mode: userForm.teen_mode, risk_flag: userForm.risk_flag,
      default_visibility: userForm.default_visibility, default_location_show: userForm.default_location_show,
      is_deleted: userForm.is_deleted, follow_list_visibility: userForm.follow_list_visibility, reason: userForm.reason.trim(),
    };
    for (const s of SETTING_ITEMS) body[s.key] = userForm[s.key];
    const d = await request(`/admin/users/${userDetail.value.id}`, { method: 'PATCH', body });
    userDetail.value = d.user;
    showToast(d.changed?.length ? `已修改：${d.changed.length} 项` : '无变化');
    loadUsers(); loadStats();
  } catch {} finally { userSaving.value = false; }
}

// ---- 帖子编辑 / 处置 ----
const postEditVisible = ref(false);
const postEdit = ref(null);
const postSaving = ref(false);
const postForm = reactive({ title: '', content: '', visibility: 3, audit_status: 1, status: 1, location_show: true, reason: '' });
async function openPostEdit(p) {
  try {
    const d = await request(`/admin/posts/${p.id}`, { silent: true });
    postEdit.value = d;
    Object.assign(postForm, {
      title: d.title || '', content: d.content, visibility: d.visibility,
      audit_status: d.audit_status, status: d.status === 3 ? 1 : d.status,
      location_show: !!d.location_show, reason: '',
    });
    postEditVisible.value = true;
  } catch (e) { guard(e); }
}
async function savePost() {
  if (!postForm.content.trim()) return showToast('正文不能为空');
  postSaving.value = true;
  try {
    await request(`/admin/posts/${postEdit.value.id}`, { method: 'PATCH', body: { ...postForm, title: postForm.title.trim(), content: postForm.content.trim(), reason: postForm.reason.trim() } });
    showToast('已保存'); postEditVisible.value = false; loadPosts(); loadStats();
  } catch {} finally { postSaving.value = false; }
}
function deletePost(p) {
  askReason('删除帖子（进回收站）', async (reason) => {
    try {
      await request(`/admin/posts/${p.id}`, { method: 'DELETE', body: { reason } });
      showToast('已移入回收站，7天内可恢复'); loadPosts(); loadStats();
    } catch {}
  });
}

// ---- 回收站 ----
async function restorePost(p) {
  try {
    await request(`/admin/posts/${p.id}/restore`, { method: 'POST', body: { reason: '回收站恢复' } });
    showToast('已恢复展示'); loadRecycle(); loadStats();
  } catch {}
}
async function purgePost(p) {
  try { await showConfirmDialog({ title: '彻底删除', message: `确认彻底删除帖子 #${p.id}？评论、评分、点赞等关联将一并清除，不可恢复。` }); } catch { return; }
  try {
    await request(`/admin/posts/${p.id}/purge`, { method: 'DELETE', body: { reason: '管理员彻底删除' } });
    showToast('已彻底删除'); loadRecycle(); loadStats();
  } catch {}
}

// ---- 动物档案 ----
const animalFormVisible = ref(false);
const animalSaving = ref(false);
const animalForm = reactive({ id: null, primary_name: '', category: 1, custom_species: '', cover_url: '', location_id: '', lifecycle: 1, dominant_temper: 6, current_health: 6, is_neutered: false, sensitive_level: false, creator_id: '', reason: '' });
async function openAnimalForm(a) {
  if (a) {
    try {
      const d = await request(`/admin/animals/${a.id}`, { silent: true });
      Object.assign(animalForm, {
        id: d.id, primary_name: d.primary_name, category: d.category, custom_species: d.custom_species || '',
        cover_url: d.cover_url || '', location_id: d.location_id ? String(d.location_id) : '',
        lifecycle: d.lifecycle, dominant_temper: d.dominant_temper, current_health: d.current_health,
        is_neutered: !!d.is_neutered, sensitive_level: !!d.sensitive_level, creator_id: '', reason: '',
      });
    } catch (e) { guard(e); return; }
  } else {
    Object.assign(animalForm, { id: null, primary_name: '', category: 1, custom_species: '', cover_url: '', location_id: '', lifecycle: 1, dominant_temper: 6, current_health: 6, is_neutered: false, sensitive_level: false, creator_id: '', reason: '' });
  }
  animalFormVisible.value = true;
}
async function saveAnimal() {
  if (!animalForm.primary_name.trim()) return showToast('请填写档案名称');
  animalSaving.value = true;
  try {
    const body = {
      primary_name: animalForm.primary_name.trim(), category: animalForm.category,
      custom_species: animalForm.custom_species.trim(), cover_url: animalForm.cover_url.trim(),
      location_id: Number(animalForm.location_id) || 0, lifecycle: animalForm.lifecycle,
      dominant_temper: animalForm.dominant_temper, current_health: animalForm.current_health,
      is_neutered: animalForm.is_neutered, sensitive_level: animalForm.sensitive_level, reason: animalForm.reason.trim(),
    };
    if (animalForm.id) await request(`/admin/animals/${animalForm.id}`, { method: 'PATCH', body });
    else await request('/admin/animals', { method: 'POST', body: { ...body, creator_id: Number(animalForm.creator_id) || 0 } });
    showToast('已保存'); animalFormVisible.value = false; loadAnimals(); loadStats();
  } catch {} finally { animalSaving.value = false; }
}
function deleteAnimal(a) {
  askReason('下架档案', async (reason) => {
    try {
      await request(`/admin/animals/${a.id}`, { method: 'DELETE', body: { reason } });
      showToast('已下架'); loadAnimals(); loadStats();
    } catch {}
  });
}
async function restoreAnimal(a) {
  try {
    await request(`/admin/animals/${a.id}`, { method: 'PATCH', body: { status: 1, reason: '恢复上架' } });
    showToast('已恢复'); loadAnimals(); loadStats();
  } catch {}
}

// ---- 评论管理 ----
function deleteComment(c) {
  askReason('删除评论', async (reason) => {
    try {
      await request(`/admin/comments/${c.id}`, { method: 'DELETE', body: { reason } });
      showToast('已删除'); loadComments();
    } catch {}
  });
}

// ---- 勋章管理 ----
const badgeFormVisible = ref(false);
const badgeSaving = ref(false);
const metricPickerVisible = ref(false);
const badgeForm = reactive({ id: null, key: '', name: '', desc: '', icon: 'medal-o', icon_url: '', category: '', metric: 'record_count', threshold: '1', sort: '0' });
const metricColumns = computed(() => Object.entries(badgeMetrics.value).map(([value, text]) => ({ text, value })));
function openBadgeForm(b) {
  Object.assign(badgeForm, b
    ? { id: b.id, key: b.key, name: b.name, desc: b.desc, icon: b.icon, icon_url: b.icon_url || '', category: b.category, metric: b.metric, threshold: String(b.threshold), sort: String(b.sort) }
    : { id: null, key: '', name: '', desc: '', icon: 'medal-o', icon_url: '', category: '', metric: 'record_count', threshold: '1', sort: String(adminBadges.value.length + 1) });
  badgeFormVisible.value = true;
}
function onMetricConfirm({ selectedOptions }) {
  badgeForm.metric = selectedOptions[0].value;
  metricPickerVisible.value = false;
}
async function saveBadge() {
  if (!badgeForm.name.trim()) return showToast('请填写勋章名称');
  if (!badgeForm.id && !/^[a-z0-9_]+$/.test(badgeForm.key.trim())) return showToast('标识仅限小写字母/数字/下划线');
  if (!Number(badgeForm.threshold)) return showToast('请填写解锁阈值');
  badgeSaving.value = true;
  try {
    const body = {
      name: badgeForm.name.trim(), desc: badgeForm.desc.trim(), icon: badgeForm.icon.trim() || 'medal-o',
      icon_url: badgeForm.icon_url.trim(),
      category: badgeForm.category.trim() || '其他', metric: badgeForm.metric,
      threshold: Number(badgeForm.threshold), sort: Number(badgeForm.sort) || 0,
    };
    if (badgeForm.id) await request(`/admin/badges/${badgeForm.id}`, { method: 'PATCH', body });
    else await request('/admin/badges', { method: 'POST', body: { ...body, key: badgeForm.key.trim() } });
    showToast('已保存'); badgeFormVisible.value = false; loadBadges();
  } catch {} finally { badgeSaving.value = false; }
}
async function toggleBadge(b) {
  try { await request(`/admin/badges/${b.id}`, { method: 'PATCH', body: { status: b.status ? 0 : 1 } }); loadBadges(); } catch {}
}
async function deleteBadge(b) {
  try { await showConfirmDialog({ title: '删除勋章', message: `确认删除「${b.name}」？佩戴该勋章的用户将自动卸下。` }); } catch { return; }
  try { await request(`/admin/badges/${b.id}`, { method: 'DELETE' }); showToast('已删除'); loadBadges(); } catch {}
}

// ---- 用户关注 / 粉丝管理 ----
const relVisible = ref(false);
const relUser = ref(null);
const relTab = ref('following');
const relTargetId = ref('');
const relations = reactive({ following: [], followers: [], animals: [] });
async function openUserRelations(u) {
  relUser.value = u; relTab.value = 'following'; relTargetId.value = '';
  relVisible.value = true;
  await loadRelations();
}
async function loadRelations() {
  try {
    const d = await request(`/admin/users/${relUser.value.id}/follows`, { silent: true });
    Object.assign(relations, d);
  } catch (e) { guard(e); }
}
async function addFollow() {
  const tid = Number(relTargetId.value);
  if (!tid) return showToast('请输入目标用户 ID');
  try {
    await request(`/admin/users/${relUser.value.id}/follows`, { method: 'POST', body: { target_id: tid } });
    showToast('已添加关注'); relTargetId.value = ''; loadRelations();
  } catch {}
}
async function removeFollow(u, direction) {
  try {
    await request(`/admin/users/${relUser.value.id}/follows?target_id=${u.id}&direction=${direction}`, { method: 'DELETE' });
    showToast('已解除'); loadRelations();
  } catch {}
}

// ---- 新建账号 ----
const createUserVisible = ref(false);
const createUserForm = reactive({ nickname: '', phone: '', gender: 3, birth_date: '', signature: '' });
function openCreateUser() {
  Object.assign(createUserForm, { nickname: '', phone: '', gender: 3, birth_date: '', signature: '' });
  createUserVisible.value = true;
}
async function createUser() {
  const nick = createUserForm.nickname.trim();
  if (nick.length < 2 || nick.length > 20) return showToast('昵称须为2—20个字符');
  if (createUserForm.phone && !/^1\d{10}$/.test(createUserForm.phone.trim())) return showToast('手机号格式错误');
  try {
    await request('/admin/users', { method: 'POST', body: { ...createUserForm, nickname: nick, phone: createUserForm.phone.trim(), birth_date: createUserForm.birth_date.trim(), signature: createUserForm.signature.trim() } });
    showToast('账号已创建'); loadUsers(); loadStats();
  } catch {}
}

// ---- 合并 ----
const mergeVisible = ref(false);
const mergeForm = reactive({ dupId: null, mainId: '' });
function openMerge(rp) {
  mergeForm.dupId = rp.object_id;
  mergeForm.mainId = '';
  mergeVisible.value = true;
}
async function confirmMerge() {
  const mainId = Number(mergeForm.mainId);
  if (!mainId) return showToast('请输入主档案 ID');
  try {
    await request(`/admin/animals/${mergeForm.dupId}/merge`, { method: 'POST', body: { main_id: mainId } });
    showToast('合并完成'); loadReports(); loadStats();
  } catch {}
}

// ---- 机构维护 ----
const orgFormVisible = ref(false);
const orgForm = reactive({ id: null, name: '', city_code: '', phone: '', address: '', scope: '' });
function openOrgForm(o) {
  Object.assign(orgForm, o
    ? { id: o.id, name: o.name, city_code: o.city_id, phone: o.phone || '', address: o.address || '', scope: o.scope || '' }
    : { id: null, name: '', city_code: '', phone: '', address: '', scope: '' });
  orgFormVisible.value = true;
}
async function saveOrg() {
  if (!orgForm.name.trim()) return showToast('请填写机构名称');
  try {
    if (!orgForm.city_code || !String(orgForm.city_code).trim()) return showToast('请选择所在城市');
    if (orgForm.id) {
      // 审计 P2-13：编辑时允许改城市（city_code 按 adcode 校验）
      await request(`/admin/rescue-orgs/${orgForm.id}`, { method: 'PATCH', body: { name: orgForm.name.trim(), city_code: String(orgForm.city_code).trim(), phone: orgForm.phone.trim(), address: orgForm.address.trim(), scope: orgForm.scope.trim() } });
    } else {
      await request('/admin/rescue-orgs', { method: 'POST', body: { name: orgForm.name.trim(), city_code: String(orgForm.city_code).trim(), phone: orgForm.phone.trim(), address: orgForm.address.trim(), scope: orgForm.scope.trim() } });
    }
    showToast('已保存'); orgFormVisible.value = false; loadAdminOrgs();
  } catch {}
}
async function toggleOrgVerify(o) {
  try { await request(`/admin/rescue-orgs/${o.id}`, { method: 'PATCH', body: { verified: o.verified ? 0 : 1 } }); loadAdminOrgs(); } catch {}
}
async function toggleOrgStatus(o) {
  try { await request(`/admin/rescue-orgs/${o.id}`, { method: 'PATCH', body: { status: o.status ? 0 : 1 } }); loadAdminOrgs(); } catch {}
}
async function deleteOrg(o) {
  try { await showConfirmDialog({ title: '删除机构', message: `确认删除「${o.name}」？` }); } catch { return; }
  try { await request(`/admin/rescue-orgs/${o.id}`, { method: 'DELETE' }); showToast('已删除'); loadAdminOrgs(); } catch {}
}

// ---- 运营位维护 ----
const bannerFormVisible = ref(false);
const bannerForm = reactive({ id: null, slot: 1, title: '', image_url: '', link_type: 4, link_value: '', city_id: '', sort: '0', start_date: '', end_date: '' });
function dateStr(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function openBannerForm(b) {
  Object.assign(bannerForm, b
    ? { id: b.id, slot: b.slot, title: b.title, image_url: b.image_url || '', link_type: b.link_type, link_value: b.link_value || '', city_id: b.city_id ? String(b.city_id) : '', sort: String(b.sort), start_date: dateStr(b.start_at), end_date: dateStr(b.end_at) }
    : { id: null, slot: 1, title: '', image_url: '', link_type: 4, link_value: '', city_id: '', sort: '0', start_date: '', end_date: dateStr(Date.now() + 30 * 86400000) });
  bannerFormVisible.value = true;
}
function dayTs(s, endOfDay) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s.trim());
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0).getTime();
}
async function saveBanner() {
  if (!bannerForm.title.trim()) return showToast('请填写标题');
  if (!bannerForm.end_date.trim()) return showToast('请选择结束日期');
  const startAt = bannerForm.start_date.trim() ? dayTs(bannerForm.start_date, false) : Date.now();
  const endAt = dayTs(bannerForm.end_date, true);
  if (isNaN(startAt) || isNaN(endAt)) return showToast('日期格式应为 YYYY-MM-DD');
  if (endAt <= startAt) return showToast('结束日期须晚于开始日期');
  bannerSaving.value = true;
  const body = {
    slot: bannerForm.slot, title: bannerForm.title.trim(), image_url: bannerForm.image_url.trim(),
    link_type: bannerForm.link_type, link_value: bannerForm.link_value.trim(),
    city_id: Number(bannerForm.city_id) || 0, sort: Number(bannerForm.sort) || 0,
    start_at: startAt, end_at: endAt,
  };
  try {
    if (bannerForm.id) await request(`/admin/banners/${bannerForm.id}`, { method: 'PATCH', body });
    else await request('/admin/banners', { method: 'POST', body });
    showToast('已保存'); bannerFormVisible.value = false; loadAdminBanners();
  } catch {} finally { bannerSaving.value = false; }
}
async function toggleBanner(b) {
  try { await request(`/admin/banners/${b.id}`, { method: 'PATCH', body: { status: b.status ? 0 : 1 } }); loadAdminBanners(); } catch {}
}
async function deleteBanner(b) {
  try { await showConfirmDialog({ title: '删除运营位', message: `确认删除「${b.title}」？` }); } catch { return; }
  try { await request(`/admin/banners/${b.id}`, { method: 'DELETE' }); showToast('已删除'); loadAdminBanners(); } catch {}
}

// ---- 位置 ----
const locPending = ref(false); // 审计 P2-14：位置审核操作锁
function reviewLocation(l, action) {
  const run = async (reason) => {
    if (locPending.value) return;
    locPending.value = true;
    try {
      await request(`/admin/locations/${l.id}/review`, { method: 'POST', body: { action, reason } });
      showToast('已审核'); loadLocations();
    } catch {} finally { locPending.value = false; }
  };
  if (action === 1) return run(null);
  askReason('驳回位置', run);
}

// ---- 工具 ----
function fmtTime(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function fmtDate(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// 最近在线：5 分钟内有鉴权活动视为在线，否则相对时间
function isOnline(ts) { return !!ts && Date.now() - ts < 5 * 60_000; }
function activeLabel(ts) {
  if (!ts) return '暂无记录';
  const diff = Date.now() - ts;
  if (diff < 5 * 60_000) return '在线';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}分钟前`;
  if (diff < 86400_000) return `${Math.floor(diff / 3600_000)}小时前`;
  if (diff < 7 * 86400_000) return `${Math.floor(diff / 86400_000)}天前`;
  return fmtTime(ts);
}

// ---- 修改口令（审计 P0-1 / P2-14）----
const pwVisible = ref(false);
const pwForced = ref(false);
const pwForm = reactive({ old_password: '', new_password: '', confirm: '' });
const pwSaving = ref(false);
function openPwChange(forced = false) {
  pwForced.value = forced;
  pwForm.old_password = ''; pwForm.new_password = ''; pwForm.confirm = '';
  pwVisible.value = true;
}
async function submitPwChange() {
  if (!pwForm.old_password) { showToast('请输入原口令'); return false; }
  if (pwForm.new_password.length < 8) { showToast('新口令至少8位'); return false; }
  if (!/[a-zA-Z]/.test(pwForm.new_password) || !/\d/.test(pwForm.new_password)) { showToast('新口令须同时包含字母与数字'); return false; }
  if (pwForm.new_password !== pwForm.confirm) { showToast('两次输入的新口令不一致'); return false; }
  pwSaving.value = true;
  try {
    await request('/admin/password', { method: 'POST', body: { old_password: pwForm.old_password, new_password: pwForm.new_password } });
    showToast('口令已修改');
    if (admin.value) admin.value.must_change_pw = 0;
    return true;
  } catch { return false; } finally { pwSaving.value = false; }
}
async function onPwBeforeClose(action) {
  if (action !== 'confirm') return !pwForced.value; // 强制改密时不可取消
  return submitPwChange();
}

onMounted(async () => {
  const token = localStorage.getItem('wn_admin_token');
  if (!token) return;
  try {
    admin.value = await request('/admin/me', { silent: true });
    loadStats(); loadCities();
    runTab(); // 恢复 URL 中的 tab（审计 P1-7）
    if (admin.value.must_change_pw) openPwChange(true);
  } catch { localStorage.removeItem('wn_admin_token'); }
});
</script>

<style scoped>
/* ===== 设计令牌：深色导航 + 浅灰蓝内容区 + 科技绿高亮 ===== */
.admin-page {
  --ad-bg: #F4F7F9;
  --ad-card: #FFFFFF;
  --ad-border: #E6EBF0;
  --ad-text: #1F2937;
  --ad-sub: #7C8794;
  --ad-accent: #16A34A;
  --ad-accent-bright: #4ADE80;
  --ad-accent-soft: #E8F7EE;
  --ad-danger: #DC2626;
  --ad-danger-soft: #FDECEC;
  --ad-warn: #D97706;
  --ad-warn-soft: #FEF3E2;
  --ad-side: #0F172A;
  --ad-side-2: #1E293B;
  --ad-radius: 8px;
  --ad-mono: 'SF Mono', 'Cascadia Code', 'JetBrains Mono', Consolas, 'Roboto Mono', monospace;
  min-height: 100vh; background: var(--ad-bg); color: var(--ad-text);
}
.mono { font-family: var(--ad-mono); font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
.pager { display: flex; align-items: center; justify-content: center; gap: 14px; padding: 16px 0 4px; font-size: 13px; color: var(--ad-sub); }

/* ===== 登录 ===== */
.login-wrap { display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; background: radial-gradient(1200px 600px at 50% -10%, #1E293B 0%, #0F172A 60%); }
.login-card { width: 100%; max-width: 380px; padding: 36px 28px 28px; background: rgba(30, 41, 59, 0.72); border: 1px solid rgba(74, 222, 128, 0.22); border-radius: 14px; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.03) inset; backdrop-filter: blur(8px); }
.login-logo { font-size: 34px; text-align: center; }
.login-title { font-size: 22px; font-weight: 700; text-align: center; color: #F1F5F9; margin-top: 8px; }
.login-sub { font-size: 11px; letter-spacing: 0.22em; text-align: center; color: var(--ad-accent-bright); margin: 6px 0 24px; font-family: var(--ad-mono); }
.lg-field { background: rgba(15, 23, 42, 0.6); border-radius: 8px; margin-bottom: 12px; }
.lg-field :deep(.van-field__label) { color: #94A3B8; }
.lg-field :deep(.van-field__control) { color: #F1F5F9; }
.lg-field :deep(.van-field__control::placeholder) { color: #475569; }
.lg-btn { margin-top: 8px; border-radius: 8px; font-weight: 600; letter-spacing: 0.3em; background: linear-gradient(135deg, #16A34A, #22C55E); border: none; box-shadow: 0 6px 18px rgba(34, 197, 94, 0.35); }

/* ===== 侧边栏 ===== */
.sidebar { position: fixed; top: 0; left: 0; bottom: 0; width: 232px; z-index: 100; display: flex; flex-direction: column; background: linear-gradient(180deg, #0F172A 0%, #111C33 100%); border-right: 1px solid rgba(74, 222, 128, 0.14); }
.brand { display: flex; align-items: center; gap: 10px; padding: 20px 18px 16px; border-bottom: 1px solid rgba(148, 163, 184, 0.12); }
.brand-logo { font-size: 26px; width: 42px; height: 42px; display: flex; align-items: center; justify-content: center; background: rgba(74, 222, 128, 0.12); border: 1px solid rgba(74, 222, 128, 0.3); border-radius: 10px; box-shadow: 0 0 16px rgba(74, 222, 128, 0.18); }
.brand-name { font-size: 15px; font-weight: 700; color: #F1F5F9; }
.brand-sub { font-size: 10px; letter-spacing: 0.3em; color: var(--ad-accent-bright); font-family: var(--ad-mono); margin-top: 2px; }
.brand-close { display: none; margin-left: auto; color: #94A3B8; font-size: 18px; cursor: pointer; }
.nav { flex: 1; overflow-y: auto; padding: 10px 12px; }
.nav-group { margin-bottom: 14px; }
.nav-group-label { font-size: 10px; letter-spacing: 0.14em; color: #5B6B82; padding: 6px 10px 4px; }
.nav-item { position: relative; display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 8px; color: #A7B4C6; font-size: 13.5px; cursor: pointer; transition: background 0.15s, color 0.15s; margin-bottom: 2px; }
.nav-item:hover { background: rgba(148, 163, 184, 0.08); color: #E2E8F0; }
.nav-item.active { background: linear-gradient(90deg, rgba(74, 222, 128, 0.16), rgba(74, 222, 128, 0.05)); color: #FFFFFF; font-weight: 600; box-shadow: 0 0 14px rgba(74, 222, 128, 0.1) inset; }
.nav-item.active::before { content: ''; position: absolute; left: -12px; top: 6px; bottom: 6px; width: 3px; border-radius: 2px; background: var(--ad-accent-bright); box-shadow: 0 0 8px rgba(74, 222, 128, 0.8); }
.nav-icon { font-size: 17px; }
.nav-text { flex: 1; }
.nav-badge { min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: var(--ad-danger); color: #fff; font-size: 11px; display: flex; align-items: center; justify-content: center; font-family: var(--ad-mono); box-shadow: 0 0 8px rgba(220, 38, 38, 0.5); }
.sidebar-foot { padding: 12px 18px; font-size: 10px; color: #475569; border-top: 1px solid rgba(148, 163, 184, 0.1); font-family: var(--ad-mono); }
.nav-mask { display: none; }

/* ===== 主区 / Header ===== */
.main { margin-left: 232px; min-height: 100vh; display: flex; flex-direction: column; }
.header { position: sticky; top: 0; z-index: 50; height: 58px; display: flex; align-items: center; justify-content: space-between; padding: 0 22px; background: rgba(255, 255, 255, 0.86); backdrop-filter: blur(10px); border-bottom: 1px solid var(--ad-border); }
.header-left { display: flex; align-items: center; gap: 12px; }
.hamburger { display: none; font-size: 20px; color: var(--ad-text); cursor: pointer; }
.crumb { font-size: 13px; color: var(--ad-sub); }
.crumb b { color: var(--ad-text); font-weight: 600; }
.crumb-sep { margin: 0 8px; color: #C3CCD6; }
.admin-chip { display: flex; align-items: center; gap: 9px; cursor: pointer; padding: 5px 10px; border-radius: 8px; transition: background 0.15s; }
.admin-chip:hover { background: #EEF2F6; }
.admin-avatar { width: 32px; height: 32px; border-radius: 8px; background: linear-gradient(135deg, #16A34A, #4ADE80); color: #fff; font-size: 14px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
.admin-meta { display: flex; flex-direction: column; line-height: 1.25; }
.admin-name { font-size: 13px; font-weight: 600; }
.admin-role { font-size: 11px; color: var(--ad-sub); }
.admin-caret { font-size: 12px; color: var(--ad-sub); }
.admin-menu { padding: 4px; min-width: 130px; }
.am-item { display: flex; align-items: center; gap: 8px; padding: 9px 12px; font-size: 13px; color: #E2E8F0; border-radius: 6px; cursor: pointer; }
.am-item:hover { background: rgba(148, 163, 184, 0.15); }

.content { flex: 1; padding: 20px 22px 40px; max-width: 1280px; width: 100%; margin: 0 auto; }

/* ===== 模块头 ===== */
.page-head { margin-bottom: 16px; }
.ph-title { font-size: 22px; font-weight: 700; display: flex; align-items: baseline; gap: 10px; }
.ph-en { font-size: 11px; letter-spacing: 0.18em; color: #A6B1BD; font-family: var(--ad-mono); font-weight: 500; }
.ph-sub { font-size: 13px; color: var(--ad-sub); margin-top: 4px; }
.ph-stats { display: flex; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
.mini-stat { background: var(--ad-card); border: 1px solid var(--ad-border); border-radius: var(--ad-radius); padding: 10px 18px; display: flex; flex-direction: column; gap: 2px; min-width: 110px; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04); }
.ms-num { font-size: 20px; font-weight: 700; }
.ms-num.accent { color: var(--ad-accent); }
.ms-num.danger { color: var(--ad-danger); }
.ms-lbl { font-size: 11px; color: var(--ad-sub); }

/* ===== 概览卡片 ===== */
.stat-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
.stat-card { position: relative; background: var(--ad-card); border: 1px solid var(--ad-border); border-radius: 10px; padding: 20px 18px; cursor: pointer; overflow: hidden; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.05); transition: transform 0.15s, box-shadow 0.15s; }
.stat-card:hover { transform: translateY(-2px); box-shadow: 0 8px 22px rgba(15, 23, 42, 0.09); }
.stat-card .num { font-size: 30px; font-weight: 700; }
.stat-card .num.warn { color: var(--ad-danger); }
.stat-card .lbl { font-size: 12px; color: var(--ad-sub); margin-top: 6px; }
.sc-icon { position: absolute; right: 14px; top: 14px; font-size: 26px; color: #DDE5EC; }
.today-strip { margin-top: 14px; background: var(--ad-card); border: 1px solid var(--ad-border); border-radius: 10px; padding: 14px 18px; display: flex; align-items: center; gap: 18px; font-size: 13px; color: var(--ad-sub); }
.today-strip b { font-size: 16px; margin-left: 4px; }
.today-strip .accent { color: var(--ad-accent); }
.ts-divider { width: 1px; height: 18px; background: var(--ad-border); }

/* ===== Toolbar / 筛选 ===== */
.toolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
.tb-search { flex: 1; min-width: 220px; padding: 0; background: var(--ad-card); border: 1px solid var(--ad-border); border-radius: var(--ad-radius); }
.tb-search :deep(.van-search__content) { background: transparent; }
.tb-right { display: flex; align-items: center; gap: 10px; margin-left: auto; }
.tb-filter { border-radius: 6px; }
.filter-pop { padding: 12px 16px; }
.filter-row { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
.filter-chip { font-size: 12px; padding: 5px 14px; border-radius: 6px; background: var(--ad-card); border: 1px solid var(--ad-border); color: var(--ad-sub); cursor: pointer; transition: all 0.15s; }
.filter-chip.on { background: var(--ad-accent); border-color: var(--ad-accent); color: #fff; font-weight: 600; }
.list-meta { font-size: 12px; color: var(--ad-sub); margin-bottom: 10px; }
.list-meta b { color: var(--ad-text); }
.notice-bar { display: flex; align-items: flex-start; gap: 8px; background: var(--ad-accent-soft); border: 1px solid #CBEAD6; color: #166534; font-size: 12.5px; line-height: 1.6; border-radius: var(--ad-radius); padding: 10px 14px; margin-bottom: 12px; }

/* ===== 内容卡片 ===== */
.a-card { background: var(--ad-card); border: 1px solid var(--ad-border); border-radius: 10px; padding: 14px 16px; margin-bottom: 12px; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04); }
.a-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.tag { display: inline-flex; align-items: center; font-size: 11px; color: #475569; background: #EEF2F6; border-radius: 4px; padding: 2px 7px; }
.tag.hot { background: var(--ad-danger-soft); color: var(--ad-danger); }
.tag.warn { background: var(--ad-warn-soft); color: var(--ad-warn); }
.tag.ok { background: var(--ad-accent-soft); color: var(--ad-accent); }
.a-meta { font-size: 12px; color: var(--ad-sub); line-height: 1.7; }
.a-title { font-size: 14.5px; font-weight: 600; margin-bottom: 6px; }
.a-content { font-size: 13px; line-height: 1.65; color: var(--ad-text); background: #F6F8FA; border-radius: 6px; padding: 9px 12px; margin-bottom: 8px; word-break: break-word; }
.a-media { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.a-media img { width: 68px; height: 68px; object-fit: cover; border-radius: 6px; border: 1px solid var(--ad-border); }
.a-actions { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.a-actions :deep(.van-button) { border-radius: 6px; }
.a-result { margin-top: 10px; font-size: 12px; color: #166534; background: var(--ad-accent-soft); border-radius: 6px; padding: 7px 12px; }
.empty { text-align: center; color: var(--ad-sub); padding: 52px 0; font-size: 13px; }

/* 实体行卡片（档案/勋章/机构/运营位） */
.entity-line { display: flex; align-items: center; gap: 12px; }
.entity-cover { width: 46px; height: 46px; border-radius: 8px; object-fit: cover; font-size: 18px; flex-shrink: 0; }
.entity-info { flex: 1; min-width: 0; }
.entity-name { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 3px; }
.entity-ops { display: flex; gap: 8px; flex-shrink: 0; align-items: center; }
.entity-ops :deep(.van-button) { border-radius: 6px; }
.badge-img { width: 42px; height: 42px; border-radius: 8px; object-fit: cover; flex-shrink: 0; border: 1px solid var(--ad-border); }
.badge-icon-box { width: 42px; height: 42px; border-radius: 8px; background: var(--ad-accent-soft); color: var(--ad-accent); display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.banner-thumb { width: 84px; height: 42px; border-radius: 6px; object-fit: cover; flex-shrink: 0; border: 1px solid var(--ad-border); }
.banner-ph { display: flex; align-items: center; justify-content: center; background: #F1F5F9; color: #B6C2CF; font-size: 18px; }

/* ===== 用户表格 ===== */
.u-table { background: var(--ad-card); border: 1px solid var(--ad-border); border-radius: 10px; overflow: hidden; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04); }
.u-thead, .u-row { display: grid; grid-template-columns: minmax(160px, 1.5fr) minmax(96px, 0.9fr) minmax(104px, 0.95fr) minmax(88px, 0.85fr) minmax(88px, 0.85fr) minmax(88px, 0.85fr) 76px minmax(140px, auto); gap: 10px; align-items: center; padding: 11px 16px; }
.u-thead { background: #F8FAFC; border-bottom: 1px solid var(--ad-border); font-size: 11px; color: var(--ad-sub); letter-spacing: 0.04em; }
.u-row { border-bottom: 1px solid #F0F3F6; font-size: 13px; transition: background 0.12s; }
.u-row:last-child { border-bottom: none; }
.u-row:hover { background: #FAFCFD; }
.c-user { display: flex; align-items: center; gap: 9px; min-width: 0; }
.u-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.u-dot.ok { background: #22C55E; box-shadow: 0 0 6px rgba(34, 197, 94, 0.6); }
.u-dot.warn { background: #F59E0B; box-shadow: 0 0 6px rgba(245, 158, 11, 0.5); }
.u-dot.bad { background: #EF4444; box-shadow: 0 0 6px rgba(239, 68, 68, 0.6); }
.u-avatar { width: 36px; height: 36px; border-radius: 50%; object-fit: cover; font-size: 14px; flex-shrink: 0; }
.u-nick { font-weight: 600; display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.c-id, .c-phone, .c-date, .c-login, .c-active { color: #475569; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.c-active.online { color: var(--wn-primary, #1FA67A); font-weight: 600; }
.c-ops { display: flex; gap: 6px; justify-content: flex-end; }
.c-ops :deep(.van-button) { border-radius: 6px; }
.more-btn { padding: 0 8px; }
.more-menu { padding: 5px; min-width: 148px; }
.mm-item { display: flex; align-items: center; gap: 9px; padding: 9px 12px; font-size: 13px; color: var(--ad-text); border-radius: 6px; cursor: pointer; }
.mm-item:hover { background: #F1F5F9; }
.mm-item.danger { color: var(--ad-danger); }
.mm-item.danger:hover { background: var(--ad-danger-soft); }
.mm-item.accent { color: var(--ad-accent); }
.mm-divider { height: 1px; background: var(--ad-border); margin: 4px 8px; }

/* ===== 骨架屏 ===== */
.skeleton-list { display: flex; flex-direction: column; gap: 12px; }
.sk-card { background: var(--ad-card); border: 1px solid var(--ad-border); border-radius: 10px; padding: 16px; }
.sk-line { height: 12px; border-radius: 6px; margin-bottom: 10px; background: linear-gradient(90deg, #EDF1F5 25%, #F7FAFC 50%, #EDF1F5 75%); background-size: 200% 100%; animation: sk 1.3s ease infinite; }
.sk-line:last-child { margin-bottom: 0; }
.w40 { width: 40%; } .w60 { width: 60%; } .w70 { width: 70%; } .w90 { width: 90%; }
.sk-row { display: flex; gap: 12px; align-items: center; }
.sk-avatar { width: 38px; height: 38px; border-radius: 50%; flex-shrink: 0; background: linear-gradient(90deg, #EDF1F5 25%, #F7FAFC 50%, #EDF1F5 75%); background-size: 200% 100%; animation: sk 1.3s ease infinite; }
.sk-lines { flex: 1; }
@keyframes sk { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

/* ===== 弹窗面板 ===== */
.ud-panel { display: flex; flex-direction: column; max-height: 88vh; }
.ud-head { display: flex; align-items: center; justify-content: space-between; padding: 15px 18px; font-size: 15px; font-weight: 600; border-bottom: 1px solid var(--ad-border); }
.ud-head .van-icon { font-size: 18px; color: var(--ad-sub); cursor: pointer; }
.ud-body { overflow-y: auto; padding-bottom: 14px; }
.ud-sec { font-size: 12px; font-weight: 600; color: var(--ad-accent); padding: 14px 18px 6px; letter-spacing: 0.03em; }
.ud-ro { font-size: 12px; color: var(--ad-sub); line-height: 1.9; padding: 0 18px; word-break: break-all; }
.ud-switches :deep(.van-cell) { padding: 8px 18px; font-size: 13px; }
.ud-save { padding: 16px 18px 4px; }
.ud-save :deep(.van-button) { border-radius: 8px; }
.field-tip { font-size: 11.5px; color: var(--ad-sub); line-height: 1.6; padding: 2px 18px 8px; }
.merge-tip { font-size: 12px; color: var(--ad-sub); padding: 12px 16px 4px; line-height: 1.6; }

/* 头像编辑 / 图片上传 */
.avatar-edit { display: flex; align-items: center; gap: 10px; }
.ae-img { width: 48px; height: 48px; border-radius: 50%; object-fit: cover; font-size: 18px; flex-shrink: 0; }
.img-upload { display: flex; align-items: center; gap: 12px; }
.iu-preview { width: 120px; height: 56px; border-radius: 6px; object-fit: cover; border: 1px solid var(--ad-border); flex-shrink: 0; }
.iu-square { width: 56px; height: 56px; }
.iu-ph { display: flex; align-items: center; justify-content: center; background: #F1F5F9; color: #B6C2CF; }
.iu-btns { display: flex; flex-direction: column; gap: 6px; }

/* 城市选择面板 */
.city-panel { display: flex; flex-direction: column; height: 100%; }
.city-list { flex: 1; overflow-y: auto; padding: 4px 0 16px; }
.city-item { display: flex; align-items: center; justify-content: space-between; padding: 11px 18px; font-size: 14px; cursor: pointer; border-bottom: 1px solid #F4F7F9; }
.city-item:hover { background: #F8FAFC; }
.city-item.on { color: var(--ad-accent); font-weight: 600; background: var(--ad-accent-soft); }
.city-code { font-size: 11px; color: var(--ad-sub); }
.picker-clear { text-align: center; padding: 12px; font-size: 13px; color: var(--ad-danger); cursor: pointer; border-top: 1px solid var(--ad-border); }

/* 关注/粉丝行 */
.rel-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 18px; border-bottom: 1px solid #F4F7F9; }
.rel-name { font-size: 14px; display: flex; align-items: center; gap: 6px; min-width: 0; }
.log-line { display: flex; align-items: center; gap: 8px; font-size: 13px; margin-bottom: 4px; }
.log-card { padding: 12px 16px; }

/* ===== 移动端适配：抽屉导航 + 卡片堆叠 ===== */
@media (max-width: 900px) {
  .sidebar { transform: translateX(-100%); transition: transform 0.22s ease; width: 250px; box-shadow: 8px 0 30px rgba(0, 0, 0, 0.3); }
  .sidebar.open { transform: translateX(0); }
  .brand-close { display: block; }
  .nav-mask { display: block; position: fixed; inset: 0; z-index: 90; background: rgba(15, 23, 42, 0.5); backdrop-filter: blur(2px); }
  .main { margin-left: 0; }
  .hamburger { display: block; }
  .header { padding: 0 14px; }
  .admin-meta { display: none; }
  .content { padding: 14px 12px 32px; }
  .ph-title { font-size: 19px; }
  .stat-grid { grid-template-columns: 1fr 1fr; gap: 10px; }
  .stat-card .num { font-size: 24px; }
  .toolbar { gap: 8px; }
  .tb-search { min-width: 100%; order: 2; }
  .tb-right { order: 1; width: 100%; justify-content: space-between; }
  /* 用户表格 → 堆叠卡片 */
  .u-thead { display: none; }
  .u-table { background: transparent; border: none; box-shadow: none; overflow: visible; display: flex; flex-direction: column; gap: 10px; }
  .u-row { display: flex; flex-wrap: wrap; gap: 6px 12px; background: var(--ad-card); border: 1px solid var(--ad-border); border-radius: 10px; padding: 12px 14px; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04); }
  .c-user { width: 100%; }
  .c-id, .c-phone, .c-date, .c-login, .c-active { font-size: 12px; }
  .c-id::before { content: 'ID '; color: var(--ad-sub); }
  .c-phone::before { content: '手机 '; color: var(--ad-sub); }
  .c-date::before { content: '注册 '; color: var(--ad-sub); }
  .c-login::before { content: '登录 '; color: var(--ad-sub); }
  .c-active::before { content: '在线 '; color: var(--ad-sub); }
  .c-status { margin-left: auto; }
  .c-ops { width: 100%; justify-content: flex-start; margin-top: 4px; }
  .entity-line { flex-wrap: wrap; }
  .entity-ops { width: 100%; justify-content: flex-end; margin-top: 6px; }
  .ph-stats { gap: 8px; }
  .mini-stat { flex: 1; min-width: 0; padding: 8px 12px; }
}
</style>
