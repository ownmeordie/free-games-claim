// Local development preview only; never packaged with the extension.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../extension');
const adapter=`const data={settings:{enabled:false,hours:6,stores:{epic:true,steam:true,gog:true}},records:{},health:{},activity:[]};globalThis.chrome={runtime:{async sendMessage(m){return m.action==='state'?{ok:true,state:data,run:{running:false}}:{ok:true};}},storage:{onChanged:{addListener(){}}}};`;
const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://127.0.0.1').pathname.slice(1)||'dashboard.html';
  if(name==='preview-adapter.js'){res.setHeader('content-type','application/javascript');res.end(adapter);return;}
  if(!['dashboard.html','style.css','core.js','ui.js','popup.html'].includes(name)){res.writeHead(404).end();return;}
  let body=fs.readFileSync(path.join(root,name));
  if(name.endsWith('.html'))body=Buffer.from(body.toString().replace('<script src="core.js">','<script src="preview-adapter.js"></script><script src="core.js">'));
  res.setHeader('content-type',name.endsWith('.html')?'text/html':name.endsWith('.css')?'text/css':'application/javascript');res.end(body);
});
server.listen(8786,'127.0.0.1',()=>console.log('Preview: http://127.0.0.1:8786'));
