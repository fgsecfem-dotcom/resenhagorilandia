// Não interprete a URL como endereço, argumento ou comando. Só existe a rota entrar.
function protocolCode(value) {
  if (typeof value !== 'string' || value.length !== 'resenha://entrar/K7P4-QX9M'.length) return '';
  return /^resenha:\/\/entrar\/([a-z0-9]{4}-[a-z0-9]{4})$/i.exec(value)?.[1].toUpperCase() || '';
}

function registerInvite(app, platform, executable, portable) {
  if (platform === 'win32' && app.isPackaged) return app.setAsDefaultProtocolClient('resenha', portable || executable);
}

module.exports = { protocolCode, registerInvite };
