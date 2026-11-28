import express from "express";
import Kahoot from "kahoot.js-updated";

const app = express();
app.use(express.json());
app.use(express.static("public"));

let activeBots = [];

app.post("/api/start", async (req, res) => {
  const { pin, count } = req.body;
  if (!pin) return res.status(400).json({ error: "Vajag spēles PIN!" });

  const botCount = parseInt(count) || 25;
  activeBots = [];
  let joinedCount = 0;

  try {
    for (let i = 0; i < botCount; i++) {
      const client = new Kahoot();
      const nickname = "Bot_" + Math.floor(Math.random() * 9000 + 1000);

      // Pievienojamies spēlei
      client.join(pin, nickname).catch((err) => {
        console.log(`Bota kļūda: ${err.message}`);
      });

      client.on("Joined", () => {
        joinedCount++;
      });

      // Kad sākas jautājums, izvēlamies nejaušu atbildi (0 līdz 3)
      client.on("QuestionStart", (question) => {
        const randomChoice = Math.floor(Math.random() * 4);
        const delay = 300 + Math.random() * 1000;
        
        setTimeout(() => {
          question.answer(randomChoice).catch(() => {});
        }, delay);
      });

      activeBots.push(client);
      
      // Neliela pauze starp botu pievienošanu, lai nepārslogotu serveri
      await new Promise((r) => setTimeout(r, 200));
    }

    res.json({ ok: true, joined: botCount });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/stop", (req, res) => {
  activeBots.forEach((client) => {
    try {
      client.leave();
    } catch (e) {}
  });
  activeBots = [];
  res.json({ ok: true });
});

app.listen(3000, () => console.log("Server running on port 3000"));
