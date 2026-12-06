import { z } from 'zod';
import { COMPONENT_NAMES, componentSchemas, type ComponentName } from './components.js';
import { A2UI_VERSIONS, MAX_CHART_ROWS, TARRY_CATALOG_ID } from './constants.js';
import { messageSchemas } from './messages.js';

type JsonSchema = Record<string, any>;

/** Documentation-only schema: components are inlined as a discriminated union. */
function buildDocSchema() {
  const comps = Object.values(componentSchemas) as unknown as [z.ZodObject, ...z.ZodObject[]];
  const component = z.discriminatedUnion('component', comps as never);
  const updateComponents = messageSchemas.updateComponents.extend({
    updateComponents: z.object({ surfaceId: z.string().min(1), components: z.array(component).min(1) }).strict(),
  });
  return z.array(
    z.union([
      messageSchemas.createSurface,
      updateComponents,
      messageSchemas.updateDataModel,
      messageSchemas.deleteSurface,
    ]),
  );
}

/**
 * JSON Schema (draft 2020-12) of an A2UI message array in the Tarry catalog.
 * Use as (part of) the `render_ui` MCP tool `inputSchema`.
 */
export function catalogJsonSchema(): JsonSchema {
  const schema = z.toJSONSchema(buildDocSchema(), { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' }) as JsonSchema;
  return {
    ...schema,
    title: 'Tarry A2UI messages',
    description: `Array of A2UI v0.9 messages for catalog ${TARRY_CATALOG_ID}. One component must have id "root". Charts require title and summary and at most ${MAX_CHART_ROWS} rows. Never send colors or styles.`,
  };
}

/** `render_ui` tool `inputSchema`: `{ messages: [...] }`. */
export function renderUiInputSchema(): JsonSchema {
  const messages = catalogJsonSchema();
  return {
    type: 'object',
    properties: { messages },
    required: ['messages'],
    additionalProperties: false,
  };
}

function typeOf(s: JsonSchema): string {
  if (!s) return 'any';
  if (s.enum) return s.enum.map((v: unknown) => JSON.stringify(v)).join('|');
  if (s.const !== undefined) return JSON.stringify(s.const);
  const alt = s.anyOf ?? s.oneOf;
  if (alt) return alt.map(typeOf).join('|');
  if (s.type === 'array') return `${typeOf(s.items)}[]`;
  if (s.type === 'object' && s.properties) {
    const req = new Set<string>(s.required ?? []);
    return `{${Object.entries(s.properties as Record<string, JsonSchema>)
      .map(([k, v]) => `${k}${req.has(k) ? '' : '?'}:${typeOf(v)}`)
      .join(',')}}`;
  }
  if (s.type === 'object') return s.additionalProperties ? 'object' : '{}';
  return Array.isArray(s.type) ? s.type.join('|') : (s.type ?? 'any');
}

/**
 * Compact one-line-per-component outline for LLM prompts / tool descriptions
 * (much smaller than the full JSON Schema; friendlier for small local models).
 */
export function catalogOutline(): string {
  const lines = COMPONENT_NAMES.map((name: ComponentName) => {
    const js = z.toJSONSchema(componentSchemas[name] as z.ZodType, { io: 'input', unrepresentable: 'any' }) as JsonSchema;
    const req = new Set<string>(js.required ?? []);
    const props = Object.entries((js.properties ?? {}) as Record<string, JsonSchema>)
      .filter(([k]) => k !== 'id' && k !== 'component')
      .map(([k, v]) => `${k}${req.has(k) ? '' : '?'}:${typeOf(v)}`);
    return `${name}{${props.join(', ')}}`;
  });
  return [
    `A2UI v${A2UI_VERSIONS[1]} catalog ${TARRY_CATALOG_ID}`,
    'Every component: {"id": string, "component": Name, ...props}. A component with id "root" is required. `{"path":"/x"}` binds a value to the data model. Never send colors/styles.',
    ...lines,
  ].join('\n');
}
