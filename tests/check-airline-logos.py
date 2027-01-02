"""Every registered airline must have an actual bundled, valid logo asset."""
import base64,hashlib,json,re,subprocess
from pathlib import Path
script="const fs=require('fs'),vm=require('vm');let c={window:{}};for(const f of ['catalog','brands'])vm.runInNewContext(fs.readFileSync('public/tv/'+f+'.js','utf8'),c);console.log(JSON.stringify({pack:c.window.OVERHEAD_BRANDS,seeds:Object.keys(c.window.OVERHEAD_CATALOG.BRAND_SEED)}))"
data=json.loads(subprocess.check_output(['node','-e',script],text=True));pack=data['pack'];manifest=json.loads(Path('public/tv/airline-brands-manifest.json').read_text())
registered=set(re.findall(r'"([A-Z]{3})"',Path('src/lib/airlineCodes.ts').read_text()))|set(re.findall(r'^  ([A-Z]{3}):',Path('src/lib/airlines.ts').read_text(),re.M))
missing=sorted(registered-set(pack['logos'])-set(data['seeds']));assert not missing,missing
for code,uri in pack['logos'].items():
 assert uri.startswith('data:image/png;base64,'),code
 raw=base64.b64decode(uri.split(',')[1],validate=True)
 assert raw.startswith(b'\x89PNG\r\n\x1a\n') and hashlib.sha256(raw).hexdigest()==manifest['assets'][code]['sha256'],code
report={'registeredAirlines':len(registered),'additionalBundledAssets':len(pack['logos']),'existingSeedAssets':len(data['seeds']),'missing':missing,'sourceCommit':manifest['sourceCommit']}
out=Path('coverage/live-tv');out.mkdir(parents=True,exist_ok=True);(out/'logo-coverage.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report))
