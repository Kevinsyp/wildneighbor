<template>
  <!-- 无障碍（审计 P2-4）：可点击卡片语义化为 button，支持键盘回车 -->
  <div class="post-card" :class="{ 'text-only': !post.cover }" role="button" tabindex="0" :aria-label="`查看帖子：${post.title || post.content?.slice(0, 20) || '无标题'}`"
    @click="$router.push(`/post/${post.id}`)" @keydown.enter="$router.push(`/post/${post.id}`)">
    <template v-if="post.cover">
      <div class="cover-wrap" :style="{ aspectRatio: '4/3' }">
        <img class="cover" :src="post.cover" loading="lazy" :alt="post.title || '帖子图片'" />
        <!-- 视频帖角标（审计 P1-14） -->
        <van-icon v-if="post.has_video" name="play-circle-o" class="video-badge" />
      </div>
    </template>
    <div v-else class="no-cover" :class="{ 'video-ph': post.has_video }">
      <van-icon v-if="post.has_video" name="video-o" size="26" color="#8A8F82" />
      <span v-else>{{ post.content }}</span>
    </div>
    <div class="body">
      <p class="title">{{ post.title }}</p>
      <div v-if="post.animal" class="animal-chip" role="button" tabindex="0" :aria-label="`查看档案：${post.animal.primary_name}`"
        @click.stop="$router.push(`/animal/${post.animal.id}`)" @keydown.enter.stop="$router.push(`/animal/${post.animal.id}`)">
        <img :src="post.animal.cover_url" :alt="post.animal.primary_name" />{{ post.animal.primary_name }}
      </div>
      <div v-if="post.location_name" class="loc" :title="post.location_name">
        <van-icon name="location-o" size="12" /><span class="loc-text">{{ post.location_name }}</span>
      </div>
      <div class="meta">
        <div class="author">
          <img v-if="post.author?.avatar_url" :src="post.author.avatar_url" :alt="`${post.author?.nickname}的头像`" />
          <span v-else class="avatar-fallback" style="width:16px;height:16px;font-size:9px;">{{ (post.author?.nickname || '?')[0] }}</span>
          <span>{{ post.author?.nickname }}</span>
        </div>
        <div class="counts">
          <span class="cnt-item" :aria-label="`${post.like_count} 个赞`"><van-icon name="like-o" size="12" />{{ post.like_count }}</span>
          <span class="cnt-item" :aria-label="`${post.comment_count} 条评论`"><van-icon name="chat-o" size="12" />{{ post.comment_count }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
defineProps({ post: { type: Object, required: true } });
</script>

<style scoped>
/* 设计稿统一帖子卡视觉：tag 绿实底白字小胶囊；纯文字卡浅灰底圆角、文字大号 */
.post-card .animal-chip {
  background: var(--wn-primary);
  color: #fff;
  border-radius: 999px;
  font-weight: 500;
}
.post-card .animal-chip img { border-radius: 50%; }
.post-card .no-cover {
  background: var(--wn-press);
  border-radius: var(--wn-radius);
  font-size: 16px;
  font-weight: 500;
  line-height: 1.6;
  min-height: 140px;
  align-items: flex-start;
  padding: 14px 12px;
}
.post-card .no-cover.video-ph { justify-content: center; align-items: center; }
.post-card .no-cover span { -webkit-line-clamp: 6; }
/* 纯文字卡（无封面）：整卡浅灰底圆角，无投影，与图卡在瀑布流中交替 */
.post-card.text-only { background: var(--wn-press); box-shadow: none; }
.post-card .cnt-item { display: inline-flex; align-items: center; gap: 3px; }
</style>
