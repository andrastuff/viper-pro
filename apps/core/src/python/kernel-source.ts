/** Trusted protocol worker; user code is native/container code, not a Python security sandbox. */
export const KERNEL_SOURCE = String.raw`
import sys,os,json,io,contextlib,traceback
marker,root,working,limit,memory=sys.argv[1],sys.argv[2],sys.argv[3],int(sys.argv[4]),int(sys.argv[5])
protocol=sys.stdout
os.chdir(working)
sys.path.insert(0,root)
sys.path.insert(0,working)
enforced=False
if sys.platform.startswith('linux'):
 try:
  import resource
  resource.setrlimit(resource.RLIMIT_AS,(memory*1024*1024,memory*1024*1024))
  enforced=True
 except (ImportError,ValueError,OSError): pass
class Bounded(io.TextIOBase):
 def __init__(self): self.value='';self.truncated=False
 def write(self,text):
  data=str(text).encode('utf8',errors='replace');remaining=max(0,limit-len(self.value.encode('utf8')))
  self.value+=data[:remaining].decode('utf8',errors='ignore');self.truncated|=len(data)>remaining
  return len(text)
 def flush(self): pass
 def isatty(self): return False
scope={'__name__':'__main__'}
def reply(value):
 protocol.write(marker+json.dumps(value,ensure_ascii=True,allow_nan=False)+chr(10));protocol.flush()
reply({'type':'ready','memoryLimitEnforced':enforced})
for line in sys.stdin:
 try:
  request=json.loads(line)
  output,error=Bounded(),Bounded();ok=True
  scope['VIPER_PARAMS']=request.get('params',{})
  scope['__file__']=request.get('filename','<viper>')
  os.chdir(working)
  parent=os.path.dirname(scope['__file__'])
  if parent and parent not in sys.path: sys.path.insert(0,parent)
  with contextlib.redirect_stdout(output),contextlib.redirect_stderr(error):
   try: exec(compile(request['code'],scope['__file__'],'exec'),scope,scope)
   except SystemExit as leaving:
    if leaving.code not in (None,0): ok=False;error.write(traceback.format_exc(limit=6))
   except BaseException:
    ok=False;error.write(traceback.format_exc(limit=6))
  reply({'type':'result','id':request['id'],'ok':ok,'stdout':output.value,'stderr':error.value,
         'truncated':output.truncated or error.truncated})
 except BaseException as failure:
  reply({'type':'fatal','message':type(failure).__name__})
`;
