#!/usr/bin/env python3
"""把每日资讯 JSON 和播客反馈 Markdown 加密打包进静态站点，并推送到 GitHub。

用法：
  python3 scripts/sync_site.py            # 生成并 push
  python3 scripts/sync_site.py --no-push  # 只生成，不 push（本地预览/测试）

数据约定：
  data/daily/YYYY-MM-DD.json  —— 一天一个文件，只追加不覆盖
  ../../38461350820548866/孔少琪_播客反馈记录.md —— 每日反馈 Markdown
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

BASE = Path(__file__).resolve().parent.parent
DAILY_DIR = BASE / "data" / "daily"
SITE_DATA = BASE / "site" / "data"
DEFAULT_FEEDBACK = Path("/home/user/Doubao/chats/38461350820548866/孔少琪_播客反馈记录.md")
DEFAULT_PASSCODE = Path("/home/user/Doubao/chats/38461350820548866/news_site_passcode.txt")
TZ_SH = timezone(timedelta(hours=8))
CATS = {"ai": "AI 科学技术", "china": "中国就业形势", "world": "国际就业形势", "local": "成都 / 宜宾本地玩乐"}
ITERATIONS = 210_000


def b64e(b: bytes) -> str:
    return base64.b64encode(b).decode("ascii")


def load_days() -> list[dict]:
    days = []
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
        missing = set(CATS) - seen
        if missing:
            print(f"[提醒] {d['date']} 缺少分类: {sorted(missing)}", file=sys.stderr)
        days.append(d)
    if not days:
        raise SystemExit(f"[错误] {DAILY_DIR} 下没有每日 JSON")
    days.sort(key=lambda x: x["date"], reverse=True)
    return days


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
    meta_path = "site/data/meta.json"
    status = run(["git", "status", "--porcelain", "--", meta_path]).stdout.strip()
    if not status:
        print("网站数据无变化，跳过提交。")
        return
    run(["git", "add", meta_path])
    diff = run(["git", "diff", "--cached", "--quiet"], check=False)
    if diff.returncode == 0:
        print("暂存区无变化，跳过提交。")
        return
    latest = max((p.stem for p in DAILY_DIR.glob("*.json")), default="")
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
    ap.add_argument("--passcode-file", default=str(DEFAULT_PASSCODE))
    ap.add_argument("--feedback", default=str(DEFAULT_FEEDBACK))
    args = ap.parse_args()

    passcode = os.environ.get("KONG_NEWS_PASSCODE", "").strip()
    if not passcode:
        p = Path(args.passcode_file)
        if not p.exists():
            raise SystemExit(f"[错误] 找不到访问码文件 {p}")
        passcode = p.read_text(encoding="utf-8").strip()
    if len(passcode) < 6:
        raise SystemExit("[错误] 访问码太短，至少 6 位")

    days = load_days()
    feedback = load_feedback(Path(args.feedback))
    now = datetime.now(TZ_SH)
    payload = {
        "generated_at": now.strftime("%Y-%m-%dT%H:%M:%S+08:00"),
        "site": {
            "title": "少琪 · 日知",
            "owner": "孔少琪",
            "tagline": "每天 9 条新闻 + 2 条本地玩乐",
        },
        "days": days,
        "feedback": feedback,
    }
    meta = encrypt_payload(payload, passcode)
    meta["updated_at"] = payload["generated_at"]
    meta["latest_date"] = days[0]["date"]
    meta["issue_count"] = len(days)
    SITE_DATA.mkdir(parents=True, exist_ok=True)
    (SITE_DATA / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"已生成 {SITE_DATA / 'meta.json'}：{len(days)} 期，最新 {days[0]['date']}，反馈 {len(feedback)} 条")
    git_sync(args.no_push)


if __name__ == "__main__":
    main()