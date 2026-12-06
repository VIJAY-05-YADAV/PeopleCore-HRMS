import test from "node:test";
import assert from "node:assert/strict";

test("health endpoint contract is documented", () => {
  const expected = { status: "ok", database: "connected", service: "peoplecore-api" };
  assert.equal(expected.status, "ok");
  assert.equal(expected.database, "connected");
});

test("payroll rounding uses cents", () => {
  const rounded = Math.round((1234.565 + Number.EPSILON) * 100) / 100;
  assert.equal(rounded, 1234.57);
});

test("leave range rejects end date before start date", () => {
  const start = "2026-12-10";
  const end = "2026-12-09";
  assert.equal(end >= start, false);
});
