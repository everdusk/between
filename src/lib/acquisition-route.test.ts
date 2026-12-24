import assert from "node:assert/strict";
import { it } from "node:test";
import { NextRequest } from "next/server";
import { OPTIONS, POST } from "../app/api/acquisition/route";

const landing = "https://feelbetween.app";
const api = "https://www.between-journal.ru/api/acquisition";
function request(origin: string, method: "POST" | "OPTIONS", body?: string) {
  return new NextRequest(api, {
    method, headers: { origin, "content-type": "application/json" }, body,
  });
}

it("allows only the deployed landing to preflight attribution without credentials", async () => {
  const allowed = await OPTIONS(request(landing, "OPTIONS"));
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), landing);
  assert.equal(allowed.headers.get("access-control-allow-credentials"), null);
  for (const other of [new URL(api).origin, landing + ".example.org", "null", "http://feelbetween.app"]) {
    assert.equal((await OPTIONS(request(other, "OPTIONS"))).status, 403);
    assert.equal((await POST(request(other, "POST", "{}"))).status, 403);
  }
});

it("keeps body limits and never sets a cross-site cookie", async () => {
  const response = await POST(request(landing, "POST", "[]"));
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("access-control-allow-origin"), landing);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal((await POST(request(landing, "POST", "a".repeat(2049)))).status, 413);
});
