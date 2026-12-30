# 少琪 · 日知（个人资讯台）

一个只给孔少琪自己看的每日资讯门户。数据来自现有的每日 04:30《AI与就业早间播客》任务和每天 21:00 的播客反馈归档任务，不新开定时任务。

## 页面功能

- 首页默认显示最新一期：当天日期、资讯数量、本期重点、全部资讯
- 每条资讯包含标题、发布时间、摘要、来源、原文链接、定制解读
- 按日期查看历史资讯，一天一期，不覆盖
- 关键词搜索全部历史资讯与反馈
- 按 AI / 中国就业 / 国际就业 / 本地玩乐筛选
- “我的反馈”页按日期阅读完整反馈 Markdown
- 首页“今日全部资讯”标题旁嵌入当天播客音频，支持播放/暂停、拖动进度、切换倍速；切换日期自动换当天音频

## 隐私说明

> 免费 GitHub Pages 只能公开托管。为了让内容不对外可见，站点内容（资讯 + 反馈 + 每日音频）全部用访问码做 **AES-256-GCM + PBKDF2** 加密后再写入 `site/data/meta.json` 和 `site/data/audio/*.enc`；没有访问码只能看到锁屏。

- 访问码保存在云端电脑本地 `38461350820548866/news_site_passcode.txt`，不提交到 GitHub
- 首次打开输入访问码，可勾选“记住这台设备”
- `robots.txt` 与 `noindex` 已禁止搜索引擎收录

## 自动同步

本地数据：

```text
data/daily/YYYY-MM-DD.json     # 每天一期，追加不覆盖（已 gitignore，不提交明文）
```

同步脚本：

```bash
python3 scripts/sync_site.py
```

脚本会：校验 JSON → **校验全部原文链接（遇到 404/死链直接中止发布）** → 读取反馈 Markdown → 查找当天 `AI与就业早间播客_YYYY-MM-DD.wav` 并压成 48k AAC、加密写入 `site/data/audio/YYYY-MM-DD.enc` → 加密生成 `site/data/meta.json` → commit/push → GitHub Actions 自动部署 Pages。

- 04:30 播客任务结束前写入当天 JSON，然后运行同步脚本
- 21:00 反馈归档任务更新反馈 Markdown 后运行同步脚本