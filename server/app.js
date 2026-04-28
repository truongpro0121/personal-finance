const express = require("express");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const path = require("path");
const db = require("./db");

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_COOKIE = "finance_session";
const SESSION_DAYS = 7;

app.use(express.json());
app.use(express.static(path.join(__dirname, "../client")));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "../client/index.html"));
});

function parseCookies(cookieHeader = "") {
  return cookieHeader.split(";").reduce((cookies, pair) => {
    const separatorIndex = pair.indexOf("=");
    if (separatorIndex === -1) return cookies;

    const key = pair.slice(0, separatorIndex).trim();
    const value = pair.slice(separatorIndex + 1).trim();
    if (key) cookies[key] = decodeURIComponent(value);

    return cookies;
  }, {});
}

function sessionCookieOptions(maxAgeSeconds) {
  return [
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAgeSeconds}`
  ].join("; ");
}

function createSession(userId, callback) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();

  db.run(
    "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
    [token, userId, expiresAt],
    (err) => callback(err, token)
  );
}

function requireAuth(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];

  if (!token) {
    return res.status(401).json({ error: "Authentication required." });
  }

  db.get(
    `SELECT sessions.token, sessions.expires_at, users.id, users.email
     FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token = ?`,
    [token],
    (err, session) => {
      if (err) {
        return res.status(500).json({ error: "Failed to verify session." });
      }

      if (!session || new Date(session.expires_at) <= new Date()) {
        if (session) {
          db.run("DELETE FROM sessions WHERE token = ?", [token]);
        }
        res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; ${sessionCookieOptions(0)}`);
        return res.status(401).json({ error: "Authentication required." });
      }

      req.user = {
        id: session.id,
        email: session.email
      };
      req.sessionToken = token;
      next();
    }
  );
}

app.post("/api/register", async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required." });
  }

  if (password.length < 6) {
    return res.status(400).json({ error: "Password must be at least 6 characters." });
  }

  try {
    const hashedPassword = await bcrypt.hash(password, 10);

    db.run(
      "INSERT INTO users (email, password) VALUES (?, ?)",
      [email.trim().toLowerCase(), hashedPassword],
      function (err) {
        if (err) {
          return res.status(400).json({ error: "Email already exists." });
        }
        res.json({ message: "Registration successful. You can log in now." });
      }
    );
  } catch (error) {
    res.status(500).json({ error: "Server error during registration." });
  }
});

app.post("/api/login", (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required." });
  }

  db.get(
    "SELECT * FROM users WHERE email = ?",
    [email.trim().toLowerCase()],
    async (err, user) => {
      if (err) {
        return res.status(500).json({ error: "Server error during login." });
      }
      if (!user) {
        return res.status(401).json({ error: "Invalid email or password." });
      }

      const match = await bcrypt.compare(password, user.password);
      if (!match) {
        return res.status(401).json({ error: "Invalid email or password." });
      }

      createSession(user.id, (sessionErr, token) => {
        if (sessionErr) {
          return res.status(500).json({ error: "Failed to create session." });
        }

        res.setHeader(
          "Set-Cookie",
          `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${sessionCookieOptions(SESSION_DAYS * 24 * 60 * 60)}`
        );

        res.json({
          message: "Login successful.",
          email: user.email
        });
      });
    }
  );
});

app.get("/api/me", requireAuth, (req, res) => {
  res.json({ email: req.user.email });
});

app.post("/api/logout", requireAuth, (req, res) => {
  db.run("DELETE FROM sessions WHERE token = ?", [req.sessionToken], () => {
    res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; ${sessionCookieOptions(0)}`);
    res.json({ message: "Logged out successfully." });
  });
});

app.post("/api/transactions", requireAuth, (req, res) => {
  const { amount, type, category, date, note } = req.body;

  if (!amount || !type || !category || !date) {
    return res.status(400).json({ error: "Amount, type, category, and date are required." });
  }

  const normalizedAmount = Number(amount);
  if (Number.isNaN(normalizedAmount) || normalizedAmount <= 0) {
    return res.status(400).json({ error: "Amount must be a positive number." });
  }

  db.run(
    `INSERT INTO transactions (user_id, amount, type, category, date, note)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [req.user.id, normalizedAmount, type, category.trim(), date, (note || "").trim()],
    function (err) {
      if (err) {
        return res.status(500).json({ error: "Failed to add transaction." });
      }

      res.json({
        message: "Transaction added successfully.",
        transactionId: this.lastID
      });
    }
  );
});

app.delete("/api/transactions/:transactionId", requireAuth, (req, res) => {
  const { transactionId } = req.params;

  db.run(
    "DELETE FROM transactions WHERE id = ? AND user_id = ?",
    [transactionId, req.user.id],
    function (err) {
      if (err) {
        return res.status(500).json({ error: "Failed to delete transaction." });
      }

      if (this.changes === 0) {
        return res.status(404).json({ error: "Transaction not found." });
      }

      res.json({ message: "Transaction deleted successfully." });
    }
  );
});

app.get("/api/transactions", requireAuth, (req, res) => {
  const { type = "", category = "" } = req.query;

  let sql = "SELECT * FROM transactions WHERE user_id = ?";
  const params = [req.user.id];

  if (type) {
    sql += " AND type = ?";
    params.push(type);
  }

  if (category) {
    sql += " AND LOWER(category) LIKE ?";
    params.push(`%${category.toLowerCase()}%`);
  }

  sql += " ORDER BY date DESC, id DESC";

  db.all(sql, params, (err, rows) => {
    if (err) {
      return res.status(500).json({ error: "Failed to fetch transactions." });
    }
    res.json(rows);
  });
});

app.get("/api/summary", requireAuth, (req, res) => {
  db.all(
    "SELECT type, amount FROM transactions WHERE user_id = ?",
    [req.user.id],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ error: "Failed to fetch summary." });
      }

      let income = 0;
      let expense = 0;

      rows.forEach((item) => {
        if (item.type === "income") {
          income += Number(item.amount);
        } else {
          expense += Number(item.amount);
        }
      });

      res.json({
        income,
        expense,
        balance: income - expense
      });
    }
  );
});

app.get("/api/monthly", requireAuth, (req, res) => {
  db.all(
    `SELECT substr(date, 1, 7) AS month,
            SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END) AS income,
            SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END) AS expense
     FROM transactions
     WHERE user_id = ?
     GROUP BY substr(date, 1, 7)
     ORDER BY month ASC`,
    [req.user.id],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ error: "Failed to fetch monthly summary." });
      }
      res.json(rows);
    }
  );
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
