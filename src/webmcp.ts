// WebMCP (navigator.modelContext) access for the active page. Pages register
// tools; Chrome's testing surface (navigator.modelContextTesting) lists and
// executes them. Both expressions run through the existing eval plumbing, so
// no daemon protocol changes are needed.

export function webmcpListExpression(): string {
  // Sites often register tools from deferred scripts after load (Shopify's
  // storefront script does), so an immediate list can be empty. Wait for the
  // platform's own toolchange event rather than polling: it fires as soon as
  // registration happens, and the timeout is only a backstop.
  return `(async () => {
    if (!navigator.modelContextTesting) {
      return { supported: "modelContext" in navigator, tools: null };
    }
    let tools = await navigator.modelContextTesting.listTools();
    if (tools.length === 0) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 5000);
        navigator.modelContextTesting.addEventListener?.("toolchange", () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      tools = await navigator.modelContextTesting.listTools();
    }
    return {
      supported: true,
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: typeof tool.inputSchema === "string"
          ? JSON.parse(tool.inputSchema)
          : tool.inputSchema ?? null,
      })),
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
    const result = await navigator.modelContextTesting.executeTool(
      ${JSON.stringify(name)},
      ${JSON.stringify(argsJson)},
    );
    return typeof result === "string" ? JSON.parse(result) : result;
  })()`;
}
