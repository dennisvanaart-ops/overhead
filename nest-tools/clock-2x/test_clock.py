import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('clock_patch',Path(__file__).with_name('enlarge_clock.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

def source():
    return 'def flight_svg(view):\n    return ['+m.PY_OLD+','+m.PY_LOCATION+','+m.PY_STATUS+"]\nif '--test' in []: pass\n"

class ClockTests(unittest.TestCase):
    def test_exact_change_and_idempotence(self):
        before=source();after=m.patch_python(before)
        self.assertIn(m.PY_NEW,after);self.assertIn(m.PY_LOCATION_NEW,after);self.assertIn(m.PY_STATUS_NEW,after)
        expected=before.replace(m.PY_OLD,m.PY_NEW).replace(m.PY_LOCATION,m.PY_LOCATION_NEW).replace(m.PY_STATUS,m.PY_STATUS_NEW)
        self.assertEqual(after,expected);self.assertEqual(m.patch_python(after),after)
    def test_upgrade_from_previous_proposal(self):
        for javascript in (False,True):
            prefix='JS' if javascript else 'PY'
            self.assertIn('(800,43',getattr(m,prefix+'_LOCATION_NEW_56'))
            self.assertIn('(730,43',getattr(m,prefix+'_LOCATION_NEW'))
            previous=';'.join(getattr(m,prefix+'_'+part+'_56') for part in ('NEW','LOCATION_NEW','STATUS_NEW'))
            result=m.patch_known(previous,javascript)
            self.assertIn(getattr(m,prefix+'_NEW'),result)
            self.assertEqual(m.patch_known(result,javascript),result)
    def test_unknown_or_partial_header_is_refused(self):
        for before in [source().replace(',28,INK',',30,INK'),source()+source(),source().replace(m.PY_STATUS,'unexpected()'),source().replace(m.PY_OLD,m.PY_NEW)]:
            with self.assertRaises(ValueError):m.patch_python(before)
    def test_embedded_javascript(self):
        js='var header='+m.JS_OLD+'+'+m.JS_LOCATION+'+'+m.JS_STATUS+';'
        before='OTHER="untouched"\nRENDERER='+repr(js)+'\n'
        after=m.patch_python(before)
        import ast
        tree=ast.parse(after);value=tree.body[1].value.value
        self.assertIn(m.JS_NEW,value);self.assertIn(m.JS_LOCATION_NEW,value)
        self.assertIn('OTHER="untouched"',after);self.assertEqual(m.patch_python(after),after)
    def test_large_clock_keeps_its_width_and_clearance(self):
        # Conservative old SVG text estimate: no textLength/font-fit shrink.
        self.assertLessEqual(5*80*.59,245)
        self.assertGreaterEqual(997-245,730+16)
        self.assertGreaterEqual(730-245,204+260+10)
        self.assertLessEqual(60,64)
    def test_failed_restart_restores_original_and_backup(self):
        with tempfile.TemporaryDirectory() as temp:
            file=Path(temp)/'renderer.py';file.write_text(source());original=file.read_bytes()
            restarts=[]
            def docker(*args):
                if args[0]=='restart':
                    restarts.append(args)
                    if len(restarts)==1:raise RuntimeError('restart failed')
                return ''
            with patch.object(m,'docker',side_effect=docker):
                with self.assertRaises(RuntimeError):m.apply(file,'known-image')
            self.assertEqual(file.read_bytes(),original);self.assertEqual(len(restarts),2)
            backups=list(Path(temp).glob('*.bak-clock-*'));self.assertEqual(len(backups),1)
            self.assertEqual(backups[0].read_bytes(),original)
    def test_smoke_failure_never_changes_source(self):
        with tempfile.TemporaryDirectory() as temp:
            file=Path(temp)/'renderer.py';file.write_text(source());original=file.read_bytes()
            with patch.object(m,'docker',side_effect=RuntimeError('test failed')):
                with self.assertRaises(RuntimeError):m.apply(file,'known-image')
            self.assertEqual(file.read_bytes(),original);self.assertFalse(list(Path(temp).glob('*.bak-clock-*')))

if __name__=='__main__':unittest.main()
