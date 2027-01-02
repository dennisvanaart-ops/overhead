"""Build the fixed Samsung layout from public/tv, without deploying the backend."""
import argparse
from pathlib import Path
import shutil
import subprocess
import xml.etree.ElementTree as ET

parser=argparse.ArgumentParser()
parser.add_argument('--output',type=Path,required=True)
parser.add_argument('--profile',default='ThuisTV')
parser.add_argument('--skip-package',action='store_true')
parser.add_argument('--api-origin',default='https://overhead-production-30cb.up.railway.app')
a=parser.parse_args()
repo=Path(__file__).resolve().parents[1]
out=a.output.resolve()
app=out/'app'
if app.exists():raise SystemExit('Output app directory already exists; preserve it and use a new directory.')
out.mkdir(parents=True,exist_ok=True)
shutil.copytree(repo/'public/tv',app,ignore=shutil.ignore_patterns('*.md'))
shutil.copytree(repo/'tizen-tv/images',app/'images')
for name in ['config.xml','tizen-return.js']:shutil.copy2(repo/'tizen-tv'/name,app/name)
p=app/'app.js';source=p.read_text()
assert source.count("var api='/api/aircraft?")==1
assert a.api_origin.startswith(('http://127.0.0.1:', 'https://overhead-production-30cb.up.railway.app'))
p.write_text(source.replace("var api='/api/aircraft?","var api='"+a.api_origin+"/api/aircraft?",1).replace("'/api/own-flights","'"+a.api_origin+"/api/own-flights"))
p=app/'index.html';source=p.read_text();assert 'data-range="125"' in source
p.write_text(source.replace('</body>','<script src="tizen-return.js"></script></body>'))
if a.skip_package:
    print('Native fixed bundle prepared without signing or installation')
    raise SystemExit(0)
tizen=Path.home()/'tizen-studio/tools/ide/bin/tizen'
subprocess.run([str(tizen),'build-web','--',str(app)],check=True)
subprocess.run([str(tizen),'package','-t','wgt','-s',a.profile,'--',str(app/'.buildResult')],check=True)
version=ET.parse(app/'config.xml').getroot().attrib['version']
shutil.copy2(app/'.buildResult/Overhead.wgt',out/('Overhead-'+version+'-vast.wgt'))
print('Built fixed TV layout '+version+' using existing signing profile '+a.profile)
