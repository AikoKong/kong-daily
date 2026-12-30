#!/usr/bin/env python3
"""把每日资讯 JSON 和播客反馈 Markdown 加密打包进静态站点，并推送到 GitHub。

用法：
  python3 scripts/sync_site.py            # 生成并 push
  python3 scripts/sync_site.py --no-push  # 只生成，不 push（本地预览/测试）

数据约定：
  data/website/YYYY-MM-DD.json —— 网站主数据：每天至少 45 条，五大栏目（含斜道工具），每小时可增量补新
  data/daily/YYYY-MM-DD.json   —— 播客每日 3+3+3+2 数据（原任务保持不动，作为播客音频与补充内容挂到当天）
  ../../38461350820548866/孔少琪_播客反馈记录.md —— 每日反馈 Markdown
"""
from __future__ import annotations

import argparse
import base64
import concurrent.futures
import fcntl
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timezone, timedelta
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

BASE = Path(__file__).resolve().parent.parent
DAILY_DIR = BASE / "data" / "daily"
WEBSITE_DIR = BASE / "data" / "website"
SITE_DATA = BASE / "site" / "data"
DEFAULT_FEEDBACK = Path("/home/user/Doubao/chats/38461350820548866/孔少琪_播客反馈记录.md")
DEFAULT_PASSCODE = Path("/home/user/Doubao/chats/38461350820548866/news_site_passcode.txt")
CHAT_DIR = BASE.parent
AUDIO_OUT_DIR = SITE_DATA / "audio"
AUDIO_MANIFEST = BASE / "data" / "audio_manifest.json"
LINK_CACHE = BASE / "data" / "link_cache.json"
LINK_CACHE_TTL = 12 * 3600
SYNC_LOCK = BASE / "data" / ".sync.lock"
# 固定盐值：让旧日期的音频在后续每天重新生成 meta.json（随机新盐）后仍可解密。
AUDIO_SALT = b"kong-daily-audio-salt-v1"
AUDIO_BITRATE = "48k"
TZ_SH = timezone(timedelta(hours=8))
CATS = {"ai": "AI 科学技术", "china": "中国就业形势", "world": "国际就业形势", "local": "成都 / 宜宾本地玩乐"}
SITE_CATS = {
    "ai": "AI与科学技术",
    "research": "学术研究与科研、前沿技术",
    "china": "中国就业形势",
    "world": "海外就业形势",
    "hacks": "斜道工具",
}
SITE_MIN_ITEMS = 45
SITE_MIN_PER_CAT = {"ai": 10, "research": 10, "china": 10, "world": 10, "hacks": 5}
ITERATIONS = 210_000


def b64e(b: bytes) -> str:
    return base64.b64encode(b).decode("ascii")


def load_days() -> list[dict]:
    """读取播客任务每天生成的 3+3+3+2 原始数据（保持旧格式兼容）。"""
    days = []
    if not DAILY_DIR.exists():
        return days
    for p in sorted(DAILY_DIR.glob("*.json")):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except Exception as e:
            raise SystemExit(f"[错误] {p.name} 不是合法 JSON: {e}")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", d.get("date", "")):
            raise SystemExit(f"[错误] {p.name} 缺少合法 date")
        if d["date"] != p.stem:
            raise SystemExit(f"[错误] {p.name} 的 date={d['date']} 与文件名不一致")
        for key in ("weekday", "issue", "categories"):
            if key not in d:
                raise SystemExit(f"[错误] {d['date']} 缺少字段 {key}")
        seen = set()
        for cat in d["categories"]:
            k = cat.get("key")
            if k not in CATS:
                raise SystemExit(f"[错误] {d['date']} 出现未知分类 {k!r}")
            seen.add(k)
            for item in cat.get("items", []):
                title = (item.get("title") or "").strip()
                if not title:
                    raise SystemExit(f"[错误] {d['date']} / {k} 有新闻缺少 title")
                urls = item.get("urls") or []
                if not item.get("source_url") and urls:
                    item["source_url"] = urls[0]
                if not item.get("source_url"):
                    raise SystemExit(f"[错误] {d['date']} / {k}「{title[:24]}」缺少原文链接")
                if not item.get("source"):
                    item["source"] = "原文"
                if not item.get("summary"):
                    raise SystemExit(f"[错误] {d['date']} / {k}「{title[:24]}」缺少 summary")
                if item.get("source_url") and item["source_url"] not in urls:
                    urls.insert(0, item["source_url"])
        missing = set(CATS) - seen
        if missing:
            print(f"[提醒] 播客数据 {d['date']} 缺少分类: {sorted(missing)}", file=sys.stderr)
        days.append(d)
    days.sort(key=lambda x: x["date"], reverse=True)
    return days


def load_site_days() -> dict[str, dict]:
    """读取网站主数据（data/website/YYYY-MM-DD.json）：固定五类（含斜道工具），AI/科研/中国就业/海外就业各至少 10 条、斜道工具至少 5 条、总计至少 45 条。"""
    days: dict[str, dict] = {}
    if not WEBSITE_DIR.exists():
        return days
    for p in sorted(WEBSITE_DIR.glob("*.json")):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except Exception as e:
            raise SystemExit(f"[错误] {p.name} 不是合法 JSON: {e}")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", d.get("date", "")):
            raise SystemExit(f"[错误] {p.name} 缺少合法 date")
        if d["date"] != p.stem:
            raise SystemExit(f"[错误] {p.name} 的 date={d['date']} 与文件名不一致")
        for key in ("weekday", "issue", "categories"):
            if key not in d:
                raise SystemExit(f"[错误] {p.name} 缺少字段 {key}")
        if not isinstance(d.get("issue"), int) or d["issue"] < 1:
            raise SystemExit(f"[错误] {p.name} 的 issue 必须是正整数")
        total = 0
        primary_seen = set()
        title_seen = set()
        cat_seen = set()
        cat_counts = {k: 0 for k in SITE_CATS}
        research_tracks = {"transport": 0, "general": 0}
        for cat in d["categories"]:
            k = cat.get("key")
            if k not in SITE_CATS:
                raise SystemExit(f"[错误] {d['date']} / 网站数据出现未知分类 {k!r}")
            if k in cat_seen:
                raise SystemExit(f"[错误] {d['date']} 出现重复分类 {k!r}")
            cat_seen.add(k)
            cat["name"] = SITE_CATS[k]
            for item in cat.get("items", []):
                cat_counts[k] += 1
                if k == "research":
                    track = item.get("track")
                    if track not in ("transport", "general"):
                        raise SystemExit(f"[错误] {d['date']} / research 条目「{(item.get('title') or '')[:24]}」必须设置 track=transport 或 general")
                    research_tracks[track] += 1
                title = (item.get("title") or "").strip()
                urls = [u for u in (item.get("urls") or []) if isinstance(u, str) and u.startswith("http")]
                if not title:
                    raise SystemExit(f"[错误] {d['date']} / {k} 有资讯缺少 title")
                if not item.get("source_url") and urls:
                    item["source_url"] = urls[0]
                if not (item.get("source_url") or "").startswith("http"):
                    raise SystemExit(f"[错误] {d['date']} / {k}「{title[:24]}」缺少原文链接")
                if item["source_url"] not in urls:
                    urls.insert(0, item["source_url"])
                item["urls"] = urls
                if item.get("official_url") and not str(item["official_url"]).startswith("http"):
                    raise SystemExit(f"[错误] {d['date']} / {k}「{title[:24]}」official_url 不是 http 链接")
                if k == "hacks" and not (item.get("official_url") or "").startswith("http"):
                    raise SystemExit(f"[错误] {d['date']} / hacks「{title[:24]}」必须提供官方/GitHub 项目链接 official_url")
                for field in ("published_at", "source", "summary", "highlight", "why"):
                    if not (item.get(field) or "").strip():
                        raise SystemExit(f"[错误] {d['date']} / {k}「{title[:24]}」缺少 {field}")
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(item["published_at"])):
                    raise SystemExit(f"[错误] {d['date']} / {k}「{title[:24]}」published_at 必须是 YYYY-MM-DD")
                key_url = item["source_url"].split("#")[0].rstrip("/")
                key_title = re.sub(r"\s+", "", title).lower()
                if key_url in primary_seen:
                    raise SystemExit(f"[错误] {d['date']} 出现重复原文链接：{item['source_url']}")
                if key_title in title_seen:
                    raise SystemExit(f"[错误] {d['date']} 出现重复标题：{title[:28]}")
                primary_seen.add(key_url)
                title_seen.add(key_title)
                total += 1
        missing_cats = [k for k in SITE_CATS if k not in cat_seen]
        if missing_cats:
            raise SystemExit(f"[错误] {d['date']} 缺少分类: {missing_cats}")
        short_cats = {k: n for k, n in cat_counts.items() if n < SITE_MIN_PER_CAT[k]}
        if short_cats:
            req = "、".join(f"{k}≥{v}" for k, v in SITE_MIN_PER_CAT.items())
            raise SystemExit(f"[错误] {d['date']} 各分类最低条数要求（{req}），当前不足: {short_cats}")
        if research_tracks["transport"] < 5 or research_tracks["general"] < 5:
            raise SystemExit(f"[错误] {d['date']} research 必须交通运输与物流（transport）和综合前沿（general）各至少 5 条，当前: {research_tracks}")
        if total < SITE_MIN_ITEMS:
            raise SystemExit(f"[错误] {d['date']} 网站资讯只有 {total} 条，少于每天至少 {SITE_MIN_ITEMS} 条的要求")
        order = {k: i for i, k in enumerate(SITE_CATS)}
        d["categories"] = [c for c in sorted(d["categories"], key=lambda c: order.get(c["key"], 99)) if c.get("items")]
        d["format"] = "site-v1"
        days[d["date"]] = d
    return days


def build_days() -> list[dict]:
    """网站主数据优先；同一天的播客 3+3+3+2 原样挂到 podcast 字段；旧日期继续兼容。"""
    podcast = {d["date"]: d for d in load_days()}
    site = load_site_days()
    merged = []
    for date in sorted(set(podcast) | set(site), reverse=True):
        p = podcast.get(date)
        s = site.get(date)
        if s:
            day = dict(s)
            if p:
                day["podcast"] = {
                    "issue": p.get("issue"),
                    "title": p.get("title", ""),
                    "duration": p.get("duration", ""),
                    "categories": p.get("categories", []),
                }
                if p.get("duration"):
                    day["duration"] = p["duration"]
            merged.append(day)
        elif p:
            day = dict(p)
            day["format"] = "legacy-v1"
            day["legacy"] = True
            merged.append(day)
    if not merged:
        raise SystemExit(f"[错误] {DAILY_DIR} 和 {WEBSITE_DIR} 下都没有每日 JSON")
    return merged


def load_feedback(path: Path) -> list[dict]:
    if not path.exists():
        print(f"[提醒] 未找到反馈文件 {path}", file=sys.stderr)
        return []
    text = path.read_text(encoding="utf-8")
    pattern = re.compile(r"^##\s+(\d{4}-\d{2}-\d{2})\s*[｜|]\s*(.+?)\s*$", re.M)
    matches = list(pattern.finditer(text))
    entries = []
    for i, m in enumerate(matches):
        start = m.end()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        body = text[start:end].strip()
        body = re.sub(r"^\s*---+\s*$", "", body, flags=re.M).strip()
        entries.append({
            "date": m.group(1),
            "title": m.group(2).strip(),
            "markdown": body,
        })
    entries.sort(key=lambda x: x["date"], reverse=True)
    return entries


def derive_audio_key(passcode: str) -> bytes:
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=AUDIO_SALT, iterations=ITERATIONS)
    return kdf.derive(passcode.encode("utf-8"))


def audio_source_for(date: str) -> Path | None:
    names = [
        f"AI与就业早间播客_{date}.wav",
        f"AI与就业早间播客_{date}.m4a",
        f"AI与就业早间播客_{date}.mp3",
        f"AI与就业早间播客_{date}_三人对话版.wav",
    ]
    for name in names:
        p = CHAT_DIR / name
        if p.exists():
            return p
    return None


def fmt_mmss(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    return f"{total // 60}:{total % 60:02d}"


def load_audio_manifest() -> dict:
    if AUDIO_MANIFEST.exists():
        try:
            return json.loads(AUDIO_MANIFEST.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


def save_audio_manifest(manifest: dict) -> None:
    AUDIO_MANIFEST.parent.mkdir(parents=True, exist_ok=True)
    AUDIO_MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")


def ensure_audio(date: str, audio_key: bytes, manifest: dict) -> dict | None:
    src = audio_source_for(date)
    entry = manifest.get(date)
    enc_path = AUDIO_OUT_DIR / f"{date}.enc"
    if src:
        stat = src.stat()
        if entry and enc_path.exists() and entry.get("source_mtime") == stat.st_mtime and entry.get("source_size") == stat.st_size:
            return entry
    elif entry and enc_path.exists():
        return entry
    else:
        print(f"[提醒] {date} 没有找到音频文件，网页暂不显示播放器", file=sys.stderr)
        return None

    AUDIO_OUT_DIR.mkdir(parents=True, exist_ok=True)
    tmp_dir = BASE / "data" / ".tmp_audio"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    tmp_m4a = tmp_dir / f"{date}.m4a"
    try:
        subprocess.run([
            "ffmpeg", "-y", "-loglevel", "error", "-i", str(src),
            "-vn", "-ac", "1", "-ar", "24000", "-c:a", "aac", "-b:a", AUDIO_BITRATE,
            "-movflags", "+faststart", str(tmp_m4a)
        ], check=True)
        probe = subprocess.run([
            "ffprobe", "-v", "error", "-show_entries", "format=duration",
            "-of", "default=nw=1:nk=1", str(tmp_m4a)
        ], check=True, text=True, capture_output=True)
        duration = float(probe.stdout.strip())
        raw = tmp_m4a.read_bytes()
        iv = os.urandom(12)
        ct = AESGCM(audio_key).encrypt(iv, raw, None)
        tmp_enc = enc_path.with_suffix(".enc.tmp")
        tmp_enc.write_bytes(iv + ct)
        os.replace(tmp_enc, enc_path)
        entry = {
            "file": f"data/audio/{date}.enc",
            "mime": "audio/mp4",
            "duration": round(duration, 2),
            "duration_text": fmt_mmss(duration),
            "size": len(raw),
            "source_name": src.name,
            "source_mtime": src.stat().st_mtime,
            "source_size": src.stat().st_size,
        }
        manifest[date] = entry
        print(f"已生成音频 {date}: {entry['duration_text']}，明文 {len(raw)/1024/1024:.1f} MB，加密后 {enc_path.stat().st_size/1024/1024:.1f} MB")
        return entry
    finally:
        if tmp_m4a.exists():
            tmp_m4a.unlink()
        try:
            tmp_dir.rmdir()
        except OSError:
            pass


def _load_link_cache() -> dict:
    try:
        if LINK_CACHE.exists():
            data = json.loads(LINK_CACHE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def _save_link_cache(cache: dict) -> None:
    try:
        LINK_CACHE.parent.mkdir(parents=True, exist_ok=True)
        tmp = LINK_CACHE.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, LINK_CACHE)
    except Exception:
        pass


def check_links(days: list[dict]) -> None:
    """发布前检查原文链接：遇到 404/410 或明显 404 页面直接中止；同一链接 12 小时内复用校验结果，避免每小时增量都重查全站。"""
    try:
        import requests
    except ImportError:
        print("[提醒] 未安装 requests，跳过链接校验", file=sys.stderr)
        return
    urls = []
    seen = set()
    for d in days:
        groups = list(d.get("categories", []))
        if d.get("podcast"):
            groups += list(d["podcast"].get("categories", []))
        for cat in groups:
            for item in cat.get("items", []):
                candidates = list(item.get("urls") or [])
                if item.get("source_url"):
                    candidates.append(item["source_url"])
                if item.get("official_url"):
                    candidates.append(item["official_url"])
                for u in candidates:
                    if u and u not in seen:
                        seen.add(u)
                        urls.append((d["date"], item.get("title", ""), u))
    if not urls:
        return
    now = time.time()
    cache = _load_link_cache()
    to_probe = []
    results = []
    for row in urls:
        cached = cache.get(row[2])
        if isinstance(cached, dict) and not cached.get("bad") and now - float(cached.get("checked_at", 0)) < LINK_CACHE_TTL:
            results.append((row[0], row[1], row[2], cached.get("status", "CACHED"), False))
        else:
            to_probe.append(row)
    ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
    markers = ("page not found", "page doesn't exist", "404 not found", "404错误", "页面不存在", "找不到页面", "页面未找到", "this page doesn")

    def probe(row):
        date, title, url = row
        try:
            r = requests.get(url, timeout=15, allow_redirects=True, headers={"User-Agent": ua, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"})
            head = r.text[:60000].lower() if "text" in r.headers.get("content-type", "") else ""
            suspicious = any(m in head for m in markers)
            bad = r.status_code in (404, 410) or suspicious
            return (date, title, url, r.status_code, bad)
        except Exception as e:
            return (date, title, url, f"ERR:{str(e)[:60]}", False)

    if to_probe:
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
            fresh = list(ex.map(probe, to_probe))
        results.extend(fresh)
        for date, title, url, status, bad in fresh:
            cache[url] = {"checked_at": now, "status": status, "bad": bad}
        _save_link_cache(cache)
    bad = [r for r in results if r[4]]
    unverifiable = [r for r in results if not r[4] and (isinstance(r[3], str) or r[3] in (202, 403, 429, 503))]
    print(f"链接校验：共 {len(urls)} 条（缓存命中 {len(urls) - len(to_probe)} 条，新检查 {len(to_probe)} 条），404/死链 {len(bad)} 条，反爬待确认 {len(unverifiable)} 条")
    if unverifiable:
        for date, title, url, status, _ in unverifiable:
            print(f"[提醒] 反爬/暂不可验证 {status} {date} {url}", file=sys.stderr)
    if bad:
        lines = [f"  - {date} [{status}] {title[:28]} -> {url}" for date, title, url, status, _ in bad]
        raise SystemExit("[错误] 发现打不开的原文链接，已中止发布：\n" + "\n".join(lines))


def encrypt_payload(payload: dict, passcode: str) -> dict:
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    salt = os.urandom(16)
    iv = os.urandom(12)
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERATIONS)
    key = kdf.derive(passcode.encode("utf-8"))
    ct = AESGCM(key).encrypt(iv, raw, None)
    return {
        "v": 1,
        "kdf": "PBKDF2-SHA256",
        "iterations": ITERATIONS,
        "salt": b64e(salt),
        "iv": b64e(iv),
        "ciphertext": b64e(ct),
    }


def run(cmd: list[str], *, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, cwd=str(BASE), text=True, capture_output=True, check=check)


def git_sync(no_push: bool) -> None:
    paths = ["site/data/meta.json"]
    if AUDIO_OUT_DIR.exists():
        paths += sorted(str(p.relative_to(BASE)) for p in AUDIO_OUT_DIR.glob("*.enc"))
    status = run(["git", "status", "--porcelain", "--", *paths]).stdout.strip()
    if not status:
        print("网站数据无变化，跳过提交。")
        return
    run(["git", "add", *paths])
    diff = run(["git", "diff", "--cached", "--quiet"], check=False)
    if diff.returncode == 0:
        print("暂存区无变化，跳过提交。")
        return
    latest = max([p.stem for p in DAILY_DIR.glob("*.json")] + [p.stem for p in WEBSITE_DIR.glob("*.json")], default="")
    msg = f"chore(data): 更新每日资讯 {latest}"
    run(["git", "commit", "-m", msg])
    if no_push:
        print("已提交（--no-push，不推送）。")
        return
    # 先同步远端，避免分叉；失败则继续尝试直接 push（首次提交时远端为空）。
    pull = run(["git", "pull", "--rebase", "origin", "main"], check=False)
    if pull.returncode != 0:
        print(f"[提醒] git pull 失败，尝试直接 push：{pull.stderr.strip()[:200]}", file=sys.stderr)
    push = run(["git", "push", "-u", "origin", "main"], check=False)
    if push.returncode != 0:
        raise SystemExit(f"[错误] git push 失败：\n{push.stderr}\n{push.stdout}")
    print("已推送到 GitHub。")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-push", action="store_true")
    ap.add_argument("--skip-link-check", action="store_true")
    ap.add_argument("--passcode-file", default=str(DEFAULT_PASSCODE))
    ap.add_argument("--feedback", default=str(DEFAULT_FEEDBACK))
    args = ap.parse_args()
    SYNC_LOCK.parent.mkdir(parents=True, exist_ok=True)
    lock_handle = open(SYNC_LOCK, "w", encoding="utf-8")
    fcntl.flock(lock_handle, fcntl.LOCK_EX)

    passcode = os.environ.get("KONG_NEWS_PASSCODE", "").strip()
    if not passcode:
        p = Path(args.passcode_file)
        if not p.exists():
            raise SystemExit(f"[错误] 找不到访问码文件 {p}")
        passcode = p.read_text(encoding="utf-8").strip()
    if len(passcode) < 6:
        raise SystemExit("[错误] 访问码太短，至少 6 位")

    days = build_days()
    if not args.skip_link_check:
        check_links(days)
    feedback = load_feedback(Path(args.feedback))
    audio_key = derive_audio_key(passcode)
    manifest = load_audio_manifest()
    for d in days:
        entry = ensure_audio(d["date"], audio_key, manifest)
        if entry:
            d["audio"] = {k: entry[k] for k in ("file", "mime", "duration", "duration_text", "size")}
    save_audio_manifest(manifest)
    now = datetime.now(TZ_SH)
    payload = {
        "generated_at": now.strftime("%Y-%m-%dT%H:%M:%S+08:00"),
        "site": {
            "title": "少琪 · 日知",
            "owner": "孔少琪",
            "tagline": "每天至少 45 条高质量资讯 · 每小时有新消息就补 · 学术科研兼顾交通物流与综合前沿 · 斜道工具 · 播客负责精选，网站负责全面",
        },
        "days": days,
        "feedback": feedback,
    }
    meta = encrypt_payload(payload, passcode)
    meta["audio_salt"] = b64e(AUDIO_SALT)
    meta["updated_at"] = payload["generated_at"]
    meta["latest_date"] = days[0]["date"]
    meta["issue_count"] = len(days)
    SITE_DATA.mkdir(parents=True, exist_ok=True)
    (SITE_DATA / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"已生成 {SITE_DATA / 'meta.json'}：{len(days)} 期，最新 {days[0]['date']}，反馈 {len(feedback)} 条")
    git_sync(args.no_push)


if __name__ == "__main__":
    main()