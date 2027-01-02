"""The timing implementation may change; every established quota stays exact."""
import re, subprocess
from pathlib import Path
base=subprocess.check_output(['git','show','e5527110fa6b853cfe1b2ed4c6856b7a6225cddb:src/lib/adsb.ts'],text=True)
current=Path('src/lib/adsb.ts').read_text()
for pattern in [r'const POSITION_PROVIDERS = \{.*?\} as const;',r'const ROUTE_WINDOW_MS = [^;]+;',r'const POSITION_CACHE_MS = [^;]+;']:
    assert re.search(pattern,base,re.S).group()==re.search(pattern,current,re.S).group(), 'Provider quota changed'
print('Established provider intervals, route window and cache unchanged')
