import contextlib,importlib.machinery,importlib.util,io,json,struct,sys,tempfile,unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch
SERVER=Path(__file__).resolve().parents[1]/'server'
sys.path.insert(0,str(SERVER))
import common,native_host
loader=importlib.machinery.SourceFileLoader('fgc_runner',str(SERVER/'runner.pyw'))
spec=importlib.util.spec_from_loader(loader.name,loader);runner=importlib.util.module_from_spec(spec);loader.exec_module(runner)

class ServerTests(unittest.TestCase):
    def test_profile_argument_forms(self):
        expected=r'C:\Apps\Free Games\data\chrome-profile'
        for command in [f'chrome.exe --user-data-dir "{expected}" --new-window',f'chrome.exe "--user-data-dir={expected}" --new-window']:
            self.assertEqual(common.profile_arg(command),expected)
        self.assertIsNone(common.profile_arg('chrome.exe --profile-directory Default'))

    def test_only_exact_profile_is_owned(self):
        cfg={'profile':r'C:\Apps\Free Games\data\chrome-profile'}
        rows=[{'ProcessId':1,'Name':'chrome.exe','CommandLine':'chrome.exe --user-data-dir "'+cfg['profile']+'"'},
              {'ProcessId':2,'Name':'chrome.exe','CommandLine':'chrome.exe --user-data-dir "'+cfg['profile']+'-other"'},
              {'ProcessId':3,'Name':'chrome.exe','CommandLine':'chrome.exe'},
              {'ProcessId':4,'Name':'chrome.exe','CommandLine':'chrome.exe --type=renderer --user-data-dir "'+cfg['profile']+'"'}]
        self.assertEqual([p['ProcessId'] for p in common.owned_roots(cfg,rows)],[1])

    @unittest.skipUnless(sys.platform=='win32','Windows Chrome startup flags')
    def test_launch_uses_single_equals_style_profile_switch(self):
        with tempfile.TemporaryDirectory() as folder,patch.object(common,'owned_roots',return_value=[]),patch.object(common.subprocess,'Popen') as launch:
            cfg={'profile':str(Path(folder)/'profile with spaces'),'chrome':'chrome.exe','extension_id':'a'*32}
            common.launch_chrome(cfg)
            args=launch.call_args.args[0]
            self.assertIn('--user-data-dir='+cfg['profile'],args)
            self.assertNotIn('--user-data-dir',args)
            self.assertIn('--disable-background-mode',args)

    def test_native_parent_requires_dedicated_chrome_ancestry(self):
        cfg={'profile':r'C:\Apps\Free Games\data\chrome-profile'}
        rows=[{'ProcessId':1,'ParentProcessId':9,'Name':'chrome.exe','CommandLine':'chrome.exe --user-data-dir "'+cfg['profile']+'"'},
              {'ProcessId':2,'ParentProcessId':1,'Name':'FreeGamesClaimNative.exe','CommandLine':'native'},
              {'ProcessId':3,'ParentProcessId':2,'Name':'python.exe','CommandLine':'python native_host.py'}]
        self.assertTrue(common.authorized_native_parent(cfg,2,rows))
        rows[0]['CommandLine']='chrome.exe'
        self.assertFalse(common.authorized_native_parent(cfg,2,rows))
        self.assertFalse(common.authorized_native_parent(cfg,99,rows))

    def test_daily_cutoff_and_once_per_day(self):
        self.assertFalse(runner.due(datetime(2026,12,12,12,14),None,True))
        self.assertTrue(runner.due(datetime(2026,12,12,12,15),None,True))
        self.assertTrue(runner.due(datetime(2026,12,12,18), '2026-12-11',True))
        self.assertFalse(runner.due(datetime(2026,12,12,18),'2026-12-12',True))
        self.assertFalse(runner.due(datetime(2026,12,12,18),None,False))

    def test_native_protocol_round_trip_and_size_limit(self):
        stream=io.BytesIO();native_host.write_message(stream,{'type':'test','title':'é'});stream.seek(0)
        self.assertEqual(native_host.read_message(stream),{'type':'test','title':'é'})
        for value in [b'\x01',struct.pack('<I',native_host.MAX_MESSAGE+1),struct.pack('<I',10)+b'{}']:
            with self.assertRaises(ValueError):native_host.read_message(io.BytesIO(value))

    def test_native_summary_drops_cookies_tokens_and_unknown_stores(self):
        value=native_host.safe_summary({'status':'needs-attention','cookies':'secret','token':'secret','stores':{'steam':{'status':'signed-out','note':'https://secret.test/?token=secret','cookies':'secret'},'other':{}},'games':[]})
        self.assertNotIn('cookies',json.dumps(value));self.assertNotIn('secret',json.dumps(value));self.assertNotIn('other',value['stores'])
        with self.assertRaises(ValueError):native_host.safe_summary({'status':'execute'})

    def test_email_deduplicates_and_retries_failed_send(self):
        with tempfile.TemporaryDirectory() as folder,patch.object(common,'DATA',Path(folder)):
            sent=[]
            def sender(*args,**kwargs):sent.append(args)
            self.assertTrue(common.notify({},'one','subject','body',sender))
            self.assertTrue(common.notify({},'one','subject','body',sender))
            self.assertEqual(len(sent),1)
            def fail(*args,**kwargs):raise OSError('sensitive detail')
            self.assertFalse(common.notify({},'two','subject','body',fail))
            self.assertNotIn('sensitive detail',(Path(folder)/'notifications.json').read_text())
            with patch.object(common.time,'time',return_value=common.time.time()+901):self.assertTrue(common.notify({},'two','subject','body',sender))

    def test_status_escapes_store_and_error_text(self):
        with tempfile.TemporaryDirectory() as folder,patch.object(common,'DATA',Path(folder)):
            common.status({'state':'needs-attention','message':'<script>bad</script>','summary':{'stores':{'steam':{'note':'<img onerror=bad>'}}}})
            content=(Path(folder)/'status.html').read_text()
            self.assertNotIn('<script>',content);self.assertNotIn('<img',content)

    def test_supervisor_does_not_launch_when_not_enabled(self):
        with tempfile.TemporaryDirectory() as folder,patch.object(runner,'DATA',Path(folder)),patch.object(runner,'runner_lock',return_value=contextlib.nullcontext(True)),patch.object(runner,'status'),patch.object(runner,'launch_chrome') as launch:
            self.assertEqual(runner.run_daily({}),0);launch.assert_not_called()

    def test_no_global_or_forced_browser_kill_in_supervisor(self):
        source=(SERVER/'common.py').read_text()+(SERVER/'runner.pyw').read_text()
        self.assertNotIn('taskkill',source);self.assertNotIn('Stop-Process',source);self.assertNotIn('.kill(',source)

if __name__=='__main__':unittest.main()
