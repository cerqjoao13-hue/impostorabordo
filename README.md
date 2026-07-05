# 🛸 IMPOSTOR A BORDO — Nave Ícaro-7

Jogo de dedução social inspirado em Among Us, feito em HTML/CSS/JS puro no
cliente e Node.js puro (sem dependências) no servidor, para rodar direto no
navegador e ser jogado em rede local (LAN).

## Como jogar em LAN

1. Uma pessoa (o "host") precisa ter o [Node.js](https://nodejs.org) instalado.
2. O host abre um terminal nesta pasta e roda:
   ```
   node server.js
   ```
3. O terminal vai mostrar algo assim:
   ```
   Neste computador: http://localhost:3000
   Na rede local:    http://192.168.0.42:3000
   ```
4. O host abre o link `http://localhost:3000` no navegador.
5. Os demais jogadores, **conectados na mesma rede Wi-Fi/LAN**, abrem no
   navegador o endereço "Na rede local" mostrado no terminal do host
   (ex.: `http://192.168.0.42:3000`).
6. Um jogador cria a sala (host da sala) e recebe um **código de 4 letras**.
   Os outros digitam esse código para entrar.
7. O host escolhe o modo (Normal ou Esconde-Esconde) e clica em Iniciar
   Partida quando todos estiverem prontos (mínimo de 4 jogadores).

Não é necessário internet — tudo roda dentro da rede local. Se o firewall do
computador host bloquear conexões, libere a porta 3000 (TCP) para a rede local.

## Modos de jogo

- **Normal** — até 10 jogadores (8 tripulantes / 2 impostores). Tarefas,
  corpos reportáveis, botão de emergência (1 uso por jogador) e reuniões com
  votação, igual ao Among Us clássico.
- **Esconde-Esconde** — até 15 jogadores (14 tripulantes / 1 impostor). O
  impostor é revelado a todos no início da rodada. Não há reuniões nem
  votação: os tripulantes precisam sobreviver 5 minutos ou completar todas
  as tarefas, enquanto o impostor tenta "pegar" todo mundo.

## Controles

- **WASD** ou **setas** — mover
- **Botão "Usar"** — interagir com a tarefa mais próxima (ou marcar alguém no
  Esconde-Esconde)
- **Botão "Matar"** (só impostor, modo Normal) — elimina o tripulante mais
  próximo (tem cooldown de 25s)
- **Botão "Reportar corpo"** — aparece perto de um corpo, chama reunião
- **Botão "Emergência"** — perto da Cafeteria, chama reunião (1 uso por
  partida, só no modo Normal)

## Arte com emojis

Os avatares dos jogadores e os ícones das salas/tarefas usam emojis por
enquanto. Para trocar por imagens de verdade no futuro, edite:
- `public/client.js` → constantes `EMOJIS`, `ROOM_LAYOUT` e `TASK_STATIONS`
  (troque o campo `emoji` por caminhos de imagem e ajuste o `draw()` para usar
  `drawImage` em vez de `fillText`).

## Como publicar no Render (jogar pela internet, sem precisar de LAN)

1. Crie uma conta gratuita em [render.com](https://render.com) (dá pra entrar com GitHub).
2. Suba esta pasta para um repositório no GitHub (se ainda não tiver um):
   ```
   git init
   git add .
   git commit -m "Impostor a Bordo"
   git branch -M main
   git remote add origin https://github.com/SEU_USUARIO/impostor-a-bordo.git
   git push -u origin main
   ```
3. No painel do Render, clique em **New +** → **Web Service** e conecte o repositório.
4. Configure:
   - **Environment**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
5. Clique em **Deploy**. Em alguns minutos o Render te dá uma URL pública, tipo
   `https://impostor-a-bordo.onrender.com`.
6. É só compartilhar essa URL — todo mundo entra por ela, de qualquer rede
   (não precisa mais estar na mesma LAN).

O arquivo `render.yaml` já incluído deixa esse processo praticamente
automático: no Render, use **New +** → **Blueprint** e aponte para o
repositório, que ele lê as configurações sozinho.

**Atenção ao plano gratuito**: o serviço "dorme" depois de ~15 minutos sem
acesso, e a próxima pessoa a abrir o link espera de 30 a 60 segundos ele
"acordar". Para uma sessão de jogo sem esse soneca, dá para: (a) abrir o link
alguns minutos antes de chamar a galera, ou (b) migrar para o plano pago
básico (a partir de ~US$7/mês), que remove esse comportamento.

## Estrutura do projeto

```
nave-impostora/
├── server.js          servidor HTTP + WebSocket (sem dependências externas)
├── package.json
└── public/
    ├── index.html      telas do jogo
    ├── style.css        visual espacial
    └── client.js        lógica do cliente, canvas, tarefas, votação
```
