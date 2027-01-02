"""Rebuild the offline logo pack from the pinned, hash-checked manifest."""
import argparse,base64,concurrent.futures,hashlib,json,struct,urllib.request
from pathlib import Path
root=Path(__file__).resolve().parents[1]
p=argparse.ArgumentParser();p.add_argument('--cache',type=Path,default=root/'.local/logo-downloads');a=p.parse_args();a.cache.mkdir(parents=True,exist_ok=True)
manifest=json.loads((root/'public/tv/airline-brands-manifest.json').read_text())
prefix='https://raw.githubusercontent.com/Jxck-S/airline-logos/'+manifest['sourceCommit']+'/'
def asset(item):
 code,meta=item;path=a.cache/(code+'.png');assert meta['source']==prefix+meta['path']
 if path.exists():data=path.read_bytes()
 else:
  req=urllib.request.Request(meta['source'],headers={'User-Agent':'Overhead-offline-logo-bundle'})
  with urllib.request.urlopen(req,timeout=25) as f:data=f.read(200001)
  path.write_bytes(data)
 assert len(data)==meta['bytes'] and hashlib.sha256(data).hexdigest()==meta['sha256'],code
 assert data.startswith(b'\x89PNG\r\n\x1a\n') and struct.unpack('>II',data[16:24])==(meta['width'],meta['height']),code
 return code,'data:image/png;base64,'+base64.b64encode(data).decode()
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:logos=dict(pool.map(asset,manifest['assets'].items()))
pack={k:manifest[k] for k in ['aliases','names','colors','iata']};pack['logos']=logos
(root/'public/tv/brands.js').write_text('// Generated from airline-brands-manifest.json; original assets, no runtime downloads.\nwindow.OVERHEAD_BRANDS='+json.dumps(pack,separators=(',',':'),ensure_ascii=False)+';\n')
print('Bundled '+str(len(logos))+' original airline logos; no runtime downloads')
