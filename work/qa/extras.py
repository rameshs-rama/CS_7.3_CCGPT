"""Supplementary V7.4 journeys. Run in a working copy of the evidence pack."""
from repeat import root,env,node
import subprocess
for name in ('closure','channel-controls','knowledge'):
    subprocess.run([node,'new/'+name+'.mjs'],cwd=root,env=env,check=True)
    print('Passed',name,flush=True)
