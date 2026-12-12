"""Verify the compiled host refuses an unexpected caller without emitting protocol noise."""
import json,subprocess,sys,tempfile,shutil,struct,threading
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'server'))
from common import DATA,NO_WINDOW,atomic_json,config
cfg=config()
result=subprocess.run([str(DATA/'FreeGamesClaimNative.exe'),'chrome-extension://'+cfg['extension_id']+'/'],input=b'',capture_output=True,creationflags=NO_WINDOW,timeout=30)
assert result.returncode==3, 'Native host did not reject an unauthorized parent'
assert result.stdout==b'', 'Native host emitted unexpected output'
folder=Path(tempfile.mkdtemp(dir=DATA,prefix='native-wrapper-smoke-')).resolve()
if not folder.is_relative_to(DATA.resolve()):raise RuntimeError('Unexpected temporary test folder')
try:
    (folder/'data').mkdir();(folder/'src/server').mkdir(parents=True)
    shutil.copy2(DATA/'FreeGamesClaimNative.exe',folder/'data/FreeGamesClaimNative.exe')
    (folder/'data/server-config.json').write_text(json.dumps({'python':cfg['python']}))
    # A temporary echo peer tests wrapper transport, never the registered production host.
    (folder/'src/server/native_host.py').write_text('import sys,struct\nh=sys.stdin.buffer.read(4)\nn=struct.unpack("<I",h)[0]\nb=sys.stdin.buffer.read(n)\nsys.stdout.buffer.write(h+b)\nsys.stdout.buffer.flush()\nsys.stdin.buffer.read()\n')
    child=subprocess.Popen([str(folder/'data/FreeGamesClaimNative.exe'),'chrome-extension://'+cfg['extension_id']+'/'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=NO_WINDOW)
    raw=json.dumps({'type':'transport-test'}).encode();frame=struct.pack('<I',len(raw))+raw
    child.stdin.write(frame);child.stdin.flush();received=[]
    reader=threading.Thread(target=lambda:received.append(child.stdout.read(len(frame))),daemon=True);reader.start();reader.join(10)
    child.stdin.close()
    child.wait(timeout=10)
    assert received==[frame], 'Native wrapper failed to stream a frame before stdin EOF'
    assert child.returncode==0, 'Native wrapper echo peer did not exit cleanly'
finally:shutil.rmtree(folder)
record={'unexpectedParentRefused':True,'exitCode':result.returncode,'stdoutEmpty':True,'protocolStreamedWithoutEOF':True}
atomic_json(DATA/'native-host-smoke-check.json',record)
print(json.dumps(record))
