"""Local-only state, isolated Chrome lifecycle, and existing SMTP integration."""
from __future__ import annotations
import contextlib, ctypes, hashlib, html, importlib.util, json, os, re, shlex, subprocess, sys, time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data'
HOST = 'com.free_games_claim.daily'
NO_WINDOW = getattr(subprocess, 'CREATE_NO_WINDOW', 0)

def read_json(path, default=None):
    try: return json.loads(Path(path).read_text(encoding='utf-8-sig'))
    except (OSError, ValueError): return default

def atomic_json(path, value):
    path=Path(path); path.parent.mkdir(parents=True,exist_ok=True)
    temp=path.with_name(path.name+'.'+str(os.getpid())+'.tmp')
    temp.write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf-8')
    os.replace(temp,path)

def config():
    value=read_json(DATA/'server-config.json')
    if not value: raise ValueError('Server installation is incomplete')
    return value

def powershell(script):
    import base64
    encoded=base64.b64encode(script.encode('utf-16le')).decode('ascii')
    result=subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-EncodedCommand',encoded],capture_output=True,creationflags=NO_WINDOW,timeout=30)
    if result.returncode: raise RuntimeError('Windows process inspection failed')
    return result.stdout.decode('utf-8-sig',errors='replace').strip()

def processes():
    raw=powershell("$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; @(Get-CimInstance Win32_Process | Where-Object {$_.Name -in @('chrome.exe','FreeGamesClaimNative.exe','cmd.exe','python.exe','pythonw.exe')} | Select-Object ProcessId,ParentProcessId,CreationDate,CommandLine,Name) | ConvertTo-Json -Compress")
    rows=json.loads(raw or '[]')
    return rows if isinstance(rows,list) else [rows]

def profile_arg(command):
    try: args=[part.strip('"') for part in shlex.split(command or '',posix=False)]
    except ValueError: return None
    for i,arg in enumerate(args):
        if arg=='--user-data-dir' and i+1<len(args): return args[i+1]
        if arg.startswith('--user-data-dir='): return arg.split('=',1)[1]
    return None

def same_path(left,right):
    return bool(left and right) and os.path.normcase(os.path.abspath(left)).rstrip('\\/')==os.path.normcase(os.path.abspath(right)).rstrip('\\/')

def owned_roots(cfg, rows=None):
    return [p for p in (processes() if rows is None else rows) if p.get('Name','').lower()=='chrome.exe' and '--type=' not in (p.get('CommandLine') or '') and same_path(profile_arg(p.get('CommandLine')),cfg['profile'])]

def authorized_native_parent(cfg, parent_pid, rows=None):
    rows=processes() if rows is None else rows
    by_id={int(p['ProcessId']):p for p in rows}
    current=parent_pid
    for _ in range(5):
        row=by_id.get(current)
        if not row:return False
        if row.get('Name','').lower()=='chrome.exe': return row in owned_roots(cfg,rows)
        if row.get('Name','').lower() not in ('freegamesclaimnative.exe','cmd.exe','python.exe','pythonw.exe'):return False
        current=int(row.get('ParentProcessId',0))
    return False

def launch_chrome(cfg, setup=False):
    Path(cfg['profile']).mkdir(parents=True,exist_ok=True)
    existing=owned_roots(cfg)
    url=(DATA/'setup.html').as_uri() if setup else 'chrome-extension://'+cfg['extension_id']+'/dashboard.html'
    startup=subprocess.STARTUPINFO();startup.dwFlags|=subprocess.STARTF_USESHOWWINDOW;startup.wShowWindow=1 if setup else 7
    subprocess.Popen([cfg['chrome'],'--user-data-dir='+cfg['profile'],'--no-first-run','--no-default-browser-check','--disable-background-mode','--new-window',url],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,startupinfo=startup,creationflags=NO_WINDOW)
    return existing

def graceful_close(cfg, captured=None):
    # Validate profile AND process creation time immediately before posting WM_CLOSE.
    captured=owned_roots(cfg) if captured is None else captured
    current={int(p['ProcessId']):p for p in owned_roots(cfg)}
    pids={int(p['ProcessId']) for p in captured if current.get(int(p['ProcessId']),{}).get('CreationDate')==p.get('CreationDate')}
    if not pids:return 0
    user32=ctypes.windll.user32
    callback=ctypes.WINFUNCTYPE(ctypes.c_bool,ctypes.c_void_p,ctypes.c_void_p)
    user32.GetWindowThreadProcessId.argtypes=[ctypes.c_void_p,ctypes.POINTER(ctypes.c_ulong)]
    user32.IsWindowVisible.argtypes=[ctypes.c_void_p]
    user32.PostMessageW.argtypes=[ctypes.c_void_p,ctypes.c_uint,ctypes.c_size_t,ctypes.c_ssize_t]
    user32.EnumWindows.argtypes=[callback,ctypes.c_void_p]
    closed=[]
    def close(hwnd,_):
        pid=ctypes.c_ulong();user32.GetWindowThreadProcessId(hwnd,ctypes.byref(pid))
        if pid.value in pids and user32.IsWindowVisible(hwnd):user32.PostMessageW(hwnd,0x0010,0,0);closed.append(hwnd)
        return True
    user32.EnumWindows(callback(close),0)
    return len(closed)

def status(value):
    value={**value,'updatedAt':time.time(),'schedule':'12:15 Eastern daily'}
    atomic_json(DATA/'status.json',value)
    summary=value.get('summary') or {}
    stores=summary.get('stores') or {}
    rows=''.join('<tr><td>'+html.escape(key)+'</td><td>'+html.escape(str(item.get('status','unknown')))+'</td><td>'+html.escape(str(item.get('note','')))+'</td></tr>' for key,item in stores.items())
    stamp=datetime.now().astimezone().strftime('%Y-%m-%d %H:%M %Z')
    page='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="30"><title>Free Games Claim Status</title><style>body{color-scheme:dark;background:#0b1019;color:#e5ecf7;font:16px/1.6 system-ui;max-width:950px;margin:50px auto;padding:24px}table{width:100%;border-collapse:collapse}td,th{padding:12px;text-align:left;border-bottom:1px solid #334155}small{color:#9caec6}</style></head><body><h1>Free Games Claim</h1><p>Daily at 12:15 Eastern · '+html.escape(str(value.get('state','setup-required')))+'</p><p>'+html.escape(str(value.get('message','')))+'</p><table><tr><th>Store</th><th>Status</th><th>Details</th></tr>'+rows+'</table><p>Use the <b>Free Games Claim Setup</b> desktop shortcut to open the dedicated Chrome profile.</p><small>Updated '+stamp+'. Saved sessions are managed by Chrome. No cookies or passwords are included here.</small></body></html>'
    (DATA/'status.html').write_text(page,encoding='utf-8')
    return value

def send_self_email(cfg, subject, body, message_id=None):
    helper=Path(cfg['email_helper'])
    if not helper.is_file():raise ValueError('Existing SMTP helper is unavailable')
    sys.path.insert(0,str(helper.parent))
    try:
        spec=importlib.util.spec_from_file_location('fgc_existing_email',helper)
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        from config import load_env
        load_env()
        recipient=os.environ.get('SMTP_USER','').strip()
        if not recipient:raise ValueError('Existing SMTP account is unavailable')
        module.send(subject,body,recipient=recipient,message_id=message_id)
    finally:sys.path.remove(str(helper.parent))

def notify(cfg, incident, subject, body, sender=None):
    ledger=read_json(DATA/'notifications.json',{})
    entry=ledger.get(incident,{})
    if entry.get('sentAt'):return True
    if entry.get('attemptedAt',0)>time.time()-900:return False
    entry['attemptedAt']=time.time();ledger[incident]=entry
    atomic_json(DATA/'notifications.json',ledger)
    try:
        digest=hashlib.sha256(incident.encode()).hexdigest()[:24]
        (sender or send_self_email)(cfg,subject,body,message_id='<free-games-claim-'+digest+'@local.invalid>')
        entry.update(sentAt=time.time(),error=None)
    except Exception as error:entry['error']=type(error).__name__
    atomic_json(DATA/'notifications.json',dict(list(ledger.items())[-100:]))
    return bool(entry.get('sentAt'))

@contextlib.contextmanager
def runner_lock():
    import msvcrt
    DATA.mkdir(parents=True,exist_ok=True)
    with (DATA/'runner.lock').open('a+b') as lock:
        lock.seek(0);lock.write(b'0');lock.flush();lock.seek(0)
        try:msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        except OSError:yield False;return
        try:yield True
        finally:lock.seek(0);msvcrt.locking(lock.fileno(),msvcrt.LK_UNLCK,1)
