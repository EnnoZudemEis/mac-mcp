import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";

export interface ToolContext {
  server: McpServer;
  readonly: boolean;
}

type Shape = Record<string, z.ZodType>;

interface ToolDef<S extends Shape> {
  name: string;
  description: string;
  input?: S;
  /** "read" = only reads, "write" = creates/changes, "destructive" = deletes, sends or overwrites. */
  kind: "read" | "write" | "destructive";
  handler: (args: z.infer<z.ZodObject<S>>) => Promise<unknown>;
}

function toText(result: unknown): string {
  if (typeof result === "string") return result;
  return JSON.stringify(result ?? null, null, 2);
}

/** Register a tool with uniform annotations, read-only filtering and error handling. */
export function defineTool<S extends Shape>(ctx: ToolContext, def: ToolDef<S>): void {
  if (ctx.readonly && def.kind !== "read") return;
  ctx.server.registerTool(
    def.name,
    {
      description: def.description,
      inputSchema: def.input ?? ({} as S),
      annotations: {
        readOnlyHint: def.kind === "read",
        destructiveHint: def.kind === "destructive",
        openWorldHint: false,
      },
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (async (args: any) => {
      try {
        const result = await def.handler(args ?? {});
        return { content: [{ type: "text" as const, text: toText(result) }] };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return { isError: true, content: [{ type: "text" as const, text: `Fehler in ${def.name}: ${msg}` }] };
      }
    }) as never,
  );
}
