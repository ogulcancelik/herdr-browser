// WebMCP (navigator.modelContext) access for the active page. Pages register
// tools; Chrome's testing surface (navigator.modelContextTesting) lists and
// executes them. Both expressions run through the existing eval plumbing, so
// no daemon protocol changes are needed.

// waitMs is the backstop for tools that register late. Pass 0 when the page
// was already loaded before this call: anything it was going to register has
// had its chance, and waiting would just stall a probe of a toolless page.
export function webmcpListExpression(waitMs = 5000): string {
  // Sites often register tools from deferred scripts after load (Shopify's
  // storefront script does), so an immediate list can be empty. Wait for the
  // platform's own toolchange event rather than polling: it fires as soon as
  // registration happens, and the timeout is only a backstop.
  return `(async () => {
    if (!navigator.modelContextTesting) {
      // A page can register tools while this browser still lacks the
      // automation surface needed to list or run them, so report the two
      // separately rather than calling that "supported".
      return {
        supported: false,
        registrationApi: "modelContext" in navigator || "modelContext" in document,
        error: "this browser has no WebMCP testing API",
        tools: null,
      };
    }
    let tools = await navigator.modelContextTesting.listTools();
    if (tools.length === 0 && ${waitMs} > 0) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, ${waitMs});
        navigator.modelContextTesting.addEventListener?.("toolchange", () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      tools = await navigator.modelContextTesting.listTools();
    }
    return {
      supported: true,
      tools: tools.map((tool) => {
        // Page data is untrusted: one tool with an unparseable schema must not
        // hide every other tool on the page.
        let inputSchema = tool.inputSchema ?? null;
        let schemaError;
        if (typeof inputSchema === "string") {
          try {
            inputSchema = JSON.parse(inputSchema);
          } catch (error) {
            schemaError = String(error);
          }
        }
        return {
          name: tool.name,
          description: tool.description,
          annotations: tool.annotations ?? null,
          inputSchema,
          ...(schemaError ? { schemaError } : {}),
        };
      }).sort((a, b) => a.name.localeCompare(b.name)),
    };
  })()`;
}

export function webmcpCallExpression(name: string, argsJson: string): string {
  // executeTool takes the arguments as a JSON string. Embed both values as
  // JSON literals so tool names and payloads cannot break out of the
  // evaluated expression.
  JSON.parse(argsJson);
  return `(async () => {
    if (!navigator.modelContextTesting) {
      throw new Error("this page's browser has no WebMCP testing API");
    }
    let result;
    try {
      result = await navigator.modelContextTesting.executeTool(
        ${JSON.stringify(name)},
        ${JSON.stringify(argsJson)},
      );
    } catch (error) {
      // A wrong name is the common failure and the cheapest to explain, so
      // spend one extra listTools() on saying what this page actually has.
      const names = (await navigator.modelContextTesting.listTools()).map((tool) => tool.name);
      if (!names.includes(${JSON.stringify(name)})) {
        throw new Error(
          "no tool named " + ${JSON.stringify(name)} + " on this page. available: " +
            (names.length ? names.sort().join(", ") : "(none)"),
        );
      }
      throw error;
    }
    // Results arrive as a string. It is usually a JSON envelope, but a tool
    // may legitimately return plain text — parsing must not turn that into an
    // error.
    if (typeof result !== "string") {
      return result;
    }
    try {
      return JSON.parse(result);
    } catch {
      return result;
    }
  })()`;
}
