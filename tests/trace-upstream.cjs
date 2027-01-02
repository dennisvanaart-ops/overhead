const dc=require('node:diagnostics_channel'),fs=require('node:fs');
const ids=new WeakMap();let serial=0;
function match(request){try{return /(^|\.)(adsb\.fi|adsb\.im|adsb\.lol|adsbdb\.com)$/.test(new URL(request.origin).hostname)}catch{return false}}
function write(row){fs.appendFileSync(process.env.OVERHEAD_TEST_TRACE,JSON.stringify({at:Date.now(),monoNs:process.hrtime.bigint().toString(),pid:process.pid,...row})+'\n',{mode:0o600})}
dc.channel('undici:request:create').subscribe(({request})=>{if(!match(request))return;const id=process.pid+'-'+(++serial);ids.set(request,id);write({event:'start',id,host:new URL(request.origin).hostname,method:request.method,kind:request.path.includes('/lat/')?'radar':request.path.includes('routeset')?'routeset':request.path.includes('/callsign/')?'callsign':request.path.includes('/reg/')?'registration':'lookup'})});
dc.channel('undici:request:headers').subscribe(({request,response})=>{const id=ids.get(request);if(id)write({event:'response',id,host:new URL(request.origin).hostname,status:response.statusCode})});
dc.channel('undici:request:error').subscribe(({request,error})=>{const id=ids.get(request);if(id)write({event:'error',id,host:new URL(request.origin).hostname,code:error.code||error.name})});
