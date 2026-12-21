import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTime } from "../src/lib/subStyle.ts";

test("parseTime", () => {
  assert.equal(parseTime("1:05:30"), 3930);
  assert.equal(parseTime("65:30"), 3930);
  assert.equal(parseTime("65"), 3900);
  assert.equal(parseTime("1h05"), 3900);
  assert.equal(parseTime("1h05m30"), 3930);
  assert.equal(parseTime("2h"), 7200);
  assert.equal(parseTime("45min"), 2700);
  assert.equal(parseTime("abc"), null);
  assert.equal(parseTime(""), null);
});
