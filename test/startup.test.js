import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { databaseUrl } from "../lib/store.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function startWithout(databaseUrlValue) {
  const env = { ...process.env };
  if (databaseUrlValue === undefined) delete env.DATABASE_URL;
  else env.DATABASE_URL = databaseUrlValue;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["server.js"], { cwd: root, env });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      resolve({ code: null, stderr, hung: true });
    }, 4000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stderr, hung: false });
    });
  });
}

describe("démarrage sans base", () => {
  it("refuse de démarrer quand DATABASE_URL est absent", async () => {
    const result = await startWithout(undefined);
    assert.equal(result.hung, false);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /DATABASE_URL/);
    assert.match(result.stderr, /Refus de démarrer/);
    assert.match(result.stderr, /Aucun stockage local, en mémoire ou public/);
  });

  it("refuse une valeur vide ou qui n’est pas Postgres", async () => {
    assert.equal(databaseUrl({}), "");
    assert.equal(databaseUrl({ DATABASE_URL: "   " }), "");
    assert.equal(databaseUrl({ DATABASE_URL: "sqlite://local.db" }), "");
    assert.equal(
      databaseUrl({ DATABASE_URL: "postgresql://pompes@127.0.0.1:5432/pompes_test" }),
      "postgresql://pompes@127.0.0.1:5432/pompes_test",
    );
    const blank = await startWithout("   ");
    assert.equal(blank.hung, false);
    assert.notEqual(blank.code, 0);
    assert.match(blank.stderr, /Refus de démarrer/);
    const sqlite = await startWithout("sqlite://local.db");
    assert.notEqual(sqlite.code, 0);
    assert.match(sqlite.stderr, /Aucun stockage local/);
  });

  it("ne prévoit aucun repli local dans le serveur", () => {
    const source = ["server.js", "lib/store.js", "app.js"]
      .map((file) => fs.readFileSync(path.join(root, file), "utf8"))
      .join("\n");
    assert.equal(/sqlite|localStorage|indexedDB|better-sqlite/i.test(source), false);
  });
});
