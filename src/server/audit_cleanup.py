"""Read-only audit of browser cleanup in sibling server apps; never changes them."""
import json,re,os
from pathlib import Path
from common import ROOT,DATA,atomic_json

def audit(root):
    excluded={'data','credentials','.git','node_modules','venv','.venv','__pycache__'}
    extensions={'.py','.pyw','.ps1','.bat','.cmd','.vbs','.js','.cs'}
    findings=[];count=0
    for project in root.iterdir():
        if not project.is_dir() or project==ROOT:continue
        for folder,dirs,files in os.walk(project):
            dirs[:]=[name for name in dirs if name not in excluded and not Path(folder,name).is_symlink()]
            for name in files:
                file=Path(folder,name)
                if file.suffix.lower() not in extensions:continue
                count+=1
                try:lines=file.read_text(encoding='utf-8-sig',errors='replace').splitlines()
                except OSError:continue
                for number,line in enumerate(lines,1):
                    if re.search(r'taskkill|Stop-Process|killall|pkill|\.close\(|\.kill\(|\.terminate\(',line,re.I):
                        global_kill=bool(re.search(r'(taskkill.*?/IM\s+["\x27]?chrome|Stop-Process.*?-Name\s+["\x27]?chrome|(?:pkill|killall).*?chrome)',line,re.I))
                        findings.append({'file':str(file.relative_to(root)),'line':number,'globalChromeKill':global_kill,'code':line.strip()[:300]})
    return {'filesScanned':count,'globalChromeKills':[f for f in findings if f['globalChromeKill']],'cleanupReferences':findings}

if __name__=='__main__':
    result=audit(ROOT.parent);atomic_json(DATA/'chrome-cleanup-audit.json',result)
    print(json.dumps({'filesScanned':result['filesScanned'],'globalChromeKills':result['globalChromeKills'],'cleanupReferences':len(result['cleanupReferences'])}))
