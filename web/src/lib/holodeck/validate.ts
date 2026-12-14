// Checks a scene that comes from outside the API, such as a share link, against content/holodeck/scene.schema.json.
// It interprets the schema itself (the subset of keywords it uses), so a new enum value or bound needs no change here,
// and a keyword it doesn't know fails loudly rather than being skipped. Ajv can't run in the browser: it compiles
// validators with new Function, and the CSP has no 'unsafe-eval'. scripts/test/holodeck-share.test.mjs checks that
// this agrees with Ajv on the recorded replays and on broken copies of them.
import type { Scene } from './scene';

type Node = { [key: string]: unknown };

const KNOWN = new Set([
  '$schema', '$id', '$defs', 'title', 'description', '$ref', 'type', 'additionalProperties', 'required', 'properties',
  'enum', 'const', 'pattern', 'minimum', 'maximum', 'maxItems', 'items',
]);

const isObject = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A validator for `schema`'s root type: it returns the value when it conforms, otherwise null. */
export function sceneValidator(schema: Node): (value: unknown) => Scene | null {
  const patterns = new Map<string, RegExp>();
  const pattern = (p: string) => {
    let re = patterns.get(p);
    if (!re) patterns.set(p, (re = new RegExp(p, 'u')));
    return re;
  };
  const lookup = (ref: string): Node => {
    if (!ref.startsWith('#/')) throw new Error(`scene validator: only local $ref is supported, got ${ref}`);
    const node = ref.slice(2).split('/').reduce<unknown>((n, k) => (isObject(n) ? n[k] : undefined), schema);
    if (!isObject(node)) throw new Error(`scene validator: ${ref} does not resolve`);
    return node;
  };

  const ok = (node: Node, v: unknown): boolean => {
    for (const k of Object.keys(node)) if (!KNOWN.has(k)) throw new Error(`scene validator: unsupported keyword ${k}`);
    if (typeof node.$ref === 'string' && !ok(lookup(node.$ref), v)) return false;
    if ('const' in node && v !== node.const) return false;
    if (Array.isArray(node.enum) && !node.enum.includes(v)) return false;
    switch (node.type) {
      case undefined:
        break;
      case 'object': {
        if (!isObject(v)) return false;
        const props = (node.properties ?? {}) as Record<string, Node>;
        for (const key of (node.required ?? []) as string[]) if (!Object.hasOwn(v, key)) return false;
        for (const key of Object.keys(v)) {
          if (Object.hasOwn(props, key)) { if (!ok(props[key], v[key])) return false; }
          else if (node.additionalProperties === false) return false;
        }
        break;
      }
      case 'array':
        if (!Array.isArray(v)) return false;
        if (typeof node.maxItems === 'number' && v.length > node.maxItems) return false;
        if (isObject(node.items) && !v.every((item) => ok(node.items as Node, item))) return false;
        break;
      case 'string':
        if (typeof v !== 'string') return false;
        if (typeof node.pattern === 'string' && !pattern(node.pattern).test(v)) return false;
        break;
      case 'number':
      case 'integer':
        if (typeof v !== 'number' || !Number.isFinite(v)) return false;
        if (node.type === 'integer' && !Number.isInteger(v)) return false;
        if (typeof node.minimum === 'number' && v < node.minimum) return false;
        if (typeof node.maximum === 'number' && v > node.maximum) return false;
        break;
      case 'boolean':
        if (typeof v !== 'boolean') return false;
        break;
      default:
        throw new Error(`scene validator: unsupported type ${String(node.type)}`);
    }
    return true;
  };

  return (value) => (ok(schema, value) ? (value as Scene) : null);
}
