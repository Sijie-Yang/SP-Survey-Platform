/**
 * Restricted ToolRegistry — only explicitly registered domain tools.
 * No shell, filesystem, or arbitrary HTTP.
 */

const BLOCKED = /^(shell|bash|exec|python|fs_|file_|fetch_url|web_browse|browser_)/i;

export function createToolRegistry(initial = []) {
  const tools = new Map();
  for (const tool of initial) registerTool(tools, tool);
  return {
    register: (tool) => registerTool(tools, tool),
    list: () => [...tools.values()].map(({ execute, risk, approvalPreview, executionMode, domain, ...def }) => def),
    get: (name) => tools.get(name) || null,
    names: () => [...tools.keys()],
    async execute(name, args, ctx) {
      if (BLOCKED.test(name)) {
        throw Object.assign(new Error(`Tool not allowed: ${name}`), { status: 403 });
      }
      const tool = tools.get(name);
      if (!tool) throw Object.assign(new Error(`Unknown tool: ${name}`), { status: 400 });
      if (ctx?.permission && tool.minPermission) {
        if (!permissionAllows(ctx.permission, tool.minPermission)) {
          throw Object.assign(new Error(`Permission ${ctx.permission} cannot run ${name}`), {
            status: 403,
            code: 'INSUFFICIENT_PERMISSION',
          });
        }
      }
      // A tool may decide per call whether it needs the researcher's go (survey_publish: not when they asked for it).
      const risk = typeof tool.risk === 'function' ? tool.risk(args || {}, ctx) : tool.risk;
      let runCtx = ctx;
      if (risk && typeof ctx?.approvalGate === 'function') {
        const hasPreview = typeof tool.approvalPreview === 'function';
        if (!ctx?.approvedToolCalls?.has?.(ctx.toolCallId)) {
          // A tool may work out what exactly the researcher is asked to confirm (survey_delete_media: the
          // list of files). null = nothing to confirm (no file matches): it runs and reports that.
          const preview = hasPreview ? await tool.approvalPreview(args || {}, ctx) : undefined;
          if (preview !== null) {
            await ctx.approvalGate({
              toolCallId: ctx.toolCallId,
              name,
              risk,
              args: args || {},
              ...(preview ? { preview } : {}),
            });
          }
        } else if (hasPreview && typeof ctx.confirmedPreview === 'function') {
          // What they said yes to, so the tool does exactly that and nothing else.
          runCtx = { ...ctx, confirmed: await ctx.confirmedPreview(ctx.toolCallId) };
        }
      }
      return tool.execute(args || {}, runCtx);
    },
  };
}

function registerTool(map, tool) {
  if (!tool?.name || typeof tool.execute !== 'function') {
    throw new Error('Tool requires name and execute()');
  }
  if (BLOCKED.test(tool.name)) {
    throw new Error(`Refusing to register blocked tool: ${tool.name}`);
  }
  const entry = {
    name: tool.name,
    description: tool.description || '',
    parameters: tool.parameters || { type: 'object', properties: {} },
    minPermission: tool.minPermission || 'ask',
    domain: tool.domain || 'survey',
    risk: tool.risk || null,
    approvalPreview: typeof tool.approvalPreview === 'function' ? tool.approvalPreview : null,
    executionMode: tool.executionMode || (tool.minPermission === 'ask' ? 'parallel' : 'exclusive'),
    execute: tool.execute,
  };
  map.set(tool.name, entry);
  for (const alias of tool.aliases || []) {
    if (!alias || alias === tool.name || BLOCKED.test(alias)) continue;
    map.set(alias, { ...entry, name: alias });
  }
}

const RANK = { ask: 0, edit_draft: 1, media: 2 };

export function permissionAllows(have, need) {
  return (RANK[have] ?? 0) >= (RANK[need] ?? 0);
}

export function summarizeToolResult(name, result) {
  if (!result || typeof result !== 'object') return String(result ?? '');
  if (result.error) {
    const detail = Array.isArray(result.validation?.errors)
      ? result.validation.errors.slice(0, 4).map((item) => item.message || item).join('; ')
      : '';
    const path = result.path ? ` at ${result.path}` : '';
    const hint = result.repairHint || result.hint || '';
    const core = detail ? `${result.error}: ${detail}` : String(result.error);
    return `${core}${path}${hint ? `. ${hint}` : ''}`.slice(0, 400);
  }
  if (result.summary) return result.summary;
  if (result.message) return result.message;
  if (result.applied) return `${name}: applied ${result.applied.length} operation(s)`;
  if (result.validation) {
    return result.validation.valid ? `${name}: valid` : `${name}: validation failed`;
  }
  return `${name} completed`;
}
