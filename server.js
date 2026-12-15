import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { IdentityError, requireIdentity } from "./cursor/identity.js";
import { acceptToday, parseDay, parseSets } from "./lib/dates.js";
import {
  closePool,
  createSession,
  databaseUrl,
  deleteSession,
  ensureSchema,
  exportSessions,
  getPool,
  markBackupWarning,
  progression,
} from "./lib/store.js";

const root = path.dirname(fileURLToPath(import.meta.url));

const FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
  "/sw.js": ["sw.js", "text/javascript; charset=utf-8"],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
  "/icon-180.png": ["icon-180.png", "image/png"],
  "/icon-192.png": ["icon-192.png", "image/png"],
  "/icon-512.png": ["icon-512.png", "image/png"],
  "/icon-maskable-512.png": ["icon-maskable-512.png", "image/png"],
  "/check.html": ["check.html", "text/html; charset=utf-8"],
  "/rebuild.html": ["rebuild.html", "text/html; charset=utf-8"],
  "/restore.html": ["restore.html", "text/html; charset=utf-8"],
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self'; img-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

function send(res, status, body, type, extra = {}) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": type,
    "Cache-Control": "no-store",
    ...extra,
  });
  res.end(body);
}

function sendJson(res, status, payload) {
  send(res, status, JSON.stringify(payload), "application/json; charset=utf-8");
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 4096) {
        reject(Object.assign(new Error("too_large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve(null);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("bad_json"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

async function viewer(req) {
  const identity = await requireIdentity(req, { onFailure: "throw" });
  if (identity.kind !== "person") {
    throw new IdentityError(403, "person_required");
  }
  return identity;
}

async function handle(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname.startsWith("/api/")) {
    await handleApi(req, res, url);
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { error: "method" });
    return;
  }
  const file = FILES[url.pathname];
  if (!file) {
    send(res, 404, "Introuvable", "text/plain; charset=utf-8");
    return;
  }
  const body = fs.readFileSync(path.join(root, file[0]));
  send(res, 200, req.method === "HEAD" ? undefined : body, file[1]);
}

function headerValue(req, name) {
  const raw = req.headers[name];
  if (Array.isArray(raw)) return raw.join(", ");
  return typeof raw === "string" ? raw : "";
}

function guardWrite(req) {
  if (req.method !== "POST" && req.method !== "DELETE") return null;
  const site = headerValue(req, "sec-fetch-site").trim().toLowerCase();
  if (site !== "" && site !== "same-origin") return { status: 403, error: "forbidden" };
  const type = headerValue(req, "content-type").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { status: 415, error: "content-type" };
  return null;
}

async function handleApi(req, res, url) {
  const blocked = guardWrite(req);
  if (blocked) {
    sendJson(res, blocked.status, { error: blocked.error });
    return;
  }
  const identity = await viewer(req);
  const db = getPool();
  const today = acceptToday(url.searchParams.get("today") || undefined);

  if (req.method === "GET" && url.pathname === "/api/export") {
    const format = url.searchParams.get("format");
    if (format !== "json" && format !== "csv") {
      sendJson(res, 400, { error: "invalid" });
      return;
    }
    const sessions = await exportSessions(db, {
      userSub: identity.sub,
      stage: identity.stage,
    });
    if (format === "csv") {
      send(res, 200, toCsv(sessions), "text/csv; charset=utf-8", {
        "Content-Disposition": "attachment; filename=\"pompes.csv\"",
      });
      return;
    }
    send(res, 200, JSON.stringify({ sessions }, null, 2), "application/json; charset=utf-8", {
      "Content-Disposition": "attachment; filename=\"pompes.json\"",
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/avertissement") {
    await markBackupWarning(db, { userSub: identity.sub, stage: identity.stage });
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/progression") {
    const data = await progression(db, {
      userSub: identity.sub,
      stage: identity.stage,
      today,
    });
    sendJson(res, 200, {
      viewer: { name: identity.name || "" },
      ...data,
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/seances") {
    const body = await readBody(req);
    const sets = body && typeof body === "object" ? parseSets(body.sets) : null;
    const performedOn = body && typeof body === "object"
      ? parseDay(body.performedOn || today, today)
      : null;
    if (!sets || !performedOn) {
      sendJson(res, 400, { error: "invalid" });
      return;
    }
    const session = await createSession(db, {
      userSub: identity.sub,
      stage: identity.stage,
      performedOn,
      sets,
    });
    sendJson(res, 201, { session });
    return;
  }

  const match = url.pathname.match(/^\/api\/seances\/([0-9a-f-]{36})$/);
  if (req.method === "DELETE" && match) {
    const removed = await deleteSession(db, {
      userSub: identity.sub,
      stage: identity.stage,
      id: match[1],
    });
    sendJson(res, removed ? 200 : 404, { removed });
    return;
  }

  sendJson(res, 404, { error: "introuvable" });
}

function csvCell(value) {
  return '"' + String(value ?? "").replace(/"/g, '""') + '"';
}

function toCsv(sessions) {
  const lines = ["date,seance,heure,serie,pompes"];
  for (const session of sessions) {
    session.sets.forEach((reps, index) => {
      lines.push([
        session.performedOn,
        session.id,
        session.createdAt,
        index + 1,
        reps,
      ].map(csvCell).join(","));
    });
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      await handle(req, res);
    } catch (err) {
      if (err instanceof IdentityError) {
        sendJson(res, err.status, { error: err.status === 401 ? "unauthorized" : "forbidden" });
        return;
      }
      if (err && (err.status === 400 || err.status === 413)) {
        sendJson(res, err.status, { error: err.status === 413 ? "too_large" : "invalid" });
        return;
      }
      if (err && err.code === "database_unconfigured") {
        sendJson(res, 503, { error: "database" });
        return;
      }
      console.error("request", err && err.code ? err.code : "error");
      sendJson(res, 500, { error: "erreur" });
    }
  });
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  if (!databaseUrl()) {
    console.error(
      "DATABASE_URL manquant ou invalide. Refus de démarrer. "
      + "Les séances vont seulement dans la base Postgres de l'app. "
      + "Aucun stockage local, en mémoire ou public.",
    );
    process.exit(1);
  }
  const appId = typeof process.env.CURSOR_APP_ID === "string" ? process.env.CURSOR_APP_ID.trim() : "";
  const dev = typeof process.env.POMPES_DEV === "string" && process.env.POMPES_DEV.trim() === "1";
  if (!appId && !dev) {
    console.error(
      "CURSOR_APP_ID manquant. Refus de démarrer. "
      + "Le visiteur simulé exige POMPES_DEV=1.",
    );
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 3000;
  ensureSchema()
    .then(() => {
      const server = createServer();
      server.listen(port, "0.0.0.0", () => {
        console.log("pompes prêt sur le port " + port);
      });
    })
    .catch((err) => {
      console.error("database", err && err.code ? err.code : "error");
      closePool().finally(() => process.exit(1));
    });
}
