import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const moduleURL = new URL('../download.mjs', import.meta.url);
const downloadPage = new URL('../baixar.html', import.meta.url);
const repo = 'https://github.com/fgsecfem-dotcom/resenhagorilandia';
const fixed = `${repo}/releases/latest/download/Resenha-Setup.exe`;
const published = name => ({name, size: 180000000, browser_download_url: `${repo}/releases/download/v3.0.0/${name}`});

const load = async () => {
  assert.doesNotThrow(() => readFileSync(moduleURL), 'Falta o módulo de download');
  return import(moduleURL);
};

test('celular é web (incluindo iPad que se apresenta como Mac); Windows e Mac têm opções próprias', async () => {
  const { device } = await load();
  assert.equal(device({platform:'Windows'}), 'win');
  assert.equal(device({userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}), 'win');
  assert.equal(device({userAgent:'Mozilla/5.0 (Windows NT 10.0; ARM64)'}), 'other');
  assert.equal(device({platform:'macOS'}), 'mac');
  assert.equal(device({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',maxTouchPoints:5}), 'web');
  assert.equal(device({platform:'Android'}), 'web');
  assert.equal(device({platform:'Linux'}), 'other');
});

test('Windows mantém a URL fixa, Mac tem dois ZIPs e a versão segue o release', async () => {
  const { releaseFiles, installer } = await load();
  const result = releaseFiles({tag_name:'v3.0.0',assets:[
    published('Resenha-Setup.exe'), published('Resenha-3.0.0-mac-intel.zip'),
    published('Resenha-3.0.0-mac-apple.zip'), published('Resenha-3.0.0-Windows-x64.zip'),
  ]});
  assert.equal(installer, fixed);
  assert.deepEqual(Object.keys(result.files).sort(), ['apple','intel','portable','setup']);
  assert.equal(result.files.setup.url, fixed);
  assert.equal(result.files.apple.size, 180000000);
  assert.equal(result.version, '3.0.0');
});

test('instalador ausente, endereço alheio e tamanho inválido não são metadados válidos', async () => {
  const { releaseFiles } = await load();
  const result = releaseFiles({tag_name:'v3.0.0',assets:[
    {...published('Resenha-Setup.exe'),browser_download_url:'https://example.com/Resenha-Setup.exe'},
    {...published('Resenha-3.0.0-mac-apple.zip'),size:-1},
    published('Resenha-3.0.0-Windows-x64.zip'),
  ]});
  assert.deepEqual(Object.keys(result.files), ['portable']);
  assert.equal(releaseFiles({tag_name:null,assets:[]}), null);
});

test('HTML sem JavaScript tem links oficiais e os tamanhos do fallback publicado', () => {
  const html = readFileSync(downloadPage, 'utf8');
  for (const href of [fixed, `${repo}/releases`, `${repo}/releases/download/v2.5.0/Resenha-2.5.0-Windows-x64.zip`, `${repo}/releases/download/v2.5.0/Resenha-2.5.0-mac-apple.zip`, `${repo}/releases/download/v2.5.0/Resenha-2.5.0-mac-intel.zip`, 'https://fgsecfem-dotcom.github.io/resenhagorilandia/']) assert.ok(html.includes(`href="${href}"`), href);
  assert.match(html, /179 MB/);
  assert.match(html, /152 MB/);
  assert.match(html, /157 MB/);
});
