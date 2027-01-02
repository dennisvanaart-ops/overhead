(function(){
'use strict';
var LAT=51.92,LON=4.48, R=128, SCALE=R/50, CX=837,CY=285,MAP_W=1024,MAP_MIN_Y=12,MAP_MAX_Y=588;
var api='/api/aircraft?lat=51.92&lon=4.48&radius=50&routes=1&map=1', NS='http://www.w3.org/2000/svg';
var rangeKm=Number(document.body.getAttribute('data-range'));
var cat=window.OVERHEAD_CATALOG, models=cat.AIRCRAFT_CATALOG, aliases={}, ambiguous={};
var flights=[], byId=new Map(), markers=new Map(), buttons=new Map(), routes=new Map(), manual='', manualAt=0, selected='', nextAt=0, page=0, timer=0, busy=false, suspended=false, lastGood=0, failures=0;
var $=function(id){return document.getElementById(id)}, num=function(v){return typeof v==='number'&&isFinite(v)}, rad=function(v){return v*Math.PI/180}, text=function(id,s){var e=$(id);if(!e)return;s=String(s);if(e.textContent!==s)e.textContent=s}, id=function(a){return String(a.icao24||'').trim().toLowerCase()}, cs=function(a){return String(a.callsign||a.registration||a.icao24||'').trim().toUpperCase()};
var format=function(v,d){return num(v)?v.toLocaleString('nl-NL',{minimumFractionDigits:d||0,maximumFractionDigits:d||0}):'—'};
function geo(lat,lon){var p=rad(LAT),q=rad(lat),l=rad(lon-LON),v=Math.sin((q-p)/2)**2+Math.cos(p)*Math.cos(q)*Math.sin(l/2)**2,d=12742*Math.asin(Math.sqrt(Math.max(0,Math.min(1,v)))),b=Math.atan2(Math.sin(l)*Math.cos(q),Math.cos(p)*Math.sin(q)-Math.sin(p)*Math.cos(q)*Math.cos(l));return {x:CX+Math.sin(b)*d*SCALE,y:CY-Math.cos(b)*d*SCALE,d:d,b:(b*180/Math.PI+360)%360};}
function node(name,attrs,parent){var n=document.createElementNS(NS,name);Object.keys(attrs||{}).forEach(function(k){n.setAttribute(k,attrs[k])});if(parent)parent.appendChild(n);return n;}
function token(v){return String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,160)}
Object.keys(models).forEach(function(k){var d=models[k];d.aliases.concat(d.name).forEach(function(n){var t=token(n);if(t.length<4)return;if(aliases[t]&&aliases[t]!==k)ambiguous[t]=true;aliases[t]=k})});Object.keys(ambiguous).forEach(function(k){delete aliases[k]});
function visual(a){var raw=a.aircraftType||(a.detail||{}).aircraftType||'',t=token(raw),code;
if(models[t])code=t;else if(aliases[t]&&!/^(E175|EMBRAERE175)$/.test(t))code=aliases[t];
var stripped=t.replace(/^(AIRBUSHELICOPTERS|AIRBUS|BOEING|EMBRAER|BOMBARDIER|EUROCOPTER|MCDONNELLDOUGLAS|CESSNA|PILATUS|BEECHCRAFT|BEECH|DASSAULT|FOKKER|SIKORSKY|LEONARDO|DEHAVILLANDCANADA|DEHAVILLAND)/,'');
if(!code){code=models[stripped]?stripped:aliases[stripped];if(!code)cat.RULES.some(function(r){if(models[r[1]]&&new RegExp(r[0]).test(stripped)){code=r[1];return true}return false})}
if(code&&models[code])return {code:code,name:models[code].name,category:cat.CATEGORIES[models[code].kind]};
var family=cat._AIR_FAMILIES.find(function(r){return new RegExp(r[0]).test(t)});if(family)return {code:family[1],name:family[2],category:'Familieillustratie'};
if(/HELICOPTER|HELIKOPTER|ROTORCRAFT/.test(t)||/^LIFELN/.test(cs(a)))return {code:'GEN_HELI',name:raw||'Helikopter',category:'Indicatieve illustratie'};
return {code:/TURBOPROP/.test(t)?'GEN_PROP':'GEN',name:raw&&!/UNKNOWN|ONBEKEND/.test(t)?raw:'Toesteltype onbekend',category:'Indicatieve illustratie'};}
function brand(a){var p=cs(a).slice(0,3),b=cat.AIRLINES[p],operator=(a.detail||{}).airline||a.operator||(b&&b[1])||'';if(/^LIFELN/.test(cs(a))){operator='ANWB Traumahelikopter';b=['MAA',operator,'#ffd13c'];p='LIF'}if(/^(onbekend(e maatschappij)?|unknown( operator| airline)?|n\/a|none|\?)$/i.test(operator.trim()))operator='';return {name:operator,code:b?b[0]:p,color:b?b[2]:'#a7bfd1',logo:cat.BRAND_SEED[p]||null};}
function key(a){return id(a)+'/'+cs(a)}
function routeState(a){var k=key(a),r=routes.get(k),now=Date.now();if(!r){r={first:now,detail:null};routes.set(k,r)}
if(a.detail&&a.detail.departureAirport&&a.detail.arrivalAirport){r.detail=a.detail;r.seen=now}
if(r.detail&&now-r.seen<900000)return {ready:true,detail:r.detail};if(/^LIFELN/.test(cs(a))||!a.callsign)return {ready:true,detail:{}};
return {ready:now-r.first>=65000,detail:now-r.first>=65000?(a.detail||{}):{}};}
function showStatus(){var age=Date.now()-lastGood,e=$('status');e.className=failures?'stale':!lastGood?'loading':'';e.innerHTML='<i></i>';e.appendChild(document.createTextNode(failures?(lastGood?'Laatste data · '+Math.floor(age/1000)+' s oud':'Verbinding onderbroken'):lastGood?'Live ADS-B · '+flights.length+' toestellen':'Gegevens ophalen')); }
function selection(){
 var now=Date.now(),local=flights.filter(function(a){return a.geo.d<=50.5}),ready=local.filter(function(a){return routeState(a).ready});
 if(manual){var m=byId.get(manual);if(!m){manual=''}else if(routeState(m).ready||rangeKm){
 // Show the Samsung selection immediately and keep requesting its route
 // until the normal display interval has elapsed with available details.
 if(rangeKm&&!routeState(m).ready){selected=manual;manualAt=now;return}
 if(selected!==manual){selected=manual;manualAt=now;nextAt=now+25000}if(now<manualAt+25000)return;manual='';nextAt=0}else if(now<manualAt+90000)return;else{manual='';nextAt=0}}
 if(!ready.length){selected='';return}
 if(!ready.some(function(a){return id(a)===selected})||now>=nextAt){var i=ready.findIndex(function(a){return id(a)===selected});selected=id(ready[(i+1)%ready.length]);nextAt=now+20000;if(!rangeKm)page=0}
}
function select(aid){if(!byId.has(aid))return;manual=aid;manualAt=Date.now();page=0;selection();render();}
function renderCard(){
 var a=byId.get(selected), pending=manual&&manual!==selected;
 if(!a){$('aircraft').hidden=true;$('empty').hidden=false;var title=!lastGood?'Vliegtuiggegevens ophalen':pending||flights.some(function(a){return a.geo.d<=50.5})?'Vluchtroutes ophalen':flights.length?'Geen toestellen binnen 50 km':'Geen toestellen op de kaart';$('empty').querySelector('h1').textContent=title;$('empty').querySelector('p').textContent=title==='Vluchtroutes ophalen'?'De radar blijft actueel terwijl de route wordt opgehaald.':flights.length?'Kies een toestel in de lijst of op de kaart.':'Nieuwe toestellen verschijnen automatisch.';return}
 $('empty').hidden=true;$('aircraft').hidden=false;var b=brand(a),v=visual(a),r=routeState(a).detail,dep=r.departureAirport,arr=r.arrivalAirport,heli=/^LIFELN/.test(cs(a));
 document.documentElement.style.setProperty('--accent',b.color);text('flight',cs(a));text('airline',b.name);var badge=$('badge');badge.hidden=!b.name;var stamp=b.logo||b.code;if(badge.dataset.stamp!==stamp){badge.dataset.stamp=stamp;badge.textContent='';if(b.logo){var im=document.createElement('img');im.src=b.logo;im.alt=b.name;im.style.cssText='max-width:90%;max-height:90%;object-fit:contain';badge.appendChild(im)}else badge.textContent=b.code}
 var special=$('route-special');special.hidden=!heli;special.textContent='Hulpdienst · geen vaste route';Array.prototype.forEach.call(document.querySelectorAll('.airport,.route-line'),function(n){n.hidden=heli});
 var missing=rangeKm&&!routeState(a).ready?'…':'Onbekend';text('dep',dep||missing);text('arr',arr||missing);text('depcity',r.departureAirportCity||r.departureAirportName||'');text('arrcity',r.arrivalAirportCity||r.arrivalAirportName||'');var line=$('route-plane');line.parentNode.className='route-line'+(dep&&arr?'':' unknown');line.hidden=true; // No progress claim without reliable journey coordinates.
 text('type-category',v.category||'Toesteltype');text('type',v.name);var model=models[v.code];text('registration',model&&num(model.length)&&num(model.span)?format(model.length,1)+' m lang · '+format(model.span,1)+' m breed':a.registration||'');
 var art=$('type-art'), artkey=v.code+b.color;if(art.dataset.model!==artkey){art.dataset.model=artkey;art.innerHTML='<svg viewBox="0 0 310 105" xmlns="'+NS+'">'+(cat.AIRCRAFT_SHAPES[v.code]||cat.AIRCRAFT_SHAPES.GEN).replace(/#e1357a/g,b.color)+'</svg>'}
 text('alt',format(a.baroAltitude));text('speed',format(num(a.velocity)?a.velocity*3.6:null));text('distance',format(a.geo.d,1));text('vertical',num(a.verticalRate)?Math.abs(a.verticalRate)<.5?'Vliegt vlak':(a.verticalRate>0?'Stijgt ':'Daalt ')+format(Math.abs(a.verticalRate)*60)+' m/min':'');text('alt-label',num(a.verticalRate)&&Math.abs(a.verticalRate)>=.5?(a.verticalRate>0?'Hoogte · stijgt':'Hoogte · daalt'):'Hoogte');
 // Night layout: height and distance in the side view.
 text('alt-km',num(a.baroAltitude)?format(a.baroAltitude/1000,1)+' km':'');text('dist-km',format(a.geo.d,1)+' km');text('reg-label',model&&num(model.length)&&num(model.span)?'Afmetingen':a.registration?'Registratie':'');
}
var airplane='M0 -10 L2.1 -3 L9 3 L9 5 L2 2 L1.6 7 L4 9 L4 10 L0 9 L-4 10 L-4 9 L-1.6 7 L-2 2 L-9 5 L-9 3 L-2.1 -3Z';
// Keep map positions live behind the cards without letting the remote focus
// an invisible/obscured target. The same aircraft stays in the nearby list.
function markerExposed(g){
 var svg=$('radar'),matrix=svg.getScreenCTM&&svg.getScreenCTM();
 if(!matrix||!svg.createSVGPoint)return g.x>620&&g.y>73&&g.y<510;
 var point=svg.createSVGPoint();point.x=g.x;point.y=g.y;point=point.matrixTransform(matrix);
 var margin=10*Math.max(Math.abs(matrix.a),Math.abs(matrix.d)),bounds=svg.getBoundingClientRect();
 if(point.x<bounds.left+margin||point.x>bounds.right-margin||point.y<bounds.top+margin||point.y>bounds.bottom-margin)return false;
 return !['header','.info','footer'].some(function(sel){var box=document.querySelector(sel).getBoundingClientRect();return point.x+margin>=box.left&&point.x-margin<=box.right&&point.y+margin>=box.top&&point.y-margin<=box.bottom});
}
function renderMap(){
 var parent=$('planes'),used=[{x:CX-42,y:CY-9,w:130,h:33}].concat(airportBoxes);
 var ordered=flights.slice().sort(function(a,b){return (id(a)===selected?-1:id(b)===selected?1:a.geo.d-b.geo.d)});
 ordered.forEach(function(a){used.push({x:a.geo.x-8,y:a.geo.y-8,w:16,h:16})});
 function overlap(b){return used.some(function(q){return !(b.x+b.w<q.x||q.x+q.w<b.x||b.y+b.h<q.y||q.y+q.h<b.y)})}
 ordered.forEach(function(a){var aid=id(a),g=a.geo,chosen=aid===selected,m=markers.get(aid);
 if(!m){var grp=node('g',{class:'air-marker',tabindex:'0',role:'button','data-flight':aid},parent);m={g:grp,ring:node('circle',{r:14,fill:'white','fill-opacity':'.9',stroke:'#102b45',class:'focus-ring'},grp),plane:node('path',{d:airplane,stroke:'#fff','stroke-width':'1.1','stroke-linejoin':'round'},grp),dot:node('circle',{r:4.5,stroke:'#fff','stroke-width':1},grp),hit:node('circle',{r:15,fill:'transparent','pointer-events':'all'},grp),label:node('g',{},grp)};m.bg=node('rect',{rx:5,fill:'#fff','fill-opacity':'.93',class:'label-bg'},m.label);m.t=node('text',{class:'flight-label','dominant-baseline':'middle'},m.label);markers.set(aid,m)}
 var exposed=markerExposed(g);m.g.setAttribute('data-map-covered',exposed?'false':'true');m.g.setAttribute('tabindex',exposed?'0':'-1');m.g.setAttribute('aria-hidden',exposed?'false':'true');if(!exposed&&document.activeElement===m.g){var fallback=document.querySelector('button.near');if(fallback)fallback.focus();else m.g.blur()}m.g.setAttribute('class','air-marker'+(chosen?' selected':''));m.g.setAttribute('aria-label',cs(a)+', '+format(g.d,1)+' kilometer');m.g.setAttribute('transform','translate('+g.x.toFixed(1)+' '+g.y.toFixed(1)+')');var color=chosen?brand(a).color:g.d>50.5?'#708b9e':'#294d65';m.plane.setAttribute('fill',color);m.dot.setAttribute('fill',color);m.plane.style.display=num(a.trueTrack)?'':'none';m.dot.style.display=num(a.trueTrack)?'none':'';if(num(a.trueTrack))m.plane.setAttribute('transform','rotate('+(a.trueTrack%360)+')');
 var w=Math.min(96,cs(a).length*6.6+10),h=16,off=chosen?17:11,candidates=[[off,-8],[-off-w,-8],[-w/2,off],[-w/2,-off-h]];var placed=false;
 candidates.some(function(p){var box={x:g.x+p[0],y:g.y+p[1],w:w,h:h};if(box.x<3||box.y<MAP_MIN_Y+3||box.x+w>MAP_W-3||box.y+h>MAP_MAX_Y-5||overlap(box))return false;used.push(box);m.label.setAttribute('transform','translate('+p[0]+' '+p[1]+')');m.bg.setAttribute('width',w);m.bg.setAttribute('height',h);m.t.setAttribute('x',5);m.t.setAttribute('y',8);m.t.textContent=cs(a);placed=true;return true});m.label.style.display=placed?'':'none';
 });markers.forEach(function(m,k){if(!byId.has(k)){m.g.remove();markers.delete(k)}});if(markers.has(selected)&&parent.lastChild!==markers.get(selected).g&&document.activeElement!==markers.get(selected).g)parent.appendChild(markers.get(selected).g);
}
function renderNearby(){
 var container=$('nearby'),per=Number(container.getAttribute('data-per'))||5,detail=container.hasAttribute('data-detail'),list=flights.filter(function(a){return id(a)!==selected}),pages=Math.max(1,Math.ceil(list.length/per));page=page%pages;var slice=list.slice(page*per,page*per+per),keep=new Set();
 slice.forEach(function(a,index){var aid=id(a),b=buttons.get(aid);if(!b){b=document.createElement('button');b.className='near';b.setAttribute('data-flight',aid);b.appendChild(document.createElement('strong'));b.appendChild(document.createElement('span'));buttons.set(aid,b)}b.firstChild.textContent=cs(a);b.lastChild.textContent=format(a.geo.d,1)+' km';if(detail){var em=b.querySelector('em');if(!em){em=document.createElement('em');b.insertBefore(em,b.lastChild)}var rs=routes.get(key(a)),rd=a.detail||(rs&&rs.detail),from=rd&&(rd.departureAirportCity||rd.departureAirport),to=rd&&(rd.arrivalAirportCity||rd.arrivalAirport);em.textContent=(rangeKm&&!markerExposed(a.geo)?'Buiten beeld · ':'')+visual(a).name+(from&&to?'  ·  '+from+' → '+to:'')}keep.add(aid);if(container.children[index]!==b)container.insertBefore(b,container.children[index]||null)});
 buttons.forEach(function(b,k){if(!keep.has(k)){b.remove();buttons.delete(k)}});var more=$('more');if(pages>1){if(!more){more=document.createElement('button');more.className='near more';more.id='more';more.setAttribute('data-page','1')}more.textContent=page===0?'+'+(list.length-per)+(detail?' andere toestellen':''):(page+1)+'/'+pages+' ›';if(container.lastChild!==more)container.appendChild(more)}else if(more)more.remove();text('near-label',(rangeKm?'Binnen '+rangeKm+' km · ':'Ook op de kaart · ')+list.length);text('notice',manual&&byId.has(manual)&&!routeState(byId.get(manual)).ready?'Route '+cs(byId.get(manual)||{})+' ophalen':'');
}
function render(){
 showStatus();renderCard();renderNearby();renderMap();
}
function prepare(p){var rows=Array.isArray(p.mapAircraft)?p.mapAircraft:p.aircraft||[];var found=new Map();rows.forEach(function(a){if(!a||a.onGround||!id(a)||!num(a.latitude)||!num(a.longitude)||Math.abs(a.latitude)>90||Math.abs(a.longitude)>180)return;var g=geo(a.latitude,a.longitude);// Keep aircraft outside the cropped map selectable in the Samsung list.
 if(rangeKm ? g.d>rangeKm : (g.x<8||g.x>MAP_W-8||g.y<MAP_MIN_Y+8||g.y>MAP_MAX_Y-8))return;
 a.geo=g;found.set(id(a),a)});flights=Array.from(found.values()).sort(function(a,b){return a.geo.d-b.geo.d});byId=found;flights.forEach(routeState);if(routes.size>1000)routes.forEach(function(r,k){if(Date.now()-r.first>900000)routes.delete(k)});}
function poll(){clearTimeout(timer);if(suspended||document.hidden||busy)return;busy=true;var control=typeof AbortController==='function'?new AbortController():null,deadline=control?setTimeout(function(){control.abort()},12000):0,delay=15000;
 var url=api+(manual&&/^[a-f0-9]{6}$/.test(manual)?'&focus='+manual:'');fetch(url,{cache:'no-store',signal:control?control.signal:undefined}).then(function(res){if(!res.ok)throw Error('HTTP '+res.status);return res.json()}).then(function(p){if(!Array.isArray(p.aircraft))throw Error('invalid');prepare(p);lastGood=Date.now();failures=0;delay=Math.max(15,Math.min(45,Number(p.nextPollSeconds)||15))*1000;selection();render()}).catch(function(){failures++;delay=Math.min(300000,30000*Math.pow(2,Math.min(failures-1,3)));showStatus()}).then(function(){clearTimeout(deadline);busy=false;if(!suspended&&!document.hidden)timer=setTimeout(poll,delay)});
}
document.addEventListener('click',function(e){var t=e.target.closest('[data-flight],[data-page]');if(!t)return;if(t.hasAttribute('data-flight'))select(t.getAttribute('data-flight'));else{page++;renderNearby()}});
document.addEventListener('keydown',function(e){var key=e.key,k=e.keyCode;if(k===13||key==='Enter'){if(document.activeElement&&document.activeElement.hasAttribute('data-flight')){e.preventDefault();select(document.activeElement.getAttribute('data-flight'));return}}var dirs={37:[-1,0],38:[0,-1],39:[1,0],40:[0,1]},d=dirs[k];if(!d)return;e.preventDefault();var nodes=Array.prototype.slice.call(document.querySelectorAll('[data-flight]:not([data-map-covered="true"]),[data-page]'));if(!nodes.length)return;var active=document.activeElement;if(nodes.indexOf(active)<0){(document.querySelector('button.near')||nodes[0]).focus();return}var a=active.getBoundingClientRect(),ax=a.left+a.width/2,ay=a.top+a.height/2,best=null,score=Infinity;nodes.forEach(function(n){if(n===active)return;var b=n.getBoundingClientRect(),x=b.left+b.width/2-ax,y=b.top+b.height/2-ay,f=x*d[0]+y*d[1],cross=Math.abs(x*d[1]-y*d[0]),s=f+cross*2;if(f>4&&s<score){score=s;best=n}});if(best)best.focus();});
document.addEventListener('visibilitychange',function(){clearTimeout(timer);if(!document.hidden){suspended=false;poll()}});window.addEventListener('pagehide',function(){suspended=true;clearTimeout(timer)});window.addEventListener('pageshow',function(){suspended=false;if(!busy)poll()});
var cities=[['Den Haag',52.08,4.30,-6,-5],['Leiden',52.16,4.49,5,-4],['Delft',52.01,4.36,-5,9],['Gouda',52.01,4.71,5,-4],['Dordrecht',51.81,4.67,5,12],['Hoek van Holland',51.98,4.13,-6,-5],['Utrecht',52.09,5.12,6,-5],['Amsterdam',52.37,4.90,6,-5],['Breda',51.59,4.78,5,10],['Hellevoetsluis',51.83,4.14,-5,10]];
cities.forEach(function(c){var g=geo(c[1],c[2]);if(g.x<35||g.x>MAP_W-35||g.y<MAP_MIN_Y+12||g.y>MAP_MAX_Y-20)return;var t=node('text',{x:g.x+c[3],y:g.y+c[4],'text-anchor':c[3]<0?'end':'start'},$('cities'));t.textContent=c[0]});
// Large airports inside the map frame. A marker that lies behind a card or the
// footer is left out, as for aircraft.
var airports=[['AMS',52.3086,4.7639,8,4],['RTM',51.9569,4.4372,8,-5],['EIN',51.4501,5.3745,-8,4],['ANR',51.1894,4.4603,8,4],['BRU',50.9014,4.4844,8,4],['OST',51.1989,2.8622,8,4],['LEY',52.4603,5.5272,-8,4]],airportBoxes=[];
function renderAirports(){var parent=$('airports');if(!parent)return;while(parent.firstChild)parent.removeChild(parent.firstChild);airportBoxes=[];airports.forEach(function(c){var g=geo(c[1],c[2]);if(g.x<14||g.x>MAP_W-14||g.y<MAP_MIN_Y+14||g.y>MAP_MAX_Y-14||!markerExposed(g))return;var grp=node('g',{class:'airport-marker',transform:'translate('+g.x.toFixed(1)+' '+g.y.toFixed(1)+')'},parent);node('circle',{r:4.5},grp);node('path',{d:'M-2.6 0H2.6'},grp);var t=node('text',{x:c[3],y:c[4],'text-anchor':c[3]<0?'end':'start'},grp);t.textContent=c[0];airportBoxes.push({x:g.x-6,y:g.y-6,w:12,h:12},{x:c[3]<0?g.x+c[3]-24:g.x+c[3],y:g.y+c[4]-10,w:24,h:12})})}
window.addEventListener('resize',renderAirports);
function tick(){text('clock',new Date().toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Amsterdam'}));if(lastGood&&Date.now()-lastGood>120000){flights=[];byId=new Map();selected='';manual='';render();return}if(!document.hidden&&!suspended){var before=selected,was=manual;selection();if(before!==selected||was!==manual)render();else if(failures)showStatus()}}
setInterval(tick,1000);tick();renderAirports();poll();
})();
