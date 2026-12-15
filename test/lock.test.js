import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

const lock = JSON.parse(fs.readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));

function walk(name, seen = new Set()) {
  const key = "node_modules/" + name;
  if (seen.has(key)) return [];
  seen.add(key);
  const pkg = lock.packages[key];
  assert.ok(pkg, key);
  const specs = { ...pkg.dependencies, ...pkg.optionalDependencies };
  const rest = [];
  for (const [dep, spec] of Object.entries(specs)) {
    assert.equal(/[\^~><=*]|\s/.test(spec), false, dep + " " + spec);
    rest.push(...walk(dep, seen));
  }
  return [{ name, ...pkg }, ...rest];
}

describe("verrou pg", () => {
  it("fixe pg et ses dépendances sans script d’installation", () => {
    assert.equal(lock.packages[""].dependencies.pg, "8.23.1");
    const packages = walk("pg");
    for (const pkg of packages) {
      assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
      assert.match(pkg.integrity, /^sha512-/);
      const scripts = pkg.scripts || {};
      assert.equal(scripts.install, undefined, pkg.name);
      assert.equal(scripts.postinstall, undefined, pkg.name);
    }
    assert.deepEqual(
      packages.map((pkg) => pkg.name + "@" + pkg.version),
      [
        "pg@8.23.1",
        "pg-connection-string@2.14.1",
        "pg-pool@3.14.0",
        "pg-protocol@1.16.1",
        "pg-types@2.2.0",
        "pg-int8@1.0.1",
        "postgres-array@2.0.0",
        "postgres-bytea@1.0.1",
        "postgres-date@1.0.7",
        "postgres-interval@1.2.0",
        "xtend@4.0.2",
        "pgpass@1.0.5",
        "split2@4.2.0",
        "pg-cloudflare@1.4.1",
      ],
    );
  });
});
