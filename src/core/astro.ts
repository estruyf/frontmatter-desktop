// Reads Astro's content collections without running anything: the file is parsed, and the
// Zod calls in it are followed by name. What can't be followed is reported, not guessed.
//
// The parser is large, so it is only loaded when a site has collections.

import type { Expression, File, Node, ObjectExpression } from '@babel/types';
import { localImports } from './frameworks';
import { listType, markRoles, text, titleFor } from './infer';
import { dirname, join } from './paths';
import type { Field } from './types';

export interface Collection {
  name: string;
  /** Repo-relative folder with the pages; null for data files and other sources. */
  folder: string | null;
  fields: Field[];
  /** Fields that have no counterpart, and why. */
  skipped: string[];
}

/** One schema, as far as Front Matter cares. */
interface Shape {
  kind: 'string' | 'number' | 'boolean' | 'date' | 'image' | 'enum' | 'array' | 'object' | 'reference' | 'unknown';
  optional?: boolean;
  default?: unknown;
  description?: string;
  options?: string[];
  item?: Shape;
  props?: Array<[string, Shape]>;
  min?: number;
  max?: number;
}

interface Module {
  path: string;
  /** Top-level names and what they stand for. */
  names: Map<string, Node>;
  imports: Map<string, { from: string; name: string }>;
}

const UNKNOWN: Shape = { kind: 'unknown' };
/** What Starlight's own schema has that people fill in. */
const STARLIGHT: Array<[string, Shape]> = [
  ['title', { kind: 'string' }],
  ['description', { kind: 'string', optional: true }],
  ['template', { kind: 'enum', options: ['doc', 'splash'], optional: true }],
  ['draft', { kind: 'boolean', optional: true }],
];

/** `files` holds the collections file at `path`, and the local files it imports. */
export async function readCollections(path: string, files: Record<string, string>): Promise<Collection[]> {
  const { parse } = await import('@babel/parser');
  const modules = new Map<string, Module>();
  const open = (p: string): Module | null => {
    let found = modules.get(p);
    if (!found && files[p] !== undefined) {
      found = readModule(p, parse(files[p], { sourceType: 'module', plugins: ['typescript'], errorRecovery: true }) as unknown as File);
      modules.set(p, found);
    }
    return found ?? null;
  };
  const main = open(path);
  const reader = new Reader(open, files);
  const all = main && reader.value(main.names.get('collections'), main);
  if (!all || all.node.type !== 'ObjectExpression') {
    return [];
  }
  // src/content.config.ts or src/content/config.ts: the project is above `src`.
  const project = path.replace(/(^|\/)src\/content[./]config\.\w+$/, '');
  return reader.entries(all.node, all.module).flatMap(([name, node, module]) => reader.collection(name, node, module, project) ?? []);
}

function readModule(path: string, file: File): Module {
  const m: Module = { path, names: new Map(), imports: new Map() };
  for (const statement of file.program.body) {
    if (statement.type === 'ImportDeclaration') {
      for (const s of statement.specifiers) {
        const name = s.type === 'ImportSpecifier' ? (s.imported.type === 'Identifier' ? s.imported.name : s.imported.value) : s.type === 'ImportDefaultSpecifier' ? 'default' : '*';
        m.imports.set(s.local.name, { from: statement.source.value, name });
      }
      continue;
    }
    if (statement.type === 'ExportDefaultDeclaration') {
      m.names.set('default', statement.declaration);
      continue;
    }
    if (statement.type === 'ExportNamedDeclaration' && !statement.declaration) {
      for (const s of statement.specifiers) {
        if (s.type === 'ExportSpecifier') {
          const as = s.exported.type === 'Identifier' ? s.exported.name : s.exported.value;
          if (statement.source) {
            m.imports.set(as, { from: statement.source.value, name: s.local.name });
          } else if (as !== s.local.name) {
            m.names.set(as, s.local);
          }
        }
      }
      continue;
    }
    const declaration = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (declaration?.type === 'VariableDeclaration') {
      for (const d of declaration.declarations) {
        if (d.id.type === 'Identifier' && d.init) {
          m.names.set(d.id.name, d.init);
        }
      }
    } else if (declaration?.type === 'FunctionDeclaration' && declaration.id) {
      m.names.set(declaration.id.name, declaration);
    }
  }
  return m;
}

interface Found {
  node: Node;
  module: Module;
}

class Reader {
  private depth = 0;
  constructor(private open: (path: string) => Module | null, private files: Record<string, string>) {}

  /** What an expression stands for: through names, imports and type annotations. */
  value(node: Node | null | undefined, module: Module, steps = 0): Found | null {
    if (!node || steps > 30) {
      return null;
    }
    switch (node.type) {
      case 'TSAsExpression': case 'TSSatisfiesExpression': case 'TSNonNullExpression': case 'ParenthesizedExpression': case 'TSTypeAssertion':
        return this.value(node.expression, module, steps + 1);
      case 'Identifier': {
        const own = module.names.get(node.name);
        if (own) {
          return this.value(own, module, steps + 1);
        }
        const from = module.imports.get(node.name);
        const path = from?.from.startsWith('.') ? localImports(module.path, `from '${from.from}'`, (p) => this.files[p] !== undefined)[from.from] : undefined;
        const other = path ? this.open(path) : null;
        return other ? this.value({ type: 'Identifier', name: from!.name } as Node, other, steps + 1) : { node, module };
      }
      default:
        return { node, module };
    }
  }

  /** The properties of an object, with `...spread` ones in their place. */
  entries(object: ObjectExpression, module: Module): Array<[string, Node, Module]> {
    return object.properties.flatMap((p): Array<[string, Node, Module]> => {
      if (p.type === 'SpreadElement') {
        const inner = this.value(p.argument, module);
        return inner?.node.type === 'ObjectExpression' ? this.entries(inner.node, inner.module) : [];
      }
      const name = p.computed ? null : p.key.type === 'Identifier' ? p.key.name : p.key.type === 'StringLiteral' ? p.key.value : null;
      return name === null ? [] : [[name, p.type === 'ObjectProperty' ? (p.value as Node) : p, module]];
    });
  }

  /** A plain value, or undefined when it takes running code to know. */
  literal(node: Node | null | undefined, module: Module): unknown {
    const v = this.value(node, module);
    switch (v?.node.type) {
      case 'StringLiteral': case 'NumericLiteral': case 'BooleanLiteral':
        return v.node.value;
      case 'NullLiteral':
        return null;
      case 'TemplateLiteral':
        return v.node.expressions.length === 0 ? v.node.quasis[0].value.cooked : undefined;
      case 'UnaryExpression': {
        const n = this.literal(v.node.argument, v.module);
        return v.node.operator === '-' && typeof n === 'number' ? -n : undefined;
      }
      case 'ArrayExpression': {
        const items = v.node.elements.map((e) => this.literal(e, v.module));
        return items.includes(undefined) ? undefined : items;
      }
      case 'ObjectExpression': {
        const items = this.entries(v.node, v.module).map(([k, n, m]) => [k, this.literal(n, m)] as const);
        return items.some(([, x]) => x === undefined) ? undefined : Object.fromEntries(items);
      }
      default:
        return undefined;
    }
  }

  collection(name: string, node: Node, module: Module, project: string): Collection | null {
    const call = this.value(node, module);
    const options = call?.node.type === 'CallExpression' ? this.value(call.node.arguments[0], call.module) : null;
    if (options?.node.type !== 'ObjectExpression') {
      return null;
    }
    const props = new Map(this.entries(options.node, options.module).map(([k, n, m]) => [k, { node: n, module: m }]));
    const folder = this.literal(props.get('type')?.node, options.module) === 'data' ? null : this.folder(name, props.get('loader'), project);
    const schema = props.get('schema');
    const shape = schema ? this.schema(schema.node, schema.module) : { kind: 'object' as const, props: [] };
    const skipped: string[] = [];
    if (shape.kind !== 'object') {
      skipped.push('The schema could not be read without running it.');
    }
    return { name, folder, fields: markRoles(toFields(shape.props ?? [], skipped)), skipped };
  }

  private folder(name: string, loader: Found | undefined, project: string): string | null {
    const content = join(project, 'src/content', name);
    if (!loader) {
      return content;
    }
    const call = this.value(loader.node, loader.module);
    if (call?.node.type !== 'CallExpression') {
      return null;
    }
    const kind = this.callee(call.node.callee, call.module);
    if (kind === 'docsLoader') {
      return join(project, 'src/content/docs');
    }
    const options = kind === 'glob' ? this.value(call.node.arguments[0], call.module) : null;
    if (options?.node.type !== 'ObjectExpression') {
      return null;
    }
    const props = new Map(this.entries(options.node, options.module).map(([k, n]) => [k, n]));
    const pattern = [this.literal(props.get('pattern'), options.module)].flat().map(String);
    if (!pattern.some((p) => /md|\*$/.test(p))) {
      return null;
    }
    const base = props.get('base');
    const given = base && this.value(base, options.module);
    let path = base ? this.literal(base, options.module) : '.';
    let from = project;
    if (given?.node.type === 'NewExpression') {
      // new URL('./content/blog', import.meta.url)
      path = this.literal(given.node.arguments[0], given.module);
      from = dirname(given.module.path);
    }
    // A pattern can start with the folder: `blog/**/*.md`.
    const fixed = pattern.length === 1 ? pattern[0].split('/').slice(0, -1).join('/').replace(/(^|\/)[^/]*[*[{!].*$/, '') : '';
    return typeof path === 'string' ? join(from, path, fixed) : null;
  }

  /** The imported name behind a call, or its own. */
  private callee(node: Node, module: Module): string {
    if (node.type !== 'Identifier') {
      return '';
    }
    return module.imports.get(node.name)?.name ?? node.name;
  }

  schema(node: Node | null | undefined, module: Module): Shape {
    if (this.depth > 25) {
      return UNKNOWN;
    }
    this.depth++;
    try {
      return this.read(node, module);
    } finally {
      this.depth--;
    }
  }

  private read(from: Node | null | undefined, within: Module): Shape {
    const v = this.value(from, within);
    if (!v) {
      return UNKNOWN;
    }
    const { node, module } = v;
    if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression' || node.type === 'FunctionDeclaration' || node.type === 'ObjectMethod') {
      const { body } = node;
      const result = body.type === 'BlockStatement' ? body.body.find((s) => s.type === 'ReturnStatement')?.argument : body;
      return this.schema(result, module);
    }
    if (node.type !== 'CallExpression') {
      return UNKNOWN;
    }
    const args = node.arguments as Expression[];
    if (node.callee.type === 'Identifier') {
      switch (this.callee(node.callee, module)) {
        case 'image': return { kind: 'image' };
        case 'reference': return { kind: 'reference' };
        case 'docsSchema': {
          const options = this.value(args[0], module);
          const extend = options?.node.type === 'ObjectExpression' ? this.entries(options.node, options.module).find(([k]) => k === 'extend') : undefined;
          return { kind: 'object', props: join2(STARLIGHT, extend ? this.schema(extend[1], extend[2]).props : []) };
        }
        default: {
          // A helper of their own that returns a schema.
          const helper = this.value(node.callee, module);
          return helper && helper.node !== node.callee && /Function/.test(helper.node.type) ? this.schema(helper.node, helper.module) : UNKNOWN;
        }
      }
    }
    if (node.callee.type !== 'MemberExpression' || node.callee.property.type !== 'Identifier') {
      return UNKNOWN;
    }
    const method = node.callee.property.name;
    const target = node.callee.object;
    if (target.type === 'MemberExpression' && target.property.type === 'Identifier' && target.property.name === 'iso' && this.isZod(target, module)) {
      // `z.iso.date()` is text that looks like a date.
      return { kind: 'string' };
    }
    return this.isZod(target, module) ? this.make(method, args, module) : this.chain(this.schema(target, module), method, args, module);
  }

  /** `z`, `z.coerce`, `z.iso`. */
  private isZod(node: Node, module: Module): boolean {
    if (node.type === 'MemberExpression') {
      return node.property.type === 'Identifier' && ['coerce', 'iso'].includes(node.property.name) && this.isZod(node.object, module);
    }
    const from = node.type === 'Identifier' ? module.imports.get(node.name) : undefined;
    return !!from && (/(^|\/)zod(\/|$)/.test(from.from) || (from.from === 'astro:content' && from.name === 'z') || from.from === 'astro:schema');
  }

  private make(method: string, args: Expression[], module: Module): Shape {
    const inner = () => this.schema(args[0], module);
    switch (method) {
      case 'string': case 'email': case 'url': case 'uuid': case 'datetime': return { kind: 'string' };
      case 'date': return { kind: 'date' };
      case 'number': case 'int': case 'float32': case 'float64': return { kind: 'number' };
      case 'boolean': case 'stringbool': return { kind: 'boolean' };
      case 'literal': {
        const value = this.literal(args[0], module);
        return typeof value === 'string' ? { kind: 'enum', options: [value] } : typeof value === 'number' ? { kind: 'number' } : typeof value === 'boolean' ? { kind: 'boolean' } : UNKNOWN;
      }
      case 'enum': case 'nativeEnum': {
        const value = this.literal(args[0], module);
        const options = Array.isArray(value) ? value : value && typeof value === 'object' ? Object.values(value) : null;
        // Choices that come from elsewhere: still text, only without the list.
        return options ? { kind: 'enum', options: options.map(String) } : { kind: 'string' };
      }
      case 'array': return { kind: 'array', item: inner() };
      case 'object': case 'strictObject': case 'looseObject': {
        const object = this.value(args[0], module);
        return object?.node.type === 'ObjectExpression' ? { kind: 'object', props: this.entries(object.node, object.module).map(([k, n, m]) => [k, this.schema(n, m)]) } : UNKNOWN;
      }
      case 'optional': case 'nullable': case 'nullish': return { ...inner(), optional: true };
      case 'preprocess': return this.schema(args[1], module);
      case 'lazy': return inner();
      case 'intersection': return merge(inner(), this.schema(args[1], module));
      case 'union': case 'discriminatedUnion': {
        const options = this.value(args[method === 'union' ? 0 : 1], module);
        return options?.node.type === 'ArrayExpression' ? either(options.node.elements.map((e) => this.schema(e, options.module))) : UNKNOWN;
      }
      case 'null': case 'undefined': case 'void': return { ...UNKNOWN, optional: true };
      default: return UNKNOWN;
    }
  }

  private chain(shape: Shape, method: string, args: Expression[], module: Module): Shape {
    const value = () => this.literal(args[0], module);
    switch (method) {
      case 'optional': case 'nullable': case 'nullish': return { ...shape, optional: true };
      case 'default': case 'prefault': case 'catch': return { ...shape, optional: true, default: value() };
      case 'describe': {
        const description = value();
        return typeof description === 'string' ? { ...shape, description } : shape;
      }
      case 'or': return either([shape, this.schema(args[0], module)]);
      case 'and': case 'merge': return merge(shape, this.schema(args[0], module));
      case 'extend': case 'safeExtend': case 'augment': {
        const object = this.value(args[0], module);
        return object?.node.type === 'ObjectExpression' ? merge(shape, { kind: 'object', props: this.entries(object.node, object.module).map(([k, n, m]) => [k, this.schema(n, m)]) }) : shape;
      }
      case 'partial': return { ...shape, props: shape.props?.map(([k, s]) => [k, { ...s, optional: true }]) };
      case 'pick': case 'omit': {
        const names = Object.keys((value() as object) ?? {});
        return { ...shape, props: shape.props?.filter(([k]) => names.includes(k) === (method === 'pick')) };
      }
      case 'array': return { kind: 'array', item: shape };
      case 'unwrap': case 'element': return shape.item ?? shape;
      case 'min': case 'gte': case 'max': case 'lte': {
        const n = value();
        return shape.kind === 'number' && typeof n === 'number' ? { ...shape, [method === 'min' || method === 'gte' ? 'min' : 'max']: n } : shape;
      }
      case 'pipe': return shape.kind === 'unknown' ? this.schema(args[0], module) : shape;
      // Checks and conversions don't change what is written in the file.
      default: return shape;
    }
  }
}

const join2 = (a: Array<[string, Shape]>, b: Array<[string, Shape]> = []) => [...a.filter(([k]) => !b.some(([x]) => x === k)), ...b];
const merge = (a: Shape, b: Shape): Shape => (a.kind === 'object' && b.kind === 'object' ? { ...a, props: join2(a.props ?? [], b.props) } : a.kind === 'unknown' ? b : a);

/** Several possibilities: the one that covers the most, as one field can only be one kind. */
function either(shapes: Shape[]): Shape {
  const real = shapes.filter((s) => s.kind !== 'unknown');
  const optional = shapes.some((s) => s.optional) || undefined;
  if (real.length === 0) {
    return { ...UNKNOWN, optional };
  }
  const kinds = new Set(real.map((s) => s.kind));
  if (kinds.size === 1 && real[0].kind === 'enum') {
    return { kind: 'enum', options: [...new Set(real.flatMap((s) => s.options ?? []))], optional };
  }
  const best = (['date', 'image', 'array', 'string', 'enum'] as const).map((k) => real.find((s) => s.kind === k)).find((s) => s);
  // An object or a number can't be edited as the other thing without breaking it.
  return kinds.has('object') && kinds.size > 1 ? { ...UNKNOWN, optional } : { ...(kinds.has('enum') && kinds.has('string') ? { kind: 'string' as const } : (best ?? real[0])), optional };
}

function toFields(props: Array<[string, Shape]>, skipped: string[], parent = ''): Field[] {
  return props.flatMap(([name, s]): Field[] => {
    if (name === 'fmContentType') {
      // Front Matter's own.
      return [];
    }
    const type = toField(name, s, skipped, parent);
    if (!type) {
      skipped.push(`${parent}${name}`);
      return [];
    }
    const field: Field = { title: titleFor(name), name, ...type } as Field;
    if (s.description) {
      field.description = s.description;
    }
    if (!s.optional && field.type !== 'boolean' && field.type !== 'draft' && field.type !== 'fields') {
      field.required = true;
    }
    // Off is what an empty switch means already, and a new page always starts as a draft.
    const empty = s.default === undefined || s.default === false || field.type === 'draft' || s.default === null || (Array.isArray(s.default) && s.default.length === 0) || (typeof s.default === 'object' && !Array.isArray(s.default));
    if (!empty) {
      field.default = s.default;
    }
    return [field];
  });
}

function toField(name: string, s: Shape, skipped: string[], parent: string): Partial<Field> | null {
  switch (s.kind) {
    case 'string': return text(name);
    case 'reference': return { type: 'string', single: true };
    case 'number': return { type: 'number', ...(s.min !== undefined || s.max !== undefined ? { numberOptions: { ...(s.min !== undefined ? { min: s.min } : {}), ...(s.max !== undefined ? { max: s.max } : {}) } } : {}) };
    case 'boolean': return { type: name === 'draft' && !parent ? 'draft' : 'boolean' };
    case 'date': return { type: 'datetime' };
    case 'image': return { type: 'image' };
    case 'enum': return { type: 'choice', choices: s.options };
    case 'object': {
      const fields = toFields(s.props ?? [], skipped, `${parent}${name}.`);
      return fields.length > 0 ? { type: 'fields', fields } : null;
    }
    case 'array':
      switch (s.item?.kind) {
        case 'string': case 'reference': return { type: listType(name) };
        case 'enum': return { type: 'choice', multiple: true, choices: s.item.options };
        case 'image': return { type: 'image', multiple: true };
        case 'object': {
          const fields = toFields(s.item.props ?? [], skipped, `${parent}${name}.`);
          return fields.length > 0 ? { type: 'block', fields } : null;
        }
        default: return null;
      }
    default: return null;
  }
}
