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

  test("plain-text tool results are returned as-is, not parsed as JSON", async () => {
    const calls: Array<[string, string]> = [];
    const navigator = {
      modelContextTesting: {
        executeTool: async (name: string, args: string) => {
          calls.push([name, args]);
          return "Added to-do: Buy milk";
        },
      },
    };
    const run = new Function("navigator", `return ${webmcpCallExpression("add_todo", '{"text":"Buy milk"}')}`);
    expect(await run(navigator)).toBe("Added to-do: Buy milk");
    expect(calls).toEqual([["add_todo", '{"text":"Buy milk"}']]);
  });

  test("hostile tool names and args reach the page byte-for-byte", async () => {
    const calls: Array<[string, string]> = [];
    const navigator = {
      modelContextTesting: {
        executeTool: async (name: string, args: string) => {
          calls.push([name, args]);
          return "{}";
        },
      },
    };
    const name = 'x") || alert(1) //`${x}';
    const args = '{"a":"</script>\\n`${y}"}';
    const run = new Function("navigator", `return ${webmcpCallExpression(name, args)}`);
    await run(navigator);
    expect(calls).toEqual([[name, args]]);
  });

  test("a wrong tool name reports the names the page does have", async () => {
    const navigator = {
      modelContextTesting: {
        executeTool: async () => {
          throw new Error("Tool not found: nope");
        },
        listTools: async () => [{ name: "get_cart" }, { name: "browse_store" }],
      },
    };
    const run = new Function("navigator", `return ${webmcpCallExpression("nope", "{}")}`);
    await expect(run(navigator)).rejects.toThrow(
      "no tool named nope on this page. available: browse_store, get_cart",
    );
  });

  test("waitMs of 0 skips the late-registration wait entirely", () => {
    expect(webmcpListExpression(0)).toContain("0 > 0");
  });
});
