#!/bin/sh
# Instala ou atualiza o Resenha no Mac: baixa a última release, confere o SHA-256 e coloca o app em Aplicativos.
# O app não tem o certificado pago da Apple. Baixado pelo navegador, o macOS mostra o aviso de "malware" até a pessoa
# clicar em "Abrir Mesmo Assim"; por aqui ele não recebe essa marca de download e abre direto.
set -eu
BASE="https://github.com/fgsecfem-dotcom/resenhagorilandia/releases/latest/download"
falha() { echo "Não instalei: $1" >&2; exit 1; }
[ "$(uname -s)" = Darwin ] || falha "este instalador é só para Mac."
[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 13 ] || falha "o Resenha precisa do macOS 13 ou mais novo."
if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then TIPO=apple; else TIPO=intel; fi
! pgrep -qx Resenha || falha "o Resenha está aberto. Feche com Cmd+Q e rode de novo."

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
curl -fsSL "$BASE/SHA256SUMS-mac.txt" | tr -d '\r' > "$TMP/somas" || falha "sem acesso ao GitHub."
LINHA=$(grep -E "^[0-9a-f]{64}  Resenha-[0-9.]+-mac-$TIPO\.zip$" "$TMP/somas") || falha "a última versão não tem pacote para este Mac."
NOME=${LINHA#*  }
echo "Baixando ${NOME}..."
curl -fL --progress-bar "$BASE/$NOME" -o "$TMP/$NOME" || falha "o download não terminou."
(cd "$TMP" && echo "$LINHA" | shasum -a 256 -c - >/dev/null 2>&1) || falha "o arquivo baixado não confere com o publicado."
ditto -x -k "$TMP/$NOME" "$TMP/novo"
codesign --verify --deep --strict "$TMP/novo/Resenha.app" || falha "a assinatura do app está quebrada."

DEST=/Applications; [ -w "$DEST" ] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }
# Guarda a versão antiga até a nova estar no lugar.
[ ! -d "$DEST/Resenha.app" ] || mv "$DEST/Resenha.app" "$TMP/antigo.app"
if ! mv "$TMP/novo/Resenha.app" "$DEST/Resenha.app"; then
  [ ! -d "$TMP/antigo.app" ] || mv "$TMP/antigo.app" "$DEST/Resenha.app"
  falha "não consegui gravar em ${DEST}."
fi
echo "Pronto: Resenha instalado em ${DEST}. Suas salas e configurações continuam onde estavam."
[ -n "${RESENHA_NAO_ABRIR:-}" ] || open "$DEST/Resenha.app"
