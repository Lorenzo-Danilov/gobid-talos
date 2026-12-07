import os,pty,subprocess,tempfile,select,time,fcntl,termios,struct,signal,shutil,re
from pathlib import Path
repo=str(Path(__file__).resolve().parent.parent)
root=tempfile.mkdtemp(prefix='talos-workspace-pty-');first=os.path.join(root,'first-project');second=os.path.join(root,'second-project');os.mkdir(first);os.mkdir(second)
master,slave=pty.openpty();fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',32,120,0,0))
env=os.environ.copy();env.update(TALOS_NO_LOGIN='1',TALOS_NO_ONBOARDING='1',TALOS_NO_GLOBAL_CONFIG='1',TALOS_CONFIG_DIR=os.path.join(root,'config'),TALOS_DEFAULT_TRUST='deny',TALOS_WORKSPACE_SESSIONS='0',TALOS_COMPUTER_USE='0',TALOS_MODELS_DEV='0',TALOS_AUTO_TITLE='0',TERM='xterm-256color')
p=subprocess.Popen([shutil.which('bun') or 'bun','src/index.ts','--cwd',first],cwd=repo,env=env,stdin=slave,stdout=slave,stderr=slave,start_new_session=True);os.close(slave)
raw=''
def wait_for(text,timeout=12):
 global raw
 end=time.monotonic()+timeout
 while time.monotonic()<end:
  if text in raw:return
  ready,_,_=select.select([master],[],[],.1)
  if ready:
   try:raw+=os.read(master,100000).decode('utf8','replace')
   except OSError:break
  if p.poll() is not None:break
 raise RuntimeError('Missing '+text+'; last screen: '+re.sub(r'\x1b\[[0-9;?]*[A-Za-z]','',raw[-3500:]))
try:
 wait_for('GOBIDGROUP');os.write(master,('/cd '+second+'\r').encode());wait_for('Apri un nuovo workspace');raw='';os.write(master,b'\x1b[B\r');wait_for('second-project');raw='';os.write(master,b'/workspace\r');wait_for(second);print('PASS: /cd confirms, recreates the TUI and /workspace shows the new project')
finally:
 try:os.killpg(p.pid,signal.SIGTERM)
 except ProcessLookupError:pass
 try:p.wait(timeout=4)
 except subprocess.TimeoutExpired:os.killpg(p.pid,signal.SIGKILL);p.wait()
 os.close(master);shutil.rmtree(root)
