import express from "express";
import { WebSocket } from "ws";

const app = express();
app.use(express.json());
app.use(express.static("public"));

let gameState = {
  running: false,
  pin: null,
  botCount: 0,
  joined: 0,
  bots: [],
};

function randomName() {
  const a = ["Zebrs", "Kaķis", "Lapsa", "Vilks", "Pūce", "Bebrs", "Alnis", "Ežuks"];
  return a[Math.floor(Math.random() * a.length)] + Math.floor(Math.random() * 900 + 100);
}

async function getKahootSession() {
  const res = await fetch("https://kahoot.it/rest/session", {
    headers: { 
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      "Referer": "https://kahoot.it/"
    },
  });
  if (!res.ok) throw new Error(`Nevarēja iegūt Kahoot sesiju: ${res.status}`);
  
  const tokenHeader = res.headers.get("x-kahoot-session-token");
  const cookies = res.headers.get("set-cookie") || "";
  
  let decodedToken = tokenHeader;
  try {
    decodedToken = Buffer.from(tokenHeader, "base64").toString("utf8");
  } catch {}
  
  return { cookies, token: decodedToken };
}

function spawnBot(pin, nickname) {
  return new Promise(async (resolve, reject) => {
    try {
      const session = await getKahootSession();
      const wsUrl = `wss://kahoot.it/cometd/${pin}/${session.token}`;
      
      const ws = new WebSocket(wsUrl, {
        headers: {
          "Origin": "https://kahoot.it",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          "Cookie": session.cookies
        },
      });

      let msgId = 0;
      const nextId = () => String(++msgId);
      const send = (channel, data) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify([{
            id: nextId(),
            channel,
            data,
            clientId: ws.clientId,
            advice: { timeout: 0 }
          }]));
        }
      };

      ws.on("open", () => {
        ws.send(JSON.stringify([{
          id: nextId(),
          version: "1.0",
          minimumVersion: "1.0",
          channel: "/meta/handshake",
          supportedConnectionTypes: ["websocket", "long-polling"],
          advice: { timeout: 60000, interval: 0 }
        }]));
      });

      ws.on("message", (raw) => {
        let messages;
        try { messages = JSON.parse(raw); } catch { return; }

        for (const msg of messages) {
          if (msg.channel === "/meta/handshake") {
            if (msg.successful) {
              ws.clientId = msg.clientId;
              ws.send(JSON.stringify([{
                id: nextId(),
                channel: "/meta/connect",
                clientId: ws.clientId,
                connectionType: "websocket",
                advice: { timeout: 0 }
              }]));

              setTimeout(() => {
                send("/service/controller", {
                  type: "login",
                  gameid: pin,
                  host: "kahoot.it",
                  name: nickname
                });
              }, 300);
            } else {
              console.log("Handshake neizdevās:", msg);
            }
          }

          if (msg.channel === "/service/player" || msg.channel === "/service/controller") {
            const content = typeof msg.data === "string" ? safeParse(msg.data) : msg.data;
            if (content) {
              console.log("Saņemts no Kahoot:", content);
              if (!ws.isJoined && (content.type === "loginResponse" || content.name === nickname || content.valid === true || content.id)) {
                ws.isJoined = true;
                gameState.joined++;
              }

              if (content.type === "question_start") {
                const idx = content.questionIndex ?? 0;
                const randomChoice = Math.floor(Math.random() * 4);
                const delay = 300 + Math.random() * 1000;

                setTimeout(() => {
                  send("/service/controller", {
                    type: "answer",
                    gameid: pin,
                    questionIndex: idx,
                    choice: randomChoice
                  });
                }, delay);
              }
            }
          }
        }
      });

      ws.on("error", (err) => {
        console.error("WebSocket kļūda:", err.message);
        reject(err);
      });

      resolve(ws);
    } catch (e) {
      console.error("Bota izveides kļūda:", e.message);
      reject(e);
    }
  });
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}

app.post("/api/start", async (req, res) => {
  const { pin, count } = req.body;
  if (!pin) return res.status(400).json({ error: "Vajag spēles PIN!" });

  const botCount = parseInt(count) || 25;
  gameState = { running: true, pin, botCount, joined: 0, bots: [] };

  res.json({ ok: true });

  for (let i = 0; i < botCount; i++) {
    if (!gameState.running) break;
    try {
      const ws = await spawnBot(pin, randomName());
      gameState.bots.push(ws);
    } catch (e) {
      console.error("Neizdevās pievienot botu nr.", i);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
});

app.get("/api/status", (req, res) => {
  res.json({
    running: gameState.running,
    joined: gameState.joined,
    botCount: gameState.botCount
  });
});

app.post("/api/stop", (req, res) => {
  gameState.bots.forEach((ws) => { try { ws.close(); } catch {} });
  gameState = { running: false, pin: null, botCount: 0, joined: 0, bots: [] };
  res.json({ ok: true });
});

app.listen(3000, () => console.log("Server running on port 3000"));
