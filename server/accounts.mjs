import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';

const roles = new Set(['staff','inventory','finance','supervisor','leader','gudang']);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export function valid(input) {
  if (!input || typeof input.password !== 'string' || input.password.trim().length < 12 || Buffer.byteLength(input.password)>72 || input.password.includes('\0')) return false;
  if (input.action==='reset') return Object.keys(input).length===3 && typeof input.userId==='string' && uuid.test(input.userId);
  return input.action==='create' && Object.keys(input).length===5 && roles.has(input.role) &&
    typeof input.username==='string' && /^[a-z][a-z0-9_]{2,39}$/.test(input.username) &&
    typeof input.displayName==='string' && input.displayName.trim().length>0 && input.displayName.length<=80 && !/[\x00-\x1f]/.test(input.displayName);
}

export function accounts({auth,rest,key,anon,origin,request=fetch}) {
  if (!key || !auth || !rest) throw Error('Missing server configuration');
  const limits=new Map();
  async function call(url,token,method='GET',data) {
    const headers={Authorization:`Bearer ${token}`,'Content-Type':'application/json'};
    if (anon) headers.apikey=token===key?key:anon;
    const res=await request(url,{method,headers,body:data && JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(10000)});
    if (!res.ok) throw Object.assign(Error('Upstream'),{status:res.status});
    return res.json();
  }
  return createServer(async(req,res)=>{
    // Di live halaman dan layanan ini beda domain; hanya domain aplikasi yang diizinkan browser.
    const cors=origin&&req.headers.origin===origin?{'Access-Control-Allow-Origin':origin,Vary:'Origin'}:{};
    function send(status,data){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',...cors});res.end(JSON.stringify(data));}
    const deny=()=>send(403,{error:'FORBIDDEN'});
    if(req.method==='OPTIONS'&&req.url==='/api/admin/accounts'&&cors.Vary){
      res.writeHead(204,{...cors,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'authorization, content-type','Access-Control-Max-Age':'600'});
      return res.end();
    }
    if(req.method!=='POST'||req.url!=='/api/admin/accounts'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) return deny();
    const token=req.headers.authorization?.match(/^Bearer ([\w.-]+)$/)?.[1];
    if(!token || token===key) return deny();
    try {
      // GoTrue verifies the bearer. A preview-only JWT is not a login session.
      const actor=await call(auth+'/user',token);
      const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
      if(!uuid.test(claims.session_id)||claims.sub!==actor.id||claims.role!=='authenticated') return deny();
      const access=await call(rest+'/rpc/dashboard_access_admin',token,'POST',{});
      if(!access.users.some(u=>u.id===actor.id&&u.base==='owner')) return deny();
      let body=''; req.setEncoding('utf8');
      for await(const chunk of req){body+=chunk;if(body.length>4096)return send(413,{error:'INVALID_INPUT'});}
      let input;
      try{input=JSON.parse(body);}catch{return send(400,{error:'INVALID_INPUT'});}
      if(!valid(input))return send(400,{error:'INVALID_INPUT'});
      const now=Date.now(),times=(limits.get(actor.id)||[]).filter(t=>now-t<60000);
      if(times.length>=10)return send(429,{error:'RATE_LIMITED'});
      limits.set(actor.id,[...times,now]);
      const {username,displayName,role,password,userId}=input;
      const admin=auth+'/admin/users';
      let id;
      if(input.action==='create'){
        if(access.users.some(u=>u.username.toLowerCase()===username))return send(409,{error:'CONFLICT'});
        const created=await call(admin,key,'POST',{email:username+'@konveksi.local',password,email_confirm:true,role:'authenticated',app_metadata:{dashboard_provision:{username,displayName:displayName.trim(),role,actor:actor.id}}});
        id=created.id;
        const after=await call(rest+'/rpc/dashboard_access_admin',token,'POST',{});
        const saved=after.users.find(u=>u.id===id&&u.username===username);
        const base=role==='leader'?'supervisor':role==='gudang'?'staff':role;
        if(!saved || saved.base!==base || (role==='leader'&&!after.roles.some(r=>r.id===saved.custom&&r.builtin&&r.name==='Leader')) ||
          (role==='gudang'&&!after.roles.some(r=>r.id===saved.custom&&r.builtin&&r.roleKey==='gudang')))throw Error('Profile mismatch');
      }else{
        const target=access.users.find(u=>u.id===userId);
        if(!target || !roles.has(target.base) || userId===actor.id)return deny();
        const saved=await call(admin+'/'+userId,key,'PUT',{password});
        if(saved.id!==userId)throw Error('Reset mismatch');
        id=userId;
      }
      console.info(JSON.stringify({actor:actor.id,action:input.action,target:id}));
      return send(200,{ok:true,id});
    } catch(e){
      if(e.status===403||e.status===401)return deny();
      if(e.status===422||e.status===400)return send(400,{error:'INVALID_INPUT'});
      if(e.status===429)return send(429,{error:'RATE_LIMITED'});
      return send(503,{error:'UNAVAILABLE'});
    }
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const {AUTH_URL,REST_URL,SERVICE_KEY,ANON_KEY,WEB_ORIGIN}=process.env;
  accounts({auth:AUTH_URL,rest:REST_URL,key:SERVICE_KEY,anon:ANON_KEY,origin:WEB_ORIGIN}).listen(54439,'127.0.0.1');
}
