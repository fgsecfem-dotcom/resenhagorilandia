'use strict';
// Usa o Roslyn já verificado por SHA-256 pelo build da ilha.
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { toolset } = require('../../build-island-helper');
const root = path.resolve(__dirname, '../../..');

(async () => {
  const out = process.argv[2];
  if (!out || process.platform !== 'win32') throw new Error('Informe o caminho do EXE de saída no Windows.');
  const csc = await toolset();
  const wpf = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'WPF');
  execFileSync(csc, ['/nologo', '/deterministic', '/debug-', '/warnaserror+', '/optimize+', '/target:winexe',
    '/platform:anycpu', '/langversion:7.3', '/codepage:65001', `/pathmap:${root}=C:\\resenha`, `/out:${out}`,
    `/win32manifest:${path.join(__dirname, 'SetupUI.manifest')}`,
    ...['WindowsBase', 'PresentationCore', 'PresentationFramework'].map(n => `/reference:${path.join(wpf, n + '.dll')}`),
    '/reference:System.Xaml.dll', `/resource:${path.join(__dirname, 'SetupUI.xaml')},Tela`,
    path.join(__dirname, 'SetupUI.cs')], {stdio: 'inherit'});
})().catch(error => { console.error(error.message); process.exitCode = 1; });
