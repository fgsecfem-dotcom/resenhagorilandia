# Resenha 3.1.1

## Corrigido
- **Atualização automática no Windows:** um arquivo solto na pasta do Resenha, como o atalho de outro programa, impedia o app de se atualizar. Agora ele vai junto na troca e continua lá.
- Se a pasta não for só do Resenha, o aviso explica o motivo e cita os arquivos.

## Se o seu Resenha não atualiza
Se aparecer "Há arquivos adicionais na pasta do app", tire da pasta do Resenha o que não for dele (atalhos, fotos, outros arquivos) e espere a próxima checagem ou abra o app de novo. É só desta vez.

## Novidades da 3.1
Visual novo, câmera na call e um tema só, com nove cores. [Veja tudo aqui](https://github.com/fgsecfem-dotcom/resenhagorilandia/releases/tag/v3.1.0).

## Instalar no Mac sem o aviso de malware
O macOS avisa que não conseguiu verificar o app porque ele não tem o certificado pago da Apple. Não é um vírus. Para instalar sem o aviso, abra o Terminal, cole esta linha e aperte Enter:

```sh
curl -fsSL https://raw.githubusercontent.com/fgsecfem-dotcom/resenhagorilandia/main/tools/instalar-mac.sh | sh
```
