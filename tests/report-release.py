from pathlib import Path
import json, html
out=Path('coverage/live-tv')
s=json.loads((out/'browser-status.json').read_text())
t=json.loads((out/'traffic-report.json').read_text())
clips=[]
for key in ['initialLayout','normalLayout','finalLayout']:
    clips.extend(s.get(key,{}).get('clipped',[]))
clips.extend(s.get('own',{}).get('layout',{}).get('clipped',[]))
result={'execution':s['execution'],'traffic':t,'clipped':clips,'keyboard':s['keyboard'],'ownFlight':s['own'],'pageErrors':s['pageErrors'],'consoleErrors':s['consoleErrors'],'qrAccess':s.get('qrAccess'),'native':s.get('native'),'nest':s.get('nest'),'selection':s.get('selection')}
(out/'release-review.json').write_text(json.dumps(result,indent=2))
(out/'index.html').write_text('<!doctype html><meta charset="utf-8"><title>Overhead herstel</title><h1>Overhead herstel — echte bronnen</h1><a href="release-review.json">Meetgegevens</a>'+''.join('<h2>'+html.escape(p.name)+'</h2><img style="width:100%" src="'+p.name+'">' for p in sorted(out.glob('*.png'))))
print(json.dumps({'clipped':clips,'traffic':t,'keyboard':s['keyboard'],'ownFlightProven':s['own'].get('tested'),'pageErrors':s['pageErrors']},indent=2))
assert t['measuredSeconds']>=t['requiredSeconds']
assert all(x['spacingPassed'] for x in t['sources'].values()), 'Strikte bronlimiet niet gehaald; stop uitrol'
assert not s['pageErrors']
assert s['native']['ownCardVisible'] and s['native']['qrVisible'], 'Native TV-bundel kon eigen vlucht of QR niet laden'
assert s['qrAccess']=={'withoutScreen':401,'unknownScreen':401}, 'Aanvragen zonder schermtoegang moeten geweigerd blijven'
assert not clips, 'Tekst afgekapt; stop uitrol'
assert s['nest']['width']==1024 and s['nest']['height']==600 and s['nest']['footerBottom']<=600, 'Nest viewport of footer klopt niet'
assert s['nest']['ownTileWidth']>=256, 'Eigen-vluchttegel is te smal voor drie leesbare regels'
assert s['nest']['clock']>=79 and s['nest']['tiles']==3, 'Nest mist grote klok of drie tegels'
assert s['nest']['infoBottom']<s['nest']['footerTop'] and not s['nest']['layout']['clipped'], 'Nest-inhoud overlapt of is afgekapt'
assert s['own'].get('tested') and s['own'].get('mapVisible')
assert s['own'].get('noOwnerCodeNeeded'), 'QR vereist nog een aparte code'
assert s['own'].get('tileType') and s['own'].get('orangeMapPlane'), 'Eigen vlucht mist toestelregel of oranje vliegtuig'
assert s['keyboard']['reachable']==s['keyboard']['nodeCount']

assert s['selection']['restored'] and s['selection']['mode']=='own', 'Selected pinned flight not restored after reload'
assert s['selection']['overview'] and s['selection']['quickReturn'], 'Overview or quick return failed'
strip=s['selection']['strip']
assert strip['qrFirst'] and strip['ownBeforeNearby'] and strip['qrClear'], 'QR/pin order or spacing incorrect'
assert not set(strip['pinnedLabels']) & set(strip['nearbyLabels']), 'Pinned flight duplicated in rotating tiles'
assert s['nest']['qrFirst'] and s['nest']['qrRight']<=s['nest']['ownLeft']+1, 'Nest QR is not fixed left of pinned flights'
assert s['nest']['mainTop']<60, 'Nest left panel still starts too low'

for geometry in [strip,s['nest']]:
    assert abs(geometry['qrHeight']-geometry['rowHeight'])<=1 and abs(geometry['qrWidth']-geometry['qrHeight'])<=1, 'QR must be square and match the flight row height'

stress=s['nest']['threePinGeometry']
assert stress['right']<=stress['rowRight']+1 and abs(stress['qrHeight']-stress['rowHeight'])<=1 and abs(stress['qrWidth']-stress['qrHeight'])<=1, 'Three pinned tiles and full-height QR do not fit Nest'

assert s['nest']['measurementSize']>=21 and s['nest']['labelSize']>=18 and s['nest']['speedSize']>=21, 'Nest measurements or their labels are still too small'

assert s['nest']['tileDistanceSize']>=17, 'Nest flight-tile distance is still too small'

assert s['stableLayout']['tv']['stable'] and s['stableLayout']['nest']['stable'], 'Missing metadata changes row height or left-panel positions'
assert not s['nest']['normalLayout']['clipped'] and s['nest']['normalInfoBottom']<s['nest']['normalFooterTop'], 'Normal Nest aircraft dimensions do not fit'

band=s['nest']['measurementBand']
assert min(band['height']['top'],band['distance']['top'])-band['art']['bottom']>=12, 'Nest height/distance are too close to the aircraft silhouette'
for a,b in [('height','distance'),('distance','home')]:
    x,y=band[a],band[b]
    assert min(x['right'],y['right'])<=max(x['left'],y['left']) or min(x['bottom'],y['bottom'])<=max(x['top'],y['top']), 'Nest measurement labels overlap'

assert s['nest']['normalDetailsHidden'], 'Nest still shows aircraft dimensions'
assert 'Hoogte' in band['labelHeight'] and 'Afstand' in band['labelDistance'], 'Nest measurement labels missing'

logos={x['prefix']:x for x in s['logoChecks']}
for prefix in ['KLM','KLC','RYR','RUK','DLH','SAS','FIN','ACA','SWR','WZZ','EJU','TVF']:
    assert logos[prefix]['visible'] and logos[prefix]['loaded'] and logos[prefix]['width']>=50 and logos[prefix]['height']>=50, 'Airline logo missing or too small: '+prefix
assert s['logoWithoutNameVisible'], 'A valid logo is still hidden without an operator name'
assert logos['KLC']['name'], 'Existing Cityhopper family identity was lost'
for prefix in ['DLH','SAS','FIN']:
    assert logos[prefix]['light'] and logos[prefix]['background']=='rgb(237, 241, 243)', 'Dark logo lacks its contrasting background: '+prefix
assert not logos['RYR']['light'], 'Bright Ryanair logo unnecessarily changed'

assert s['logoAssets']['count']>=183 and not s['logoAssets']['failed'], 'One or more bundled airline logos cannot be decoded by the browser'

assert s['qrRecovery']['recovered'] and not s['qrRecovery']['errors'], 'QR failure must remain visible and recover without a page reload'

assert s['landscape']['persistedAfterReload'] and s['landscape']['sameHeldFlight'] and s['landscape']['returnedToMap'], 'View choice must persist and preserve flight selection'
for key in ['tvOwn','tvNormal','nestOwn','nestNormal']:
    scene=s['landscape'][key]
    assert scene['mode']=='landscape' and scene['realValuesMatch'], 'Landscape must show the same real measurements: '+key
    assert scene['date'] and not scene['clipped'] and not scene['overlaps'], 'Landscape text clipped or overlapping: '+key
    assert scene['metrics']['bottom']<scene['footer']['top'] and scene['qr']['width']>0, 'Landscape obscures metrics or QR: '+key
    assert scene['art']['width']>350 and scene['clock']>=70, 'Landscape aircraft or clock too small: '+key

assert all(s['landscape'][k]['stableTypeRow'] for k in ['tvOwn','tvNormal','nestOwn','nestNormal']), 'Missing airline name moves the aircraft-type row'

assert s['initialView']=='map', 'Existing map must remain the default on a fresh display'

pos=s['tvViewPosition']
assert pos['inFinalTile'] and not pos['clipped'] and abs(pos['right']-pos['rowRight'])<=1 and abs(pos['bottom']-pos['rowBottom'])<=1 and pos['top']>pos['rowTop'], 'TV view buttons must occupy the lower half of the final footer tile'
