import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createServer } from "../server.js";
import {
  closePool,
  createSession,
  deleteSession,
  ensureSchema,
  exportSessions,
  getPool,
  progression,
} from "../lib/store.js";

process.env.DATABASE_URL = "postgresql://pompes@127.0.0.1:5432/pompes_test";
process.env.POMPES_DEV = "1";
delete process.env.CURSOR_APP_ID;

async function wipe(db, userSub) {
  await db.query("DELETE FROM sessions WHERE user_sub = $1", [userSub]);
  await db.query("DELETE FROM notices WHERE user_sub = $1", [userSub]);
}

const OWNERS = ["user:0", "user:test-a", "user:test-b", "user:other"];

describe("progression", { concurrency: 1 }, () => {
  let server;
  let base;

  before(async () => {
    const db = getPool();
    await ensureSchema(db);
    for (const owner of OWNERS) await wipe(db, owner);
    server = createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = "http://127.0.0.1:" + server.address().port;
  });

  after(async () => {
    const db = getPool();
    for (const owner of OWNERS) await wipe(db, owner);
    if (server) await new Promise((resolve) => server.close(resolve));
    await closePool();
  });

  it("garde une séance après une nouvelle lecture, et la cache aux autres", async () => {
    const db = getPool();
    const today = "2026-12-15";
    await createSession(db, {
      userSub: "user:test-a",
      stage: "production",
      performedOn: "2026-12-14",
      sets: [10, 10],
    });
    await createSession(db, {
      userSub: "user:test-a",
      stage: "production",
      performedOn: "2026-12-13",
      sets: [8],
    });
    const created = await createSession(db, {
      userSub: "user:test-a",
      stage: "production",
      performedOn: today,
      sets: [12, 8],
    });
    await createSession(db, {
      userSub: "user:test-b",
      stage: "production",
      performedOn: today,
      sets: [99],
    });
    await createSession(db, {
      userSub: "user:test-a",
      stage: "preview",
      performedOn: today,
      sets: [3],
    });

    const view = await progression(db, { userSub: "user:test-a", stage: "production", today });
    assert.equal(view.todayTotal, 20);
    assert.equal(view.streak, 3);
    assert.ok(view.sessions.some((session) => session.id === created.id && session.sets.join() === "12,8"));
    assert.equal(view.sessions.some((session) => session.sets.includes(99) || session.sets.includes(3)), false);
    assert.equal(view.showBackupWarning, true);

    const other = await progression(db, { userSub: "user:test-b", stage: "production", today });
    assert.equal(other.todayTotal, 99);
    assert.equal(other.sessions.length, 1);

    const stolen = await deleteSession(db, {
      userSub: "user:test-b",
      stage: "production",
      id: created.id,
    });
    assert.equal(stolen, false);
    const again = await progression(db, { userSub: "user:test-a", stage: "production", today });
    assert.ok(again.sessions.some((session) => session.id === created.id));
  });

  it("exporte seulement les séances de la personne connectée", async () => {
    const db = getPool();
    await createSession(db, {
      userSub: "user:other",
      stage: "production",
      performedOn: "2026-12-15",
      sets: [287],
    });
    const mine = await exportSessions(db, { userSub: "user:test-a", stage: "production" });
    const foreign = mine.some((session) => session.sets.includes(287));
    assert.equal(foreign, false);
    assert.ok(mine.some((session) => session.sets.includes(12)));

    const today = new Date().toISOString().slice(0, 10);
    const res = await fetch(base + "/api/seances", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sets: [22, 18], performedOn: today, userSub: "user:other" }),
    });
    assert.equal(res.status, 201);
    const saved = await res.json();
    const reloaded = await fetch(base + "/api/progression?today=" + today);
    const body = await reloaded.json();
    assert.equal(body.viewer.name, "David");
    assert.ok(body.sessions.some((session) => session.id === saved.session.id));
    assert.equal(body.todayTotal, 40);
    assert.equal(body.showBackupWarning, true);

    const exported = await fetch(base + "/api/export?format=json");
    assert.equal(exported.headers.get("content-disposition"), "attachment; filename=\"pompes.json\"");
    const file = await exported.json();
    assert.equal(JSON.stringify(file).includes("287"), false);
    assert.ok(file.sessions.some((session) => session.sets.join() === "22,18"));

    const csv = await fetch(base + "/api/export?format=csv");
    const text = await csv.text();
    assert.match(text, /date,seance,heure,serie,pompes/);
    assert.match(text, /22/);
    assert.equal(text.includes("287"), false);

    const warned = await fetch(base + "/api/avertissement", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(warned.status, 200);
    const after = await fetch(base + "/api/progression?today=" + today);
    const hidden = await after.json();
    assert.equal(hidden.showBackupWarning, false);
    const stillOther = await progression(db, {
      userSub: "user:test-a",
      stage: "production",
      today,
    });
    assert.equal(stillOther.showBackupWarning, true);
  });

  it("refuse une écriture forgée depuis un autre site", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const missingType = await fetch(base + "/api/seances", {
      method: "POST",
      body: JSON.stringify({ sets: [5], performedOn: today }),
    });
    assert.equal(missingType.status, 415);

    const crossSite = await fetch(base + "/api/seances", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "cross-site",
      },
      body: JSON.stringify({ sets: [5], performedOn: today }),
    });
    assert.equal(crossSite.status, 403);

    const sameSite = await fetch(base + "/api/avertissement", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "same-site",
      },
      body: "{}",
    });
    assert.equal(sameSite.status, 403);

    const created = await fetch(base + "/api/seances", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ sets: [7], performedOn: today }),
    });
    assert.equal(created.status, 201);
    const saved = await created.json();

    const bareDelete = await fetch(base + "/api/seances/" + saved.session.id, { method: "DELETE" });
    assert.equal(bareDelete.status, 415);

    const foreignDelete = await fetch(base + "/api/seances/" + saved.session.id, {
      method: "DELETE",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "cross-site",
      },
    });
    assert.equal(foreignDelete.status, 403);

    const removed = await fetch(base + "/api/seances/" + saved.session.id, {
      method: "DELETE",
      headers: {
        "content-type": "application/json; charset=utf-8",
        "sec-fetch-site": "same-origin",
      },
    });
    assert.equal(removed.status, 200);
  });

  it("refuse l’export sans identité quand l’app est publiée", async () => {
    process.env.CURSOR_APP_ID = "app_test";
    try {
      const res = await fetch(base + "/api/export?format=json");
      assert.equal(res.status, 401);
    } finally {
      delete process.env.CURSOR_APP_ID;
    }
  });
});
