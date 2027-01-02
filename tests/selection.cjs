// Exercise the actual selection functions with a controlled clock, independently
// of live-source checks. No production timer or position data is changed.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('public/tv/app.js','utf8');
function fn(name){const start=source.indexOf('function '+name+'(');assert(start>=0);let braces=0,open=source.indexOf('{',start);for(let i=open;i<source.length;i++){if(source[i]==='{')braces++;if(source[i]==='}'&&!--braces)return source.slice(start,i+1)}}
const flight={icao24:'abc123',callsign:'TEST1',geo:{d:12}},pin={id:'pin1',callsign:'TEST1',status:'live'};
const values=new Map();const c=vm.createContext({Date:{now:()=>clock},localStorage:{setItem:(k,v)=>values.set(k,v)},flights:[flight],byId:new Map([['abc123',flight]]),own:[pin],ownById:{pin1:pin},ownSel:'',ownUntil:0,ownLast:'',ownShown:0,manual:'',manualAt:0,selected:'',nextAt:0,page:0,userMode:'auto',rangeKm:125,id:a=>a.icao24,token:v=>String(v||'').toUpperCase(),routeState:()=>({ready:true}),render:()=>{}});let clock=1000;
for(const name of ['remember','overview','pinnedFlight','airborneOwn','nextOwn','showOwn','selection','selectOwn','select'])vm.runInContext(fn(name),c);
c.selectOwn('pin1');for(clock of [121001,901000,86401000]){c.selection();assert.equal(c.ownSel,'pin1');assert.equal(c.userMode,'own')}
assert.equal(JSON.parse(values.get('overhead-selection')).id,'pin1');
c.overview();assert.equal(c.userMode,'overview');assert.equal(c.ownSel,'');clock+=200000;c.selection();assert.equal(c.ownSel,'');
c.select('abc123');assert.equal(c.userMode,'own','Radar selection of a pinned flight uses its tracked map');
c.own=[];c.select('abc123');for(clock of [90000000,180000000]){c.selection();assert.equal(c.selected,'abc123');assert.equal(c.userMode,'flight')}
c.byId=new Map();c.flights=[];c.selection();assert.equal(c.manual,'abc123','Loss of signal must not release the explicit selection');
c.selectOwn('pin1');c.ownById={};c.ownState='on';c.selection();assert.equal(c.userMode,'overview','Removing a pin returns to overview');
console.log('Selection: manual and pinned hold, overview, missing signal, removed pin, persistence passed');
