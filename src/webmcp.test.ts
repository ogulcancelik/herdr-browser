import { describe, expect, test } from "bun:test";

import { webmcpCallExpression, webmcpListExpression } from "./webmcp";

describe("webmcp expressions", () => {
  test("list expression is a self-contained async call", () => {
    expect(webmcpListExpression()).toContain("navigator.modelContextTesting");
  });

  test("list expression waits on the toolchange event, not a poll loop", () => {
    expect(webmcpListExpression()).toContain("toolchange");
  });

  test("call expression embeds name and args as JSON literals", () => {
    const expression = webmcpCallExpression('weird"name`${x}', '{"a":1}');
    expect(expression).toContain('"weird\\"name`${x}"');
    expect(expression).toContain('"{\\"a\\":1}"');
  });

  test("call expression rejects invalid args JSON before evaluation", () => {
    expect(() => webmcpCallExpression("tool", "not json")).toThrow();
  });
});
