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
  answerKey: [], // [{ choices: [{answerId, correct}], time }]
  bots: [],
};

// --- Palīgfunkcijas ---

function randomName() {
  const a = ["Zebrs","Kaķis","Lapsa","Vilks","Pūce","Bebrs","Alnis","Ežuks"];
  return a[Math.floor(Math.random() * a.length)] + Math.floor(Math.random() * 900 + 100);
}

// Kahoot cometd protokols: klienta ID + handshake
function buildClientId() {
  return randomUUID().replace(/-/g, "").substring(0, 10);
}

async function fetchAnswerKey(kahootId) {
  const res = await fetch(`https://create.kahoot.it/rest/kahoots/${kahootId}`);
  if (!res.ok) throw new Error("Nevarēja ielādēt kahoot datus (vai nav publisks)");
  const data = await res.json();
  return data.questions.map((q) => ({
    choices: (q.choices || []).map((c) => ({ answerId: c.answerId ?? c.id, correct: c.correct })),
    time: q.time,
  }));
}

// --- Viens bots ---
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
      // cometd handshake
      ws.send(JSON.stringify({ id: nextId(), channel: "/meta/handshake", version: "1.0", supportedConnectionTypes: ["websocket"], clientId }));
    });

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw);

      // handshake atbilde -> pieslēgties kanālam + join
      if (msg.channel === "/meta/handshake" && msg.successful) {
        ws.send(JSON.stringify({ id: nextId(), channel: "/meta/connect", clientId, connectionType: "websocket" }));
        send("/service/player", { content: JSON.stringify({ gameid: pin, host: "kahoot.it", name: nickname, type: "login" }), id: 1 });
        gameState.joined++;
        resolve(ws);
      }

      // spēles notikumi
      const content = msg.data ? safeParse(msg.data) : null;
      if (!content) return;

      // jautājuma sākums -> atbildi
      if (content.type === "question_start") {
        const idx = content.content?.questionIndex ?? content.content?.questionNumber ?? 0;
        const key = gameState.answerKey[idx];
        if (key) {
          const correct = key.choices.find((c) => c.correct);
          if (correct) {
            const delay = 300 + Math.random() * 1200;
            setTimeout(() => {
              send("/service/player", {
                content: JSON.stringify({ type: "answer", gameid: pin, questionIndex: idx, choice: correct.answerId }),
                id: idx + 10,
              });
            }, delay);
          }
        }
      }
    });

    ws.on("error", reject);
  });
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}

// --- API ---

app.post("/api/start", async (req, res) => {
  const { pin, kahootId, count } = req.body;
  if (!pin || !kahootId) return res.status(400).json({ error: "Vajag PIN un kahoot ID" });

  try {
    gameState = { running: true, pin, botCount: count || 25, joined: 0, answerKey: await fetchAnswerKey(kahootId), bots: [] };

    for (let i = 0; i < gameState.botCount; i++) {
      const ws = await spawnBot(pin, randomName());
      gameState.bots.push(ws);
      await new Promise((r) => setTimeout(r, 150)); // neliela pauze starp join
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
  gameState = { running: false, pin: null, botCount: 0, joined: 0, answerKey: [], bots: [] };
  res.json({ ok: true });
});

app.listen(3000, () => console.log("http://localhost:3000"));
