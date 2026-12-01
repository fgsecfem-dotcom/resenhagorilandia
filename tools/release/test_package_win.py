"""Guardas da etapa Windows; execute com python -m unittest discover -s tools/release -p 'test_package_win.py'."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('package_win', Path(__file__).with_name('package-win.py'))
assert spec is not None and spec.loader is not None
package_win = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package_win)


class PayloadTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.src = Path(self.temp.name)
        app = self.src / 'resources/app'
        app.mkdir(parents=True)
        (app / 'package.json').write_text(json.dumps({'name': 'resenha', 'version': '2.5.0'}), encoding='utf-8')
        (self.src / 'Resenha.exe').touch()

    def test_payload_valido_nao_exige_assinatura_extra(self):
        meta = package_win.validate_payload(self.src, '2.5.0')
        self.assertEqual(meta['name'], 'resenha')
        self.assertFalse((self.src / 'Resenha.exe.sig').exists())

    def test_recusa_versao_errada(self):
        with self.assertRaisesRegex(ValueError, 'versão'):
            package_win.validate_payload(self.src, '3.0.0')

    def test_desinstalador_nao_pode_entrar_no_zip_do_updater(self):
        (self.src / 'Resenha-Desinstalar.exe').touch()
        with self.assertRaisesRegex(ValueError, 'Desinstalar'):
            package_win.validate_payload(self.src, '2.5.0')

    def test_release_nao_tem_mais_passo_de_assinatura_do_runtime(self):
        self.assertFalse(hasattr(package_win, 'sign_evs'))
