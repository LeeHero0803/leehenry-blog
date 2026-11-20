#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
友链兜底代理 · 订阅管理器（本地图形界面）
文件名：manage_sub_helper.pyw（由 manage_sub.bat 启动）

双击运行（.pyw 不会弹黑窗口）。窗口里：
  · 打开即自动显示远端情况：当前订阅、友链展示情况、经代理抓到/沿用缓存的博客、上次/下次运行
  · [测试当前链接]   让服务器真实走一遍代理并显示出口 IP / 抓取结果
  · [粘贴并替换]     把新链接粘贴到输入框 -> 服务器先测试 -> 通过才替换；失败则远端不变

只依赖 Python 自带的 tkinter 和系统自带的 ssh；不需要 PowerShell / bat。
新链接只经 ssh 标准输入传送，窗口与日志里只显示脱敏后的地址。
"""
import json, os, queue, subprocess, sys, threading, tkinter as tk
from tkinter import ttk, messagebox
from pathlib import Path
from urllib.parse import urlparse

# ---------- 与 deploy.bat 保持一致的连接设置 ----------
HOST = "39.104.64.173"
PORT = "22"
USER = "root"
KEY = str(Path(os.environ.get("USERPROFILE", str(Path.home()))) / ".ssh" / "id_ed25519")
PY = "/root/miniconda3/envs/fcircle-env/bin/python3"
TOOL = "/opt/apps/fcircle-proxy/sub-tool.py"
# -------------------------------------------------------

CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0


def ssh_run(sub_cmd, stdin_text=None, timeout=240):
    """Run `sub-tool.py <sub_cmd>` on the server. Returns (exit_code, output_text)."""
    cmd = ["ssh", "-i", KEY, "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=no",
           "-o", "ConnectTimeout=15", "-p", PORT, f"{USER}@{HOST}", f"{PY} {TOOL} {sub_cmd}"]
    try:
        p = subprocess.run(cmd, input=(stdin_text.encode("utf-8") if stdin_text is not None else None),
                           capture_output=True, timeout=timeout, creationflags=CREATE_NO_WINDOW)
    except FileNotFoundError:
        return 127, "找不到 ssh 命令。请在 Windows「可选功能」里安装 OpenSSH 客户端。"
    except subprocess.TimeoutExpired:
        return 124, "等待服务器超时。"
    out = (p.stdout or b"").decode("utf-8", "replace") + (p.stderr or b"").decode("utf-8", "replace")
    # server-side log noise from the crawler module
    out = "\n".join(l for l in out.splitlines() if not l.startswith("[fallback]"))
    return p.returncode, out.strip("\n")


def validate_url(u):
    """Returns an error text, or None if the URL is acceptable."""
    if not u:
        return "请先把新的订阅链接粘贴到输入框里。"
    if any(c in u for c in " \r\n\t'\"`$"):
        return "链接里不能含有空格、引号或 $。请检查是否多复制了内容。"
    p = urlparse(u)
    if p.scheme not in ("http", "https") or not p.netloc:
        return "链接必须以 http:// 或 https:// 开头。"
    return None


def _enable_dpi_awareness():
    if os.name != "nt":
        return
    try:
        import ctypes
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass


class App(tk.Tk):
    def __init__(self):
        _enable_dpi_awareness()
        super().__init__()
        self.title("友链兜底代理 · 订阅管理器")
        self.minsize(560, 420)
        self.q = queue.Queue()
        self.busy = False
        self._build()
        self.update_idletasks()
        # size to content, but never taller than 90% of the screen (matters on 150%+ display scaling)
        w = max(self.winfo_reqwidth(), 820 if self.winfo_fpixels('1i') <= 96 else int(820 * self.winfo_fpixels('1i') / 96 * 0.8))
        h = min(self.winfo_reqheight() + 220, int(self.winfo_screenheight() * 0.9))
        w = min(w, int(self.winfo_screenwidth() * 0.9))
        x = max((self.winfo_screenwidth() - w) // 2, 0); y = max((self.winfo_screenheight() - h) // 3, 0)
        self.geometry(f"{w}x{h}+{x}+{y}")
        self.after(100, self._poll)
        self.after(200, self.refresh)

    # ---------------- UI ----------------
    def _build(self):
        pad = {"padx": 12, "pady": 6}
        top = ttk.Frame(self); top.pack(fill="x", **pad)
        ttk.Label(top, text=f"服务器  {USER}@{HOST}", font=("Microsoft YaHei UI", 11, "bold")).pack(side="left")
        self.lbl_conn = ttk.Label(top, text="● 连接中…", foreground="#888")
        self.lbl_conn.pack(side="right")

        box = ttk.LabelFrame(self, text=" 远端情况 "); box.pack(fill="x", **pad)
        self.rows = {}
        for key, name in [("sub", "当前订阅"), ("changed", "订阅更换时间"), ("fcircle", "友链展示"),
                          ("failed", "无数据"), ("rescued", "经代理抓到"), ("cached", "沿用缓存"),
                          ("run", "上次运行"), ("next", "下次运行")]:
            r = ttk.Frame(box); r.pack(fill="x", padx=10, pady=2)
            lab = ttk.Label(r, text=name, width=13, foreground="#555"); lab.pack(side="left", anchor="n")
            v = ttk.Label(r, text="…", wraplength=400, justify="left"); v.pack(side="left", fill="x", expand=True)
            # wrap the value text to whatever width is actually available (follows window resizing / DPI scaling)
            r.bind("<Configure>", lambda e, v=v, lab=lab: v.configure(wraplength=max(200, e.width - lab.winfo_width() - 24)))
            self.rows[key] = v

        btns = ttk.Frame(self); btns.pack(fill="x", **pad)
        self.btn_refresh = ttk.Button(btns, text="刷新状态", command=self.refresh); self.btn_refresh.pack(side="left")
        self.btn_test = ttk.Button(btns, text="测试当前链接（约 10~30 秒）", command=self.test_current); self.btn_test.pack(side="left", padx=8)

        rep = ttk.LabelFrame(self, text=" 更换订阅链接（先测试，通过才替换；失败则远端保持不变）"); rep.pack(fill="x", **pad)
        row = ttk.Frame(rep); row.pack(fill="x", padx=10, pady=8)
        self.var_url = tk.StringVar()
        self.ent = ttk.Entry(row, textvariable=self.var_url, show="•")
        self.ent.pack(side="left", fill="x", expand=True)
        self.btn_paste = ttk.Button(row, text="粘贴", width=6, command=self.paste); self.btn_paste.pack(side="left", padx=(6, 0))
        self.var_show = tk.BooleanVar(value=False)
        ttk.Checkbutton(row, text="显示", variable=self.var_show, command=self._toggle_show).pack(side="left", padx=6)
        self.btn_apply = ttk.Button(rep, text="测试并替换远端链接", command=self.apply_new); self.btn_apply.pack(anchor="e", padx=10, pady=(0, 8))

        logf = ttk.LabelFrame(self, text=" 输出 "); logf.pack(fill="both", expand=True, **pad)
        self.log = tk.Text(logf, height=9, wrap="word", state="disabled", font=("Consolas", 10), bg="#fafafa")
        sb = ttk.Scrollbar(logf, command=self.log.yview); self.log.configure(yscrollcommand=sb.set)
        sb.pack(side="right", fill="y"); self.log.pack(fill="both", expand=True, padx=(8, 0), pady=6)
        self.log.tag_configure("ok", foreground="#1a7f37"); self.log.tag_configure("bad", foreground="#c62828")
        self.log.tag_configure("dim", foreground="#777")
        self.bind("<Control-v>", lambda e: None)  # normal paste inside the Entry still works

    def _toggle_show(self):
        self.ent.configure(show="" if self.var_show.get() else "•")

    def paste(self):
        try:
            txt = self.clipboard_get().strip()
        except tk.TclError:
            txt = ""
        self.var_url.set(txt)

    # ---------------- helpers ----------------
    def say(self, text, tag=None):
        self.log.configure(state="normal")
        self.log.insert("end", text + "\n", tag or ())
        self.log.see("end"); self.log.configure(state="disabled")

    def clear_log(self):
        self.log.configure(state="normal"); self.log.delete("1.0", "end"); self.log.configure(state="disabled")

    def set_busy(self, b):
        self.busy = b
        st = "disabled" if b else "normal"
        for w in (self.btn_refresh, self.btn_test, self.btn_apply, self.btn_paste):
            w.configure(state=st)

    def run_bg(self, fn):
        if self.busy:
            return
        self.set_busy(True)
        threading.Thread(target=lambda: self.q.put(fn()), daemon=True).start()

    def _poll(self):
        try:
            while True:
                cb = self.q.get_nowait()
                if callable(cb):
                    cb()
        except queue.Empty:
            pass
        self.after(100, self._poll)

    # ---------------- actions ----------------
    def refresh(self):
        def work():
            rc, out = ssh_run("status", timeout=40)
            def done():
                self.set_busy(False)
                self._show_status(rc, out)
            return done
        self.lbl_conn.configure(text="● 连接中…", foreground="#888")
        self.run_bg(work)

    def _show_status(self, rc, out):
        try:
            d = json.loads(out.splitlines()[-1])
        except Exception:
            self.lbl_conn.configure(text="● 连接失败", foreground="#c62828")
            for v in self.rows.values():
                v.configure(text="—")
            self.clear_log()
            hint = {255: "SSH 连不上：请检查网络、密钥文件，或服务器是否在线。", 127: out}.get(rc, out or f"退出码 {rc}")
            self.say("读取远端状态失败：\n" + hint, "bad")
            return
        self.lbl_conn.configure(text="● 已连接  " + d["time"], foreground="#1a7f37")
        sub = d.get("sub")
        self.rows["sub"].configure(text=(sub["masked"] if sub else "（云端尚未配置订阅链接）"))
        self.rows["changed"].configure(text=(sub["changed"] + ("　（有旧链接备份）" if sub and sub.get("has_backup") else "") if sub else "—"))
        f = d.get("fcircle", {})
        if "error" in f:
            self.rows["fcircle"].configure(text="读取失败：" + f["error"]); self.rows["failed"].configure(text="—")
        else:
            self.rows["fcircle"].configure(text=f"{f['active']}/{f['friends']} 位有内容展示，共 {f['articles']} 篇文章　（线上数据更新于 {f['updated']}）")
            self.rows["failed"].configure(text=("、".join(f["failed"]) + "　（对方站点问题或今天无任何可用内容）") if f["failed"] else "无")
        pl = d.get("pipeline") or {}
        r = pl.get("fresh_proxy") or []
        if pl:
            self.rows["rescued"].configure(text=("、".join(r) + f"　（共 {len(r)} 位）") if r else "无（都是直连成功，或代理未能救回）")
            fc = pl.get("from_cache") or []
            self.rows["cached"].configure(text=("、".join(f"{x['name']}（{x['age_days']} 天前）" for x in fc) + f"　（共 {len(fc)} 位）") if fc else "无")
        else:
            self.rows["rescued"].configure(text="尚无流水线运行记录"); self.rows["cached"].configure(text="—")
        run = "正在运行中…" if d.get("running") else self._friendly_run(d)
        self.rows["run"].configure(text=run)
        self.rows["next"].configure(text=d.get("schedule", "—"))

    @staticmethod
    def _friendly_run(d):
        pl = d.get("pipeline")
        if not pl:
            return "尚无运行记录"
        when = (pl.get("finished") or "")[:19].replace("T", " ")
        if pl.get("error"):
            return f"{when} 失败：{pl['error'][:90]}　线上数据保持不变"
        m = pl.get("main") or {}
        px = pl.get("proxy") or {}
        bits = [f"直连 {len(pl.get('fresh_direct') or [])} 位", f"代理 {len(pl.get('fresh_proxy') or [])} 位",
                f"缓存 {len(pl.get('from_cache') or [])} 位", f"无数据 {len(pl.get('failing') or [])} 位"]
        s = f"{when}　用时 {pl.get('duration')} 秒　" + " · ".join(bits) + f"　新增 {pl.get('new_articles')} 篇"
        if px.get("used") and not px.get("ok"):
            s += "\n⚠ 代理不可用（订阅失效或 VPS 不通），失败的博客已沿用缓存。请更换订阅链接。"
        elif not px.get("used") and px.get("error"):
            s += "\n⚠ " + px["error"]
        if pl.get("published"):
            s += "\n已发布到线上"
        else:
            s += f"\n未发布（{pl.get('reason') or '原因未知'}），线上数据保持不变"
        return s

    def _result(self, rc, out, ok_msg, fail_msgs):
        self.set_busy(False)
        for line in out.splitlines():
            tag = "ok" if "✓" in line else ("bad" if "✗" in line else "dim" if line.strip().startswith("(") else None)
            self.say(line, tag)
        self.say("")
        if rc == 0:
            self.say(ok_msg, "ok")
        else:
            self.say(fail_msgs.get(rc, f"出错了（退出码 {rc}）。"), "bad")

    def test_current(self):
        self.clear_log(); self.say("正在让服务器测试当前链接，请稍候…", "dim")
        def work():
            rc, out = ssh_run("check")
            return lambda: (self._result(rc, out, "✓ 当前订阅链接可用。",
                {3: "✗ 当前链接已失效，请在下面粘贴新链接并替换。",
                 4: "服务器上的每日抓取正在运行，请几分钟后再试。",
                 255: "SSH 连不上：请检查网络、密钥或服务器是否在线。", 2: "云端还没有配置订阅链接。"}),
                self._after_action())
        self.run_bg(work)

    def apply_new(self):
        url = self.var_url.get().strip()
        err = validate_url(url)
        if err:
            messagebox.showwarning("链接有问题", err); return
        if not messagebox.askyesno("确认", f"将把新链接发送到服务器测试：\n\n{urlparse(url).scheme}://{urlparse(url).netloc}/…\n\n测试通过才会替换远端当前链接，失败不会改动。继续？"):
            return
        self.clear_log(); self.say("正在把新链接交给服务器测试（通过才替换）…", "dim")
        def work():
            rc, out = ssh_run("set", stdin_text=url + "\n")
            def done():
                self._result(rc, out, "✓ 已替换远端订阅链接（旧链接已备份）。下次 03:00 的抓取会使用新链接。",
                    {3: "✗ 新链接测试未通过，远端链接保持不变。请检查链接是否正确、VPS 代理是否在运行。",
                     2: "✗ 链接格式不对，远端未改动。", 4: "服务器上的每日抓取正在运行，请几分钟后再试。",
                     255: "SSH 连不上：请检查网络、密钥或服务器是否在线。"})
                if rc == 0:
                    self.var_url.set("")
                self._after_action()
            return done
        self.run_bg(work)

    def _after_action(self):
        # refresh the status panel after a test/replace without blocking the log text
        def work():
            rc, out = ssh_run("status", timeout=40)
            return lambda: (self.set_busy(False), self._show_status(rc, out) if rc == 0 else None)
        self.busy = False
        self.after(50, lambda: self.run_bg(work))


if __name__ == "__main__":
    # --selftest: headless backend checks used for verification (no window)
    if "--selftest" in sys.argv:
        rc, out = ssh_run("status", timeout=40)
        d = json.loads(out.splitlines()[-1]); print("status rc", rc, "| friends", d["fcircle"]["friends"], "| masked:", d["sub"]["masked"])
        for bad in ["", "not-a-url", "http://a b/x", "ftp://x/y", "http://1.2.3.4/a'b", "http://1.2.3.4/a$b"]:
            print(repr(bad), "->", validate_url(bad))
        print("good ->", validate_url("http://1.2.3.4:30897/abcd/clash-lite"))
        sys.exit(0)
    App().mainloop()
