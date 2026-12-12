"""Windowless once-daily Chrome launcher and bounded recovery watchdog."""
import argparse, os, sys, time, uuid
from datetime import datetime
from common import DATA, ROOT, atomic_json, config, graceful_close, launch_chrome, notify, owned_roots, read_json, runner_lock, status

def due(now, previous_day, enabled):
    return enabled and (now.hour,now.minute)>=(12,15) and now.strftime('%Y-%m-%d')!=previous_day

def email_body(summary):
    lines=['Free Games Claim needs attention on the server.','Schedule: 12:15 Eastern daily.','']
    for store,detail in summary.get('stores',{}).items():
        lines.append(store+': '+str(detail.get('status','unknown'))+' — '+str(detail.get('note','')))
    for game in summary.get('games',[]):
        if game.get('status')!='owned':lines.append(game.get('store','')+' · '+game.get('title','')+': '+game.get('status',''))
    lines.extend(['','Open the Free Games Claim Setup shortcut on the server desktop to sign in or finish a security check.','The launcher does not force-close Chrome when a run needs attention. Reopen it with Setup if it crashed. Cookies and passwords are not included in this email.'])
    return '\n'.join(lines)

def deliver_pending(cfg):
    item=read_json(DATA/'pending-notification.json')
    if item and notify(cfg,item['incident'],item['subject'],item['body']):
        atomic_json(DATA/'pending-notification.json',None)

def record_failure(cfg,run_id,day,summary,message):
    state=status({'state':'needs-attention','runId':run_id,'day':day,'message':message,'summary':summary})
    atomic_json(DATA/'launcher-state.json',state)
    notification={'incident':run_id,'subject':'Free Games Claim — action needed','body':email_body(summary)+'\n\n'+message}
    atomic_json(DATA/'pending-notification.json',notification)
    deliver_pending(cfg)

def run_daily(cfg, resume=False):
    with runner_lock() as acquired:
        if not acquired:return 0
        ready=read_json(DATA/'extension-ready.json',{})
        old=read_json(DATA/'launcher-state.json',{})
        day=datetime.now().strftime('%Y-%m-%d')
        if not ready.get('enabled'):
            status({'state':'setup-required','message':'Daily claiming is paused until the extension is installed, stores are signed in, and Enable daily claiming is saved.'})
            return 0
        if not resume and old.get('day')==day:return 0
        request=read_json(DATA/'run-request.json',{})
        run_id=request.get('runId') if resume and old.get('state')=='running' else str(uuid.uuid4())
        started=old.get('startedAt',time.time()) if resume else time.time()
        restarts=int(old.get('restarts',0)) if resume else 0
        atomic_json(DATA/'run-request.json',{'mode':'run','runId':run_id,'createdAt':time.time()})
        state={'state':'running','runId':run_id,'day':day,'startedAt':started,'heartbeat':time.time(),'pid':os.getpid(),'restarts':restarts,'message':'Daily check is running in the dedicated Chrome profile.'}
        atomic_json(DATA/'launcher-state.json',state);status(state)
        launch_chrome(cfg)
        last_seen=time.time();last_disk=0
        while time.time()-started<1800:
            result=read_json(DATA/'daily-result.json',{})
            if result.get('runId')==run_id:
                summary=result['summary']
                if summary.get('status')=='completed':
                    # Extension closes its profile only after the host durably acknowledges the result.
                    roots=owned_roots(cfg)
                    if roots:
                        time.sleep(5)
                        roots=owned_roots(cfg)
                        if roots:graceful_close(cfg,roots)
                    end=time.monotonic()+20
                    while owned_roots(cfg) and time.monotonic()<end:time.sleep(2)
                    if owned_roots(cfg):
                        record_failure(cfg,run_id,day,summary,'Claims finished, but the dedicated Chrome window could not close normally. Other Chrome instances were not touched.')
                    else:
                        final=status({'state':'completed','runId':run_id,'day':day,'startedAt':started,'finishedAt':time.time(),'message':'Daily check finished and dedicated Chrome closed normally.','summary':summary})
                        atomic_json(DATA/'launcher-state.json',final)
                    return 0
                record_failure(cfg,run_id,day,summary,'Sign-in, security checks, or an unconfirmed claim need your attention. The dedicated browser was left open.')
                return 0
            if time.time()-last_disk>=15:
                state.update(heartbeat=time.time(),restarts=restarts)
                atomic_json(DATA/'launcher-state.json',state);last_disk=time.time()
                roots=owned_roots(cfg)
                if roots:last_seen=time.time()
                elif time.time()-last_seen>20:
                    if restarts>=2:break
                    restarts+=1;launch_chrome(cfg);last_seen=time.time()
            time.sleep(2)
        record_failure(cfg,run_id,day,{'status':'needs-attention','stores':{},'games':[]},'The daily run did not complete within its recovery/time budget. Check the dedicated browser and extension installation.')
        return 1

def main():
    parser=argparse.ArgumentParser();parser.add_argument('mode',choices=['init','setup','daily','watchdog','test-email']);args=parser.parse_args()
    cfg=config();DATA.mkdir(parents=True,exist_ok=True)
    if args.mode=='init':
        status({'state':'setup-required','message':'Install the extension in the dedicated Chrome profile, sign in, then enable daily claiming.'})
        return 0
    if args.mode=='test-email':
        accepted=notify(cfg,'installation-test-v5.1','Free Games Claim — notifications configured','Free Games Claim is configured for a once-daily run at 12:15 Eastern.\n\nIt uses a dedicated Chrome profile and sends sign-in-required or failed-run alerts from your standard SMTP account to itself.\n\nFinish installing the extension and signing in on the server, then enable daily claiming. No credentials or cookies are attached.')
        print('SMTP self-email accepted' if accepted else 'SMTP self-email not confirmed')
        return 0 if accepted else 1
    if args.mode=='setup':
        atomic_json(DATA/'run-request.json',{'mode':'setup','runId':str(uuid.uuid4()),'createdAt':time.time()})
        status({'state':'setup-open','message':'Install the unpacked extension in this dedicated Chrome window, sign in to each store, then enable daily claiming.'})
        launch_chrome(cfg,setup=True);return 0
    deliver_pending(cfg)
    if args.mode=='daily':return run_daily(cfg)
    ready=read_json(DATA/'extension-ready.json',{});old=read_json(DATA/'launcher-state.json',{})
    if old.get('state')=='running' and time.time()-old.get('heartbeat',0)>120:
        # Nonblocking lock prevents a watchdog from interrupting a still-running supervisor.
        return run_daily(cfg,resume=True)
    if due(datetime.now(),old.get('day'),ready.get('enabled',False)):return run_daily(cfg)
    return 0

if __name__=='__main__':
    try:raise SystemExit(main())
    except Exception as error:
        try:
            cfg=config();day=datetime.now().strftime('%Y-%m-%d')
            record_failure(cfg,'launcher-'+day,day,{'status':'needs-attention','stores':{},'games':[]},'Server launcher error: '+type(error).__name__)
        except Exception:pass
        raise SystemExit(1)
