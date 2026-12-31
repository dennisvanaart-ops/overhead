#!/usr/bin/env python3
"""Enlarge only the known Nest Overhead clock. Default is dry-run; --apply installs on Pi."""
from __future__ import annotations
import argparse
import ast
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

PY_OLD = "svg_text(997,44,datetime.now(TZ).strftime('%H:%M'),28,INK,True,85,'end')"
PY_NEW = "svg_text(997,60,datetime.now(TZ).strftime('%H:%M'),80,INK,True,245,'end')"
PY_NEW_56 = "svg_text(997,50,datetime.now(TZ).strftime('%H:%M'),56,INK,True,180,'end')"
PY_LOCATION = "svg_text(906,43,LABEL+' · straal 50 km',18,MUTED,width=245,anchor='end')"
PY_LOCATION_NEW = "svg_text(730,43,LABEL+' · straal 50 km',18,MUTED,width=245,anchor='end')"
PY_LOCATION_NEW_56 = "svg_text(800,43,LABEL+' · straal 50 km',18,MUTED,width=245,anchor='end')"
PY_STATUS = "svg_text(204,39,status,17,MUTED,width=460)"
PY_STATUS_NEW = "svg_text(204,39,status,17,MUTED,width=260)"
PY_STATUS_NEW_56 = "svg_text(204,39,status,17,MUTED,width=340)"
JS_OLD = "text(997,44,new Date().toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit'}),28,INK,true,85,'end')"
JS_NEW = "text(997,60,new Date().toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit'}),80,INK,true,245,'end')"
JS_NEW_56 = "text(997,50,new Date().toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit'}),56,INK,true,180,'end')"
JS_LOCATION = "text(906,43,'Rotterdam · 50 km-zone',18,MUTED,false,245,'end')"
JS_LOCATION_NEW = "text(730,43,'Rotterdam · 50 km-zone',18,MUTED,false,245,'end')"
JS_LOCATION_NEW_56 = "text(800,43,'Rotterdam · 50 km-zone',18,MUTED,false,245,'end')"
JS_STATUS = "text(204,39,view.error?'Verbinding onderbroken':'Live ADS-B · '+count+' toestel'+(count!==1?'len':''),17,MUTED,false,460)"
JS_STATUS_NEW = "text(204,39,view.error?'Verbinding onderbroken':'Live ADS-B · '+count+' toestel'+(count!==1?'len':''),17,MUTED,false,260)"
JS_STATUS_NEW_56 = "text(204,39,view.error?'Verbinding onderbroken':'Live ADS-B · '+count+' toestel'+(count!==1?'len':''),17,MUTED,false,340)"


def patch_known(text: str, javascript: bool = False) -> str:
    prefix='JS' if javascript else 'PY'
    values=globals()
    target=tuple(values[prefix+'_'+part] for part in ('NEW','LOCATION_NEW','STATUS_NEW'))
    versions=[target,
              tuple(values[prefix+'_'+part+'_56'] for part in ('NEW','LOCATION_NEW','STATUS_NEW')),
              tuple(values[prefix+'_'+part] for part in ('OLD','LOCATION','STATUS'))]
    all_clocks=[version[0] for version in versions]
    for version in versions:
        if all(text.count(part)==1 for part in version) and all(clock not in text for clock in all_clocks if clock!=version[0]):
            for old,new in zip(version,target):text=text.replace(old,new,1)
            return text
    raise ValueError('Onbekende of onvolledige Overhead-kop; niets gewijzigd. Vergelijk eerst de actuele bron.')


def patch_python(source: str) -> str:
    # The original Pi renderer is Python. Some later installers embed the JS
    # renderer as a string: decode only that literal, never execute its contents.
    if any(clock in source for clock in (PY_OLD,PY_NEW,PY_NEW_56)):
        result=patch_known(source)
    else:
        tree=ast.parse(source)
        candidates=[n for n in ast.walk(tree) if isinstance(n,ast.Constant) and isinstance(n.value,str)
                    and any(clock in n.value for clock in (JS_OLD,JS_NEW,JS_NEW_56))]
        if len(candidates)!=1:
            raise ValueError('Geen eenduidige bekende Nest-klok gevonden; niets gewijzigd.')
        node=candidates[0]
        updated=patch_known(node.value,True)
        if updated==node.value:return source
        lines=source.splitlines(keepends=True)
        before=''.join(lines[:node.lineno-1])+lines[node.lineno-1].encode()[:node.col_offset].decode()
        after=lines[node.end_lineno-1].encode()[node.end_col_offset:].decode()+''.join(lines[node.end_lineno:])
        result=before+repr(updated)+after
    compile(result,'overhead_switch.py','exec')
    return result


def docker(*args: str) -> str:
    result=subprocess.run(['sudo','-n','docker',*map(str,args)],capture_output=True,text=True)
    if result.returncode:
        raise RuntimeError('Docker-opdracht mislukt: '+result.stderr.strip()[-900:])
    return result.stdout.strip()


def installation() -> tuple[Path,str]:
    info=json.loads(docker('inspect','nest-keuken'))[0]
    if not info.get('State',{}).get('Running') or (info.get('Config',{}).get('Labels') or {}).get('com.dennis.nest-overhead')!='true':
        raise ValueError('Geen herkende actieve Nest/Overhead-installatie; niets gewijzigd.')
    paths=[Path(m['Source']) for m in info.get('Mounts',[]) if m.get('Destination')=='/app/overhead_switch.py' and m.get('Type')=='bind']
    if len(paths)!=1:raise ValueError('Geen eenduidige gekoppelde renderer; niets gewijzigd.')
    path=paths[0]
    if path.is_symlink() or not path.is_file() or path.parent.resolve()!=Path.home()/'.koffie-nest' or path.stat().st_uid!=os.getuid():
        raise ValueError('Onverwacht bronpad of eigenaar; niets gewijzigd.')
    return path,info['Image']


def replace_atomically(path: Path, data: bytes, mode: int) -> None:
    fd,name=tempfile.mkstemp(prefix='.nest-clock-',suffix='.py',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as stream:
            stream.write(data);stream.flush();os.fsync(stream.fileno())
        os.chmod(name,mode)
        os.replace(name,path)
    finally:
        Path(name).unlink(missing_ok=True)


def apply(path: Path,image: str) -> None:
    with (path.parent/'.clock-recovery.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        original=path.read_bytes();changed=patch_python(original.decode()).encode()
        if changed==original:
            print('Klok is al 80 px; geen herstart nodig.');return
        if "'--test'" not in original.decode() and '"--test"' not in original.decode():
            raise ValueError('Ingebouwde rooktest ontbreekt; niets gewijzigd.')
        fd,name=tempfile.mkstemp(prefix='.clock-candidate-',suffix='.py',dir=path.parent)
        candidate=Path(name)
        try:
            with os.fdopen(fd,'wb') as stream:stream.write(changed)
            docker('run','--rm','--network','none','--read-only','--tmpfs','/tmp:rw,noexec,nosuid,size=192m',
                   '--cap-drop=ALL','--security-opt=no-new-privileges','--user',str(os.getuid())+':'+str(os.getgid()),
                   '--mount','type=bind,src='+str(candidate)+',dst=/app/overhead_switch.py,readonly',
                   '--entrypoint','python',image,'-Bu','/app/overhead_switch.py','--test')
            if path.read_bytes()!=original:raise RuntimeError('Bron is intussen gewijzigd; geen patch toegepast.')
            backup=path.with_name(path.name+'.bak-clock-'+dt.datetime.now().strftime('%Y%m%d-%H%M%S-%f'))
            shutil.copy2(path,backup)
            mode=path.stat().st_mode & 0o777
            try:
                replace_atomically(path,changed,mode)
                docker('restart','nest-keuken')
                current=json.loads(docker('inspect','nest-keuken'))[0]
                if not current.get('State',{}).get('Running'):raise RuntimeError('Nest-container draait niet na herstart.')
                mounted=docker('exec','nest-keuken','python','-c',"import hashlib; print(hashlib.sha256(open('/app/overhead_switch.py','rb').read()).hexdigest())")
                import hashlib
                if mounted!=hashlib.sha256(changed).hexdigest():raise RuntimeError('Container leest een andere renderer na herstart.')
            except BaseException:
                replace_atomically(path,original,mode)
                docker('restart','nest-keuken')
                raise
            print('Klok gewijzigd: 28/56 → 80 px. Reserve: '+str(backup))
            print('Renderer in container gecontroleerd. Controleer nu ook het echte Overhead-scherm op Keuken.')
        finally:
            candidate.unlink(missing_ok=True)


def main() -> None:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check-file',type=Path,help='Controleer een lokale renderer zonder schrijven, Docker of netwerk.')
    parser.add_argument('--apply',action='store_true',help='Test, maak reserve en pas de actieve Pi-installatie aan.')
    args=parser.parse_args()
    if args.check_file:
        if args.apply:parser.error('--check-file en --apply mogen niet samen')
        before=args.check_file.read_text();after=patch_python(before)
        print('Bekende kop; 28/56 → 80 px klaar.' if before!=after else 'Deze klok is al vergroot.')
        return
    path,image=installation()
    if not args.apply:
        before=path.read_text();after=patch_python(before)
        print('Bekende actieve renderer: '+str(path))
        print('Patch klaar; nog niets gewijzigd.' if before!=after else 'Klok is al vergroot.')
        return
    apply(path,image)

if __name__=='__main__':
    try:main()
    except (ValueError,RuntimeError,BlockingIOError) as error:raise SystemExit(str(error))
