import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { getIdentity } from "../cursor/identity.js";

const saved = {
  CURSOR_APP_ID: process.env.CURSOR_APP_ID,
  POMPES_DEV: process.env.POMPES_DEV,
  VERCEL: process.env.VERCEL,
};

function restore() {
  for (const key of Object.keys(saved)) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
}

describe("visiteur simulé", () => {
  after(restore);

  it("exige POMPES_DEV=1 et ignore VERCEL", async () => {
    delete process.env.CURSOR_APP_ID;
    delete process.env.POMPES_DEV;
    process.env.VERCEL = "1";
    const blocked = await getIdentity({ headers: {} });
    assert.equal(blocked.verified, false);
    assert.equal(blocked.reason, "missing_header");

    process.env.POMPES_DEV = "1";
    delete process.env.VERCEL;
    const simulated = await getIdentity({ headers: {} });
    assert.equal(simulated.verified, true);
    assert.equal(simulated.simulated, true);
    assert.equal(simulated.kind, "person");
    assert.equal(simulated.name, "David");
    assert.equal(simulated.sub, "user:0");
  });

  it("n’utilise pas le visiteur simulé quand CURSOR_APP_ID est défini", async () => {
    process.env.CURSOR_APP_ID = "app_test";
    process.env.POMPES_DEV = "1";
    const identity = await getIdentity({ headers: {} });
    assert.equal(identity.verified, false);
    assert.equal(identity.reason, "missing_header");
  });
});
