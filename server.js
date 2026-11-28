import express from "express";
import { WebSocket } from "ws";
import { randomUUID } from "crypto";

const app = express();
app.use(express.json());
app.use(express.static("public"));

const KAHOOT_WS = "wss://kahoot.it/cometd";

let gameState = {
  running: false,
  pin: null,
  botCount: 0,
  joined: 0,
  bots: [],
};

function randomName() {
  const a = ["Zebrs","Kaķis","Lapsa","Vilks","Pūce","Bebrs","Alnis","Ežuks"];
  return a[Math.floor(Math.random() * a.length)] + Math.floor(Math.random() * 900 + 100);
}

function buildClientId() {
  return randomUUID().replace(/-/g, "").substring(0, 10);
}

function spawnBot(pin, nickname) {
  return new Promise((resolve, reject) => {
    const clientId = buildClientId();
    const ws = new WebSocket(`${KAHOOT_WS}?clientId=${clientId}`, {
      headers: { Origin: "https://kahoot.it" },
    });

    let msgId = 0;
    const nextId = () => String(++msgId);
    const send = (channel, data) =>
      ws.send(JSON.stringify({ id: nextId(), channel, data: JSON.stringify(data), clientId }));

    ws.on("open", () => {
      ws.send(JSON.stringify({ id: nextId(), channel: "/meta/handshake", version: "1.0", supportedConnectionTypes: ["websocket"], clientId }));
    });

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw);

      if (msg.channel === "/meta/handshake" && msg.successful) {
        ws.send(JSON.stringify({ id: nextId(), channel: "/meta/connect", clientId, connectionType: "websocket" }));
        send("/service/player", { content: JSON.stringify({ gameid: pin, host: "kahoot.it", name: nickname, type: "login" }), id: 1 });
        gameState.joined++;
        resolve(ws);
      }

      const content = msg.data ? safeParse(msg.data) : null;
      if (!content) return;

      // Jautājuma sākums -> izvēlas nejaušu atbildi (0 līdz 3)
      if (content.type === "question_start") {
        const idx = content.content?.questionIndex ?? content.content?.questionNumber ?? 0;
        const randomChoice = Math.floor(Math.random() * 4); // Nejauša poga 0, 1, 2 vai 3
        const delay = 300 + Math.random() * 1200;
        
        setTimeout(() => {
          send("/service/player", {
            content: JSON.stringify({ type: "answer", gameid: pin, questionIndex: idx, choice: randomChoice }),
            id: idx + 10,
          });
        }, delay);
      }
    });

    ws.on("error", reject);
  });
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}

app.post("/api/start", async (req, res) => {
  const { pin, count } = req.body;
  if (!pin) return res.status(400).json({ error: "Vajag spēles PIN!" });

  try {
    gameState = { running: true, pin, botCount: count || 25, joined: 0, bots: [] };

    for (let i = 0; i < gameState.botCount; i++) {
      const ws = await spawnBot(pin, randomName());
      gameState.bots.push(ws);
      await new Promise((r) => setTimeout(r, 150));
    }
    res.json({ ok: true, joined: gameState.joined });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get("/api/status", (req, res) => {
  res.json({ running: gameState.running, joined: gameState.joined, botCount: gameState.botCount });
});

app.post("/api/stop", (req, res) => {
  gameState.bots.forEach((ws) => ws.close());
  gameState = { running: false, pin: null, botCount: 0, joined: 0, bots: [] };
  res.json({ ok: true });
});

app.listen(3000, () => console.log("http://localhost:3000"));
