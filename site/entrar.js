'use strict';
{
  const match = /^#([a-z0-9]{4}-[a-z0-9]{4})$/i.exec(location.hash);
  const get = id => document.getElementById(id);
  if (match) {
    const code = match[1].toUpperCase();
    const url = 'resenha://entrar/' + code;
    get('codigo').textContent = code;
    get('codigo').hidden = false;
    get('web').href += '#' + code;
    get('abrir').href = url;
    get('abrir').hidden = false;
    get('alternativas').hidden = true;
    get('estado').textContent = 'Tentando abrir o Resenha…';
    setTimeout(() => {
      get('estado').textContent = 'Se o Resenha não abriu, escolha uma opção:';
      get('alternativas').hidden = false;
    }, 1500);
    location.href = url;
  } else {
    get('estado').textContent = 'O convite está sem um código válido. Confira o link com quem mandou.';
    get('alternativas').hidden = false;
  }
}
