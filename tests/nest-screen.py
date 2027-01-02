import importlib.util,json
sp=importlib.util.spec_from_file_location('adapter','scripts/nest_fixed_view.py');m=importlib.util.module_from_spec(sp);sp.loader.exec_module(m)
html=m.build_html('public/tv');screen='nesttestscreenfixed000001'
one=m.bind_screen(html,screen);two=m.bind_screen(html,screen)
assert one==two and one.count('tvId='+json.dumps(screen))==1 and 'tvId=screenId()' not in one
for invalid in ['', 'short', 'INVALIDscreenidentity1234']:
 try:m.bind_screen(html,invalid)
 except ValueError:pass
 else:raise AssertionError('Invalid fixed screen identity accepted')
print('Private Nest screen binding: stable across reloads, single replacement, server validation unchanged')
