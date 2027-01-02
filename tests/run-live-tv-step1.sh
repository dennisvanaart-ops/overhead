#!/bin/bash
set -euo pipefail
umask 077
[[ "$(id -un)" == filterlabrunner ]]
[[ "${RUNNER_NAME:-}" == overhead-mac-xcode273 ]]
export PATH="$HOME/tools/node24/bin:$PATH"
export OVERHEAD_TEST_DIR
OVERHEAD_TEST_DIR=$(mktemp -d "${RUNNER_TEMP:-/private/tmp}/overhead-live.XXXXXX")
export OVERHEAD_TEST_OUTPUT="$PWD/coverage/live-tv"
mkdir -p "$OVERHEAD_TEST_OUTPUT"
node --version
python3 tests/check-airline-logos.py
npm install --no-audit --no-fund > "$OVERHEAD_TEST_DIR/install.log" 2>&1
npm install --prefix "$OVERHEAD_TEST_DIR/tooling" --no-audit --no-fund playwright@1.66.1 > "$OVERHEAD_TEST_DIR/tools-install.log" 2>&1
node tests/screen-pairing.cjs
python3 tests/nest-screen.py
export OVERHEAD_PLAYWRIGHT="$OVERHEAD_TEST_DIR/tooling/node_modules/playwright"
export OVERHEAD_DATA_DIR="$OVERHEAD_TEST_DIR/data"
export OVERHEAD_TEST_TRACE="$OVERHEAD_TEST_DIR/upstream.jsonl"
export FR24_API_TOKEN=''
export OVERHEAD_OWN_KEY=''

printf '%s' "$OVERHEAD_OWN_KEY" > "$OVERHEAD_TEST_DIR/key"
export NODE_OPTIONS="--require $PWD/tests/trace-upstream.cjs"
node -e 'const{spawn}=require("node:child_process");const fs=require("node:fs");const log=fs.openSync(process.env.OVERHEAD_TEST_DIR+"/server.log","a");const child=spawn("npm",["run","dev","--","--hostname","127.0.0.1","--port","3294"],{env:process.env,detached:true,stdio:["ignore",log,log]});fs.writeFileSync(process.env.OVERHEAD_TEST_DIR+"/server.pid",String(child.pid));child.unref()'
cleanup() {
  if [[ -f "$OVERHEAD_TEST_DIR/server.pid" ]]; then kill -TERM -- "-$(cat "$OVERHEAD_TEST_DIR/server.pid")" 2>/dev/null || true; fi
  # Only the disposable test key is removed; no user app/storage is touched.
  rm -f "$OVERHEAD_TEST_DIR/key"
}
trap cleanup EXIT INT TERM
for ((i=0;i<30;i++)); do if curl -fsS http://127.0.0.1:3294/tv/index.html -o /dev/null; then break; fi; sleep 1; done
npx tsc --noEmit > "$OVERHEAD_TEST_OUTPUT/typecheck.txt" 2>&1
python3 scripts/build_tv.py --skip-package --api-origin http://127.0.0.1:3294 --output "$OVERHEAD_TEST_DIR/native"
export OVERHEAD_NATIVE_INDEX="$OVERHEAD_TEST_DIR/native/app/index.html"
export OVERHEAD_NEST_INDEX="$OVERHEAD_TEST_DIR/nest.html"
python3 - <<'NEST'
import importlib.util,os,pathlib
spec=importlib.util.spec_from_file_location('adapter','scripts/nest_fixed_view.py')
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
pathlib.Path(os.environ['OVERHEAD_NEST_INDEX']).write_text(module.build_html('public/tv'))
NEST
node tests/live-tv-step1.cjs
python3 - <<'PY'
import json,os
from pathlib import Path
out=Path(os.environ['OVERHEAD_TEST_OUTPUT']);state=json.loads((out/'browser-status.json').read_text())
rows=[json.loads(l) for l in Path(os.environ['OVERHEAD_TEST_TRACE']).read_text().splitlines()]
start,end=state['monitorStart'],state['monitorEnd']; rows=[x for x in rows if start<=x['at']<=end]
report={'account':os.environ['USER'],'runner':os.environ['RUNNER_NAME'],'measuredSeconds':(end-start)/1000,'completeTenMinutes':end-start>=600000,'requiredSeconds':int(os.environ.get('OVERHEAD_TEST_DURATION_SECONDS','600')),'sources':{}}
for host,minimum in [('opendata.adsb.fi',2),('adsb.im',35)]:
 times=sorted(int(x['monoNs']) for x in rows if x['host']==host and x['event']=='start')
 intervals=[(b-a)/1_000_000_000 for a,b in zip(times,times[1:])]
 errors=[{'status':x['status'],'at':x['at']} for x in rows if x['host']==host and x['event']=='response' and 400<=x['status']<500]
 report['sources'][host]={'requests':len(times),'minimumIntervalSeconds':min(intervals,default=None),'minimumRequiredSeconds':minimum,'spacingPassed':all(t>=minimum for t in intervals),'http4xx':errors}
(out/'traffic-report.json').write_text(json.dumps(report,indent=2)+'\n')
(out/'upstream-sanitized.jsonl').write_text(''.join(json.dumps(x)+'\n' for x in rows))
print(json.dumps(report,indent=2))
assert report['measuredSeconds']>=report['requiredSeconds'],'Configured real-source window incomplete'
assert all(x['spacingPassed'] for x in report['sources'].values()),'Upstream rate interval violated; do not merge'
assert not state['pageErrors'],'JavaScript exceptions; do not merge'
PY
