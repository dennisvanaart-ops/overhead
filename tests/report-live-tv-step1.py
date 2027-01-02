"""Produce the review report from the saved real-source run; never changes the app."""
from pathlib import Path
import collections
import datetime
import html
import json
import math
import os
import sys

out = Path('coverage/live-tv')
s = json.loads((out / 'browser-status.json').read_text())
t = json.loads((out / 'traffic-report.json').read_text())
rows = [json.loads(line) for line in (out / 'upstream-sanitized.jsonl').read_text().splitlines()]
examples = []
for a in s.get('outerRoutes', []):
    p, q, lat, lon = map(math.radians, [51.92, 4.48, a['lat'], a['lon']])
    distance = 12742 * math.asin(math.sqrt(math.sin((lat-p)/2)**2 + math.cos(p)*math.cos(lat)*math.sin((lon-q)/2)**2))
    if 50 < distance <= 125:
        examples.append(dict(callsign=a['callsign'], km=round(distance, 1), departure=a['from'], arrival=a['to'], source=a['source']))
all_4xx = collections.Counter((r['host'],r['status']) for r in rows if r['event']=='response' and 400<=r['status']<500)
other_4xx_text = '; '.join(f"{host}: HTTP {status} × {count}" for (host,status),count in sorted(all_4xx.items()) if host not in ('opendata.adsb.fi','adsb.im')) or 'geen'
intervals = []
for host in ('opendata.adsb.fi', 'adsb.im'):
    starts = sorted((r for r in rows if r['event'] == 'start' and r['host'] == host), key=lambda r:r['at'])
    for a,b in zip(starts, starts[1:]):
        if b['at']-a['at'] < (2000 if host == 'opendata.adsb.fi' else 35000):
            intervals.append(dict(host=host, intervalMs=b['at']-a['at'], firstKind=a['kind'], secondKind=b['kind'], sameProcess=a['pid']==b['pid']))
clips = []
for key in ('initialLayout', 'normalLayout', 'finalLayout'):
    clips.extend(s.get(key, {}).get('clipped', []))
clips.extend(s.get('own', {}).get('layout', {}).get('clipped', []))
clips = list({(c['selector'],c['text']):c for c in clips}.values())
result = dict(execution=s.get('execution'), completeTenMinutes=t['completeTenMinutes'], measuredSeconds=t['measuredSeconds'],
              sources=t['sources'], allUpstream4xx=[dict(host=h,status=st,count=n) for (h,st),n in sorted(all_4xx.items())], subLimitIntervals=intervals, outerRouteExamples=examples,
              ownFlight=s['own'], keyboard=s['keyboard'], javaScriptExceptions=s['pageErrors'], consoleErrors=s['consoleErrors'],
              clippedText=clips, fixedPanelContainerIntersection=s.get('finalLayout',{}).get('overlaps',[]),
              readyToMerge=False, appSourceUnchanged=True,
              holds=['Strict 2-second trace failed once by 1ms; keep limits unchanged pending discussion',
                     'Long airport/city names clipped', 'Overlapping map labels visible near Den Haag',
                     'OVERHEAD header and cyan selection differ from the previously approved local TV display'],
              deferred=['Dennis approval and merges #7 then #6', 'Railway configuration, volume and owner key', 'Physical Samsung test and photograph',
                        'Estimated position was not independently demonstrated during a real measurement gap'],
              caughtUp=['Full real-source test in filterlabrunner through overhead-mac-xcode273', 'Complete ten-minute request count'])
(out / 'review-results.json').write_text(json.dumps(result, indent=2)+'\n')
source_lines='\n'.join(f"| {host} | {r['requests']} | {r['minimumIntervalSeconds']} s | {len(r['http4xx'])} |" for host,r in t['sources'].items())
route_lines='\n'.join(f"- {a['callsign']}: {a['km']} km, {a['departure']} → {a['arrival']} ({a['source']})." for a in examples[:5])
clip_lines='\n'.join(f"- `{c['selector']}`: {c['text']} — {c['scrollWidth']} px tekst in {c['width']} px." for c in clips)
report=f'''# Overhead stap 1 — echte bronnen, nog niet samenvoegen

Uitvoering: **Mac, filterlabrunner, overhead-mac-xcode273**. Chrome {s['browser']}, 1920×1080.
Bron: tv-nacht-eigen-vlucht `e5527110fa6b853cfe1b2ed4c6856b7a6225cddb`.
Appcode, ontwerp, bronlimieten en Tizen-config zijn ongewijzigd; alleen test-/rapportbestanden toegevoegd.
Volledige meting: **{t['measuredSeconds']:.3f} seconden**. De controle blijft rood.

## Echte metingen

| Bron | Aanvragen | Kortste interval | HTTP 4xx |
|---|---:|---:|---:|
{source_lines}

De adsb.fi-meting bevat eenmaal 1,999 s in plaats van minimaal 2 s. Dit is een afwijking van
1 ms in een millisecondeklok. De proef kan niet onderscheiden of het meetresolutie of
werkelijke scheduler-/starttijdafwijking is. De tolerantie is niet verruimd en de limieten
zijn niet aangepast. Voorstel: dit met een monotone, fijnere tijdmeting verduidelijken vóór
wijzigingen aan de wachtroutine. adsb.im voldoet aan minimaal 35 s. Geen HTTP 4xx bij adsb.fi of adsb.im.
Overige geregistreerde upstream HTTP 4xx: {other_4xx_text}.

Na circa twee minuten hadden {len(examples)} zichtbare vluchten buiten 50 km binnen 125 km
vertrek en aankomst via de echte bron, bijvoorbeeld:
{route_lines}

## Bediening en weergave

- Werkelijk vliegende **{s['own']['callsign']}** via de telefoonpagina toegevoegd (HTTP {s['own']['addStatus']}).
  Tegel, vluchtkaart en landkaart zichtbaar: {s['own']['layout']['departure']} → {s['own']['layout']['arrival']}.
- Alle {s['keyboard']['reachable']} van {s['keyboard']['nodeCount']} focusdoelen met pijltjes bereikbaar:
  tegels, eigen vlucht, QR en kaarttoestellen. Enter opent vluchtkaart en grote QR (circa 475×475 px).
- AMS, RTM, EIN, ANR en OST zichtbaar in de radarkaart.
- Geen JavaScript-excepties. day.html en night.html eveneens zonder JavaScript-/consolefouten.
  Index en telefoon loggen vóór koppelen drie verwachte 401-antwoorden als consolefout;
  het criterium ‘geen consolefouten’ is daardoor letterlijk niet volledig groen.
- Lange plaatsnamen afgekapt:
{clip_lines}
- Op de kaart overlappen onder meer WMT1KP en Den Haag in het opgeslagen eindbeeld.
  Het gemeten 22 px snijvlak van scene/details betreft containers bij de gedeelde grondlijn;
  dat is op zichzelf geen bewezen tekstoverlap in het linkerpaneel.
- OVERHEAD en de normale toestelstatus zijn weer zichtbaar, met cyaan kaartselectie.
  Dit wijkt af van de eerder goedgekeurde lokale vaste tv-versie. Niet aangepast zonder overleg.
- TypeScriptcontrole geslaagd. QR en proefcode afgeschermd; geen geheimen in dit verslag.

## Vervolg en grenzen

Railway is alleen uitgelezen: live vanaf **main**, bestaande deployment van 31 december,
geen volume en geen staged wijzigingen. Niets gedeployed of aan variabelen veranderd.
De bestaande lokale werkafspraken noemen een native 1.4.5-bundel; de PR-tak bevat een
launcherconfig 1.2.0. De echte tv-verpakking moet vóór installatie worden vastgesteld.

Ingehaald: de volledige echte-bronnenproef en tienminutenmeting in het juiste account.
Uitgesteld: besluit over afkapping/kaartlabels/vaste ontwerpafspraken en de 1 ms-afwijking;
Dennis-akkoord en daarna pas merges #7 → #6, Railway-volume/configuratie en echte Samsung-test
met foto. Een echte meetuitval met geschatte positie is in deze proef niet afzonderlijk bewezen.
Er is niets samengevoegd, geïnstalleerd of uitgerold. De lokale proefserver en browser worden
na de proef gesloten; er draait geen extra blijvende vluchtpoller.
'''
(out / 'VERSLAG.md').write_text(report)
figures=[]
for p in sorted(out.glob('*.png')):
    figures.append(f'<figure><figcaption>{html.escape(p.name)}</figcaption><a href="{p.name}"><img loading="lazy" src="{p.name}"></a></figure>')
(out / 'index.html').write_text('''<!doctype html><meta charset="utf-8"><title>Overhead — echte bronnen</title><style>body{font:16px system-ui;margin:32px;background:#0c1a26;color:#dbe6ec;max-width:1600px}img{width:100%;height:auto}figure{margin:32px 0}a{color:#6fe3ee}</style><h1>Overhead — stap 1 op de eigen Mac</h1><p>Volledige echte-bronnenproef, 600 seconden. Nog niet samenvoegen: afgekapt tekst, kaartlabels en één 1 ms-afwijking van de strikte 2 s-grens. QR/proefcode zijn afgeschermd.</p><p><a href="VERSLAG.md">Volledig verslag</a> · <a href="review-results.json">Meetgegevens</a></p>'''+''.join(figures))
print('Review report generated; real-source result remains blocked, no merge.')
# Preserve the failed acceptance signal; generating a report does not make the app green.
sys.exit(1)
