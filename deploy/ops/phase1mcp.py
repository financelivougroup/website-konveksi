import subprocess,json,sys,re,os
SSH="ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -i /home/ubuntu/.ssh/id_ed25519_tencent ubuntu@100.107.136.114".split()
def call(q,live=False):
 data=json.dumps(dict(jsonrpc='2.0',id=1,method='tools/call',params={'name':'execute_sql','arguments':{'query':q}})).encode()
 url='http://172.22.0.9:3000/api/mcp' if live else 'http://127.0.0.1:54421/mcp'
 cmd=['curl','-fsS','--max-time','65','-H','Content-Type: application/json','-H','Accept: application/json, text/event-stream','--data-binary','@-',url]
 if live:
  import shlex
  cmd=SSH+[shlex.join(cmd)]
 raw=subprocess.check_output(cmd,input=data,timeout=75).decode().split('data: ',1)[-1];o=json.loads(raw)['result']; x=json.loads(o['content'][0]['text']);
 if 'error' in x: raise ValueError(x['error']['message'][:175]);
 return json.loads(x['result'].splitlines()[3])
