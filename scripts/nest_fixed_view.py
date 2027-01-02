"""Share the fixed TV renderer with the existing private Nest/Cast host.

No credentials or coffee code belong here. The private renderer stays on the Pi.
"""
import ast
import base64
import json
from pathlib import Path
import re

VERSION='1.4.13'

def build_html(source_dir):
    root=Path(source_dir)
    html=(root/'index.html').read_text()
    html=re.sub(r'<link rel="stylesheet"[^>]+>','',html)
    html=re.sub(r'<script defer src="(?:catalog|brands|app)\.js[^>]*></script>','',html)
    html=html.replace('<body data-range=','<body class="nest-display" data-range=').replace('data-per="5"','data-per="3"')
    image='data:image/png;base64,'+base64.b64encode((root/'rotterdam-map-night.png').read_bytes()).decode()
    html=html.replace('rotterdam-map-night.png',image)
    css=(root/'night.css').read_text()+'\n'+(root/'samsung.css').read_text()+'\n'+(root/'landscape.css').read_text()
    html=html.replace('</head>','<meta name="overhead-view-version" content="'+VERSION+'"><style>'+css+'</style></head>')
    js=(root/'app.js').read_text()
    api=re.search(r"var api='([^']+)'",js)
    if not api:raise ValueError('Unrecognized public TV API declaration')
    js=js[:api.start()]+"var api=location.pathname+"+json.dumps(api[1])+"+'&viewport='+innerWidth+'x'+innerHeight"+js[api.end():]
    js=js.replace("'/api/own-flights", "location.pathname+'/api/own-flights")
    js=js.replace("per=Math.max(1,(Number(container.getAttribute('data-per'))||5)-own.length)", "per=Math.max(1,(Number(container.getAttribute('data-per'))||3)-own.length)")
    js=js.replace("var box=$('own');if(!box)return;", "var box=$('own');if(!box)return;document.body.classList.toggle('nest-all-own',own.length>=3);")
    heartbeat="""(function(){function beat(){if(document.hidden)return;var a=document.getElementById('aircraft'),m=document.getElementById('type-art'),f=document.querySelector('footer'),r=document.getElementById('registration');if(!a.classList.contains('own'))r=document.getElementById('dist-km');fetch(location.pathname+'/heartbeat?viewport='+innerWidth+'x'+innerHeight+'&rendered='+Number(!a.hidden)+'&model='+encodeURIComponent((m.dataset.aircraftCode||m.dataset.model||'GEN').split('#')[0])+'&tiles='+Array.from(document.querySelectorAll('button.near:not(.more)')).filter(function(b){return b.getClientRects().length}).length+'&clip='+Number(r.getBoundingClientRect().bottom>f.getBoundingClientRect().top),{cache:'no-store'}).catch(function(){});}setInterval(beat,10000);beat();}());"""
    scripts=''.join('<script>'+s.replace('</script','<\\/script')+'</script>' for s in [(root/'catalog.js').read_text(),(root/'brands.js').read_text(),js,heartbeat])
    return html.replace('</body>',scripts+'</body>')

HANDLER='''def fixed_view_request(handler, parsed, base):
    # FIXED_NIGHT_VIEW_V1: same peer/token boundary and existing shared feed.
    import re
    srv=handler.server
    if handler.client_address[0]!=srv.peer or not srv.webtoken:
        return handler.send_error(404)
    query=parse_qs(parsed.query)
    srv.web_seen=time.monotonic()
    srv.web_received.set()
    if parsed.path.startswith(base+'/api/own-flights'):
        import urllib.request, urllib.error, urllib.parse
        suffix=parsed.path[len(base+'/api/own-flights'):]
        if suffix not in ('','/qr','/map') or not re.fullmatch(r'[a-z0-9]{16,40}',query.get('tv',[''])[0]):
            return handler.send_error(404)
        params={k:query[k][0][:1024] for k in ('tv','id','theme','v') if k in query}
        url='https://overhead-production-30cb.up.railway.app/api/own-flights'+suffix+'?'+urllib.parse.urlencode(params)
        try:
            with urllib.request.urlopen(url,timeout=8) as response:
                payload=response.read(2000001); status=response.status; kind=response.headers.get('Content-Type','application/json')
            if len(payload)>2000000:raise ValueError('Response too large')
        except urllib.error.HTTPError as error:
            status=error.code;payload=b'{"error":"Overhead tijdelijk niet beschikbaar"}';kind='application/json'
        except Exception:
            status=503;payload=b'{"error":"Overhead tijdelijk niet beschikbaar"}';kind='application/json'
        handler.send_response(status)
        handler.send_header('Content-Type',kind)
        handler.send_header('Cache-Control','no-store')
        handler.send_header('X-Content-Type-Options','nosniff')
        handler.send_header('Content-Length',str(len(payload)))
        handler.end_headers()
        if handler.command=='GET':handler.wfile.write(payload)
        return
    if parsed.path==base+'/heartbeat':
        viewport=query.get('viewport',[''])[0]
        model=query.get('model',[''])[0]
        if query.get('rendered',['0'])[0]=='1' and not getattr(srv,'fixed_render_reported',False) and re.fullmatch(r'\\d{2,5}x\\d{2,5}',viewport) and re.fullmatch(r'[A-Z0-9_]{1,24}',model):
            srv.fixed_render_reported=True
            print('Vaste Overhead-weergave getekend door Keuken; viewport='+viewport+'; model='+model+'; tegels='+query.get('tiles',[''])[0][:2]+'; clip='+query.get('clip',[''])[0][:1],flush=True)
        status=200;data={'ok':True,'viewVersion':'1.4.13'}
    else:
        view=getattr(srv,'web_view',{}) or {}
        snapshot=view.get('_tv_snapshot') or {}
        if view.get('stale') or view.get('error') or not isinstance(snapshot.get('aircraft'),list):
            status=503;data={'error':'Vluchten tijdelijk niet beschikbaar'}
        else:
            focus=query.get('focus',[''])[0]
            ids={ident(a) for a in snapshot.get('mapAircraft',snapshot['aircraft']) if isinstance(a,dict)}
            srv.focus_id=focus if re.fullmatch(r'[a-f0-9]{6}',focus) and focus in ids else ''
            status=200;data=dict(snapshot,nextPollSeconds=15)
    body=json.dumps(data,ensure_ascii=False).encode()
    handler.send_response(status)
    handler.send_header('Content-Type','application/json; charset=utf-8')
    handler.send_header('Cache-Control','no-store')
    handler.send_header('X-Content-Type-Options','nosniff')
    handler.send_header('Content-Length',str(len(body)))
    handler.end_headers()
    if handler.command=='GET':handler.wfile.write(body)
'''

PROTECTED=['phase_of','presence_mode','effective_phase','Hub','run','coffee_num','grind_forecast','coffee_data','arc_color','coffee_svg','coffee_picture']

def bind_screen(html, screen_id):
    if not re.fullmatch(r'[a-z0-9]{16,40}',screen_id):raise ValueError('Invalid private screen identity')
    if html.count('tvId=screenId()')!=1:raise ValueError('Unrecognized screen identity declaration')
    return html.replace('tvId=screenId()','tvId='+json.dumps(screen_id),1)

def patch_renderer(source, html, screen_id=None):
    if screen_id is not None:html=bind_screen(html,screen_id)
    original_tree=ast.parse(source)
    original={n.name:ast.get_source_segment(source,n) for n in original_tree.body if isinstance(n,(ast.FunctionDef,ast.ClassDef))}
    target=next(n for n in original_tree.body if isinstance(n,ast.Assign) and any(isinstance(x,ast.Name) and x.id=='WEB_HTML' for x in n.targets))
    lines=source.splitlines(keepends=True)
    lines[target.lineno-1:target.end_lineno]=['WEB_HTML = '+repr(html)+'\n']
    changed=''.join(lines)
    old="return {'flights':aircraft,'count':len(aircraft)"
    new="return {'_tv_snapshot':payload,'flights':aircraft,'count':len(aircraft)"
    if new not in changed:
        if changed.count(old)!=1:raise ValueError('Unrecognized shared feed')
        changed=changed.replace(old,new,1)
    tree=ast.parse(changed)
    previous=next((n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='fixed_view_request'),None)
    if previous:
        lines=changed.splitlines(keepends=True);lines[previous.lineno-1:previous.end_lineno]=[HANDLER];changed=''.join(lines)
    else:
        changed=changed.replace('class WebMedia(live.Media):',HANDLER+'\nclass WebMedia(live.Media):',1)
        anchor="        base='/flight/'+getattr(srv,'webtoken','')\n"
        if changed.count(anchor)!=1:raise ValueError('Unrecognized private web boundary')
        changed=changed.replace(anchor,anchor+"        if p.path in (base+'/api/aircraft',base+'/heartbeat'):\n            return fixed_view_request(self,p,base)\n",1)
    anchor="if p.path in (base+'/api/aircraft',base+'/heartbeat'):"
    expanded="if p.path in (base+'/api/aircraft',base+'/heartbeat') or p.path.startswith(base+'/api/own-flights'):"
    if expanded not in changed:
        if changed.count(anchor)!=1:raise ValueError('Unrecognized private overhead HTTP dispatch')
        changed=changed.replace(anchor,expanded,1)
    final_tree=ast.parse(changed)
    final={n.name:ast.get_source_segment(changed,n) for n in final_tree.body if isinstance(n,(ast.FunctionDef,ast.ClassDef))}
    for name in PROTECTED:
        if original[name]!=final[name]:raise ValueError('Protected coffee/Cast code changed: '+name)
    compile(changed,'overhead_switch.py','exec')
    return changed
