"""Chrome native-messaging host: no sockets, credentials, cookies, or arbitrary commands."""
import json, os, queue, struct, sys, threading, time
from common import DATA, atomic_json, authorized_native_parent, config, read_json, status

MAX_MESSAGE=512*1024
def read_message(stream):
    header=stream.read(4)
    if not header:return None
    if len(header)!=4:raise ValueError('Truncated native header')
    length=struct.unpack('<I',header)[0]
    if length<2 or length>MAX_MESSAGE:raise ValueError('Invalid native message size')
    body=stream.read(length)
    if len(body)!=length:raise ValueError('Truncated native message')
    return json.loads(body.decode('utf-8'))

def write_message(stream, value):
    raw=json.dumps(value,ensure_ascii=False).encode('utf-8')
    if len(raw)>MAX_MESSAGE:raise ValueError('Native result too large')
    stream.write(struct.pack('<I',len(raw))+raw);stream.flush()

def safe_summary(value):
    if not isinstance(value,dict):raise ValueError('Missing result')
    allowed=('completed','needs-attention','paused','setup-required')
    if value.get('status') not in allowed:raise ValueError('Unexpected result status')
    def clean(text):
        import re
        return re.sub(r'https?://\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,}','[redacted]',str(text or ''),flags=re.I)[:240]
    stores={}
    for key,item in (value.get('stores') or {}).items():
        if key not in ('epic','steam','gog') or not isinstance(item,dict):continue
        stores[key]={'status':clean(item.get('status')),'note':clean(item.get('note')),'signedIn':item.get('signedIn') if isinstance(item.get('signedIn'),bool) else None}
    games=[{'store':g['store'],'title':clean(g.get('title')),'status':clean(g.get('status')),'note':clean(g.get('note'))} for g in value.get('games',[])[:250] if isinstance(g,dict) and g.get('store') in ('epic','steam','gog')]
    return {'status':value['status'],'stores':stores,'games':games}

def main():
    cfg=config()
    origin=sys.argv[1] if len(sys.argv)>1 else ''
    if origin.rstrip('/')!='chrome-extension://'+cfg['extension_id']:return 2
    if not authorized_native_parent(cfg,os.getppid()):return 3
    incoming=queue.Queue()
    def receive():
        try:
            while True:
                message=read_message(sys.stdin.buffer);incoming.put(message)
                if message is None:return
        except Exception:incoming.put(None)
    threading.Thread(target=receive,daemon=True).start()
    enabled=False;last_sent=None;hello=False
    while True:
        try:message=incoming.get(timeout=1)
        except queue.Empty:message={}
        if message is None:return 0
        if message.get('type')=='state':
            hello=True;enabled=message.get('enabled') is True
            atomic_json(DATA/'extension-ready.json',{'enabled':enabled,'version':str(message.get('version',''))[:30],'connectedAt':time.time(),'originVerified':True,'profileVerified':True})
            if (read_json(DATA/'run-request.json',{}) or {}).get('mode')=='setup':
                status({'state':'ready' if enabled else 'setup-required','message':'Daily claiming is enabled for 12:15 Eastern.' if enabled else 'The extension is installed. Sign in to each store, then enable daily claiming.'})
        request=read_json(DATA/'run-request.json',{})
        active=request.get('mode')=='run' and time.time()-request.get('createdAt',0)<3600
        if hello and active and request.get('runId')!=last_sent:
            last_sent=request['runId']
            write_message(sys.stdout.buffer,{'type':'run','runId':last_sent,'closeOnSuccess':True})
        if message.get('type')=='complete' and active and message.get('runId')==request.get('runId')==last_sent:
            result={'runId':last_sent,'finishedAt':time.time(),'summary':safe_summary(message.get('summary'))}
            atomic_json(DATA/'daily-result.json',result)
            write_message(sys.stdout.buffer,{'type':'result-saved','runId':last_sent})

if __name__=='__main__':
    try:raise SystemExit(main())
    except Exception:raise SystemExit(1) # Never emit traceback, credentials or protocol noise to stdout.
