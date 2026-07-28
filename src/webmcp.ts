// WebMCP (navigator.modelContext) access for the active page. Pages register
// tools; Chrome's testing surface (navigator.modelContextTesting) lists and
// executes them. Both expressions run through the existing eval plumbing, so
// no daemon protocol changes are needed.

export function webmcpListExpression(): string {
  // Sites often register tools from deferred scripts a few seconds after
  // load (Shopify's storefront script does), so poll briefly before
  // reporting an empty list.
  return `(async () => {
    if (!navigator.modelContextTesting) {
      return { supported: "modelContext" in navigator, tools: null };
    }
    let tools = await navigator.modelContextTesting.listTools();
    for (let i = 0; i < 10 && tools.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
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
