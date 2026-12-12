"""Explicit isolated-profile lifecycle smoke check. Does not install extensions or sign in."""
import sys,time
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'server'))
from common import DATA,atomic_json,config,graceful_close,owned_roots,powershell,processes

def main():
    cfg=config()
    before=processes();others=[p for p in before if p.get('Name')=='chrome.exe' and '--type=' not in (p.get('CommandLine') or '') and p not in owned_roots(cfg,before)]
    if owned_roots(cfg,before):raise RuntimeError('Dedicated profile is already open; no existing window will be closed by this test')
    powershell("Start-ScheduledTask -TaskName 'Free Games Claim Setup'")
    deadline=time.monotonic()+30
    roots=[]
    while time.monotonic()<deadline:
        roots=owned_roots(cfg)
        if roots:break
        time.sleep(1)
    if not roots:raise RuntimeError('Interactive setup task did not open the dedicated profile')
    time.sleep(3)
    closed=graceful_close(cfg,roots)
    deadline=time.monotonic()+25
    while owned_roots(cfg) and time.monotonic()<deadline:time.sleep(1)
    if owned_roots(cfg):raise RuntimeError('Dedicated profile did not close gracefully; it was not force-killed')
    after=processes();alive={(p['ProcessId'],p.get('CreationDate')) for p in after}
    if not all((p['ProcessId'],p.get('CreationDate')) in alive for p in others):raise RuntimeError('An unrelated Chrome process changed during the test')
    powershell("Start-ScheduledTask -TaskName 'Free Games Claim Setup'")
    deadline=time.monotonic()+30
    while not owned_roots(cfg) and time.monotonic()<deadline:time.sleep(1)
    if not owned_roots(cfg):raise RuntimeError('Dedicated setup browser did not reopen')
    result={'profileOpened':True,'gracefulCloseWindowCount':closed,'profileClosed':True,'profileReopened':True,'unrelatedChromeRootsPreserved':len(others),'signedInClaimsTested':False}
    atomic_json(DATA/'lifecycle-smoke-check.json',result)
    if sys.stdout is not None:print(result)

if __name__=='__main__':
    try:main()
    except Exception as error:
        atomic_json(DATA/'lifecycle-smoke-check.json',{'passed':False,'error':str(error)})
        raise
