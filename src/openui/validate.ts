// The gate between an OpenUI Lang program and the world. Nothing reaches the
// simulation or the screen unless it parses with the official parser, matches
// the grammar, uses an allowed combination and is solved by the reference player.
import { createLibrary, createParser, defineComponent, type ElementNode, type ParseResult } from '@openuidev/lang-core';
import { proveScene } from '../game/bots.ts';
import { FINALE_COMBO, anchorsFor, findCombo, findCompound, findSolo } from '../game/layouts.ts';
import { hashString, type EffectId, type GoalType, type LawSpec, type LayoutId, type SceneSpec } from '../game/types.ts';
import { ID_PATTERN, LIMITS, grammarError } from './grammar.ts';
import { NO_VIEWS, makeEclipseLibrary } from './schema.ts';

/** Schema-only library: prompt generation and parsing, no renderers. */
export const coreLibrary = makeEclipseLibrary(defineComponent as never, createLibrary as never, NO_VIEWS) as ReturnType<typeof createLibrary>;
const parser = createParser(coreLibrary.toJSONSchema(), coreLibrary.root);

export interface ProgramIds { laws: string[]; words: string[]; statements: string[] }
/** Something the star heard on Earth through Monid, as the server reported it. `via` is provider and endpoint, e.g. "sft/free/reddit/subreddit-posts". */
export interface HeardItem { title: string; where: string; via: string }
export interface AcceptedProgram {
  ok: true;
  source: string;
  scene: SceneSpec;
  tree: ElementNode;
  ids: ProgramIds;
  /** Stable id for reproduction: hash of the accepted source. */
  sceneId: string;
  /** Ticks the reference player needed. */
  solveTicks: number;
  /** For a sky written from something heard on Earth: what it was. Checked against what was really heard. */
  heard?: HeardItem;
}
export interface RejectedProgram { ok: false; source: string; errors: string[]; stage: 'parse' | 'schema' | 'rules' | 'physics' }
export type ProgramResult = AcceptedProgram | RejectedProgram;

export interface ValidateOptions {
  /** Ids already used by earlier laws; a generated sky must not reuse them. */
  previousIds?: string[];
  /** Allow what only authored chambers may use: the ending, and skies with two laws. Never set for model output. */
  allowFinale?: boolean;
  /** Skip the reference solve (used only by tests that probe earlier stages). */
  skipPhysics?: boolean;
  /**
   * What the star heard on Earth for this sky. When given, the program must name one
   * of these items in a Source, exactly; when absent, a program may not have a Source.
   */
  heard?: HeardItem[];
}

/** Models sometimes wrap the program in a fence or add a line of prose. Keep only the program. */
export function extractProgram(raw: string): string {
  const fence = raw.match(/```[a-zA-Z-]*\n([\s\S]*?)```/);
  const body = fence ? fence[1] : raw.replace(/```[a-zA-Z-]*\n?/g, '');
  return body.trim();
}

const isElement = (v: unknown, typeName: string): v is ElementNode =>
  typeof v === 'object' && v !== null && (v as ElementNode).type === 'element' && (v as ElementNode).typeName === typeName;

export function parseOnly(source: string): ParseResult {
  return parser.parse(source);
}

export function validateProgram(raw: string, opts: ValidateOptions = {}): ProgramResult {
  const source = extractProgram(raw);
  const fail = (stage: RejectedProgram['stage'], errors: string[]): RejectedProgram => ({ ok: false, source, errors, stage });
  if (!source) return fail('parse', ['empty program']);

  let result: ParseResult;
  try { result = parser.parse(source); } catch (err) { return fail('parse', [`parser threw: ${String((err as Error)?.message ?? err)}`]); }
  const meta = result.meta;
  if (meta.incomplete) return fail('parse', ['truncated output: the program ends mid-statement']);
  const hard = meta.errors.filter((e) => e.severity !== 'warning');
  if (hard.length) return fail('schema', hard.map((e) => `${e.code} in ${e.component}${e.path ? ' ' + e.path : ''}: ${e.message}`));
  if (meta.unresolved.length) return fail('schema', [`unresolved or cyclic references: ${meta.unresolved.join(', ')}`]);
  if (meta.orphaned.length) return fail('schema', [`statements not reachable from root: ${meta.orphaned.join(', ')}`]);
  const root = result.root;
  if (!isElement(root, 'Sky') || root.partial) return fail('schema', ['root must be a complete Sky(...)']);
  if (result.queryStatements.length || result.mutationStatements.length || Object.keys(result.stateDeclarations).length) {
    return fail('schema', ['queries, mutations and state declarations are not part of an ECLIPSE sky']);
  }

  const errors: string[] = [];
  const layoutId = root.props.layoutId as LayoutId;
  const lawNodes = Array.isArray(root.props.laws) ? root.props.laws : [];
  const goalNode = root.props.goal;
  const maxLaws = opts.allowFinale ? 2 : 1;
  if (lawNodes.length < 1 || lawNodes.length > maxLaws) {
    errors.push(maxLaws === 1 ? `a sky has exactly one law; found ${lawNodes.length}` : `an authored sky has one or two laws; found ${lawNodes.length}`);
  }
  if (!isElement(goalNode, 'Goal')) errors.push('goal must be a Goal(...)');
  // A source can only name something that was really heard, exactly.
  const sourceNode = root.props.source;
  let heard: HeardItem | undefined;
  if (sourceNode != null) {
    if (!isElement(sourceNode, 'Source')) errors.push('source must be a Source(...)');
    else {
      const p = sourceNode.props as { title?: unknown; where?: unknown; via?: unknown };
      const item = { title: String(p.title ?? ''), where: String(p.where ?? ''), via: String(p.via ?? '') };
      if (!opts.heard?.length) errors.push('a Source is only allowed when the star has heard something');
      else if (!opts.heard.some((h) => h.title === item.title && h.where === item.where && h.via === item.via)) errors.push(`the source "${item.title.slice(0, 60)}" was not among the items heard`);
      else heard = item;
    }
  } else if (opts.heard?.length) errors.push('a sky written from Earth must name what it heard, in a Source');
  const laws: LawSpec[] = [];
  const ids: ProgramIds = { laws: [], words: [], statements: [] };
  for (const node of lawNodes) {
    if (!isElement(node, 'Law') || !isElement(node.props.phrase, 'EclipseWord')) { errors.push('each law must be Law(id, prefix, EclipseWord, suffix, effect)'); continue; }
    const w = node.props.phrase.props as { id: string; text: string; replacement: string };
    const l = node.props as { id: string; prefix: string; suffix: string; effect: EffectId };
    laws.push({ id: l.id, prefix: l.prefix, suffix: l.suffix, effect: l.effect, phrase: { id: w.id, text: w.text, replacement: w.replacement ?? '' } });
    ids.laws.push(l.id);
    ids.words.push(w.id);
    for (const n of [node, node.props.phrase]) if (n.statementId) ids.statements.push(n.statementId);
  }
  if (errors.length) return fail('schema', errors);
  const goal = (goalNode as ElementNode).props as { type: GoalType; anchorId: string };

  // Rules: ids, text, grammar, combination.
  const seen = new Set<string>();
  for (const id of [...ids.laws, ...ids.words]) {
    if (!ID_PATTERN.test(id)) errors.push(`id "${id}" must be lowercase letters, digits or underscores (2 to ${LIMITS.id} characters)`);
    if (seen.has(id)) errors.push(`duplicate id "${id}"`);
    seen.add(id);
    if (opts.previousIds?.includes(id)) errors.push(`id "${id}" was already used by an earlier law`);
  }
  const compound = laws.length === 2;
  if (compound && !findCompound(layoutId, laws.map((l) => l.effect), goal.type)) {
    errors.push(`unsupported pair of laws: ${laws.map((l) => l.effect).join(' and ')} with goal ${goal.type} in layout ${layoutId}`);
  }
  for (const law of laws) {
    const sentence = law.prefix + law.phrase.text + law.suffix;
    if (sentence.length > LIMITS.sentence) errors.push(`law is ${sentence.length} characters; the limit is ${LIMITS.sentence}`);
    if (law.phrase.text.length > LIMITS.phrase) errors.push(`phrase is ${law.phrase.text.length} characters; the limit is ${LIMITS.phrase}`);
    const g = grammarError(law.effect, law.prefix, law.phrase.text, law.suffix, law.phrase.replacement);
    if (g) errors.push(g);
    const finale = law.effect === FINALE_COMBO.effect;
    if (finale) {
      if (!opts.allowFinale) errors.push('the escape law belongs to the ending and cannot be generated');
      else if (compound || layoutId !== FINALE_COMBO.layout || goal.type !== FINALE_COMBO.goal) errors.push('the escape law only works alone, in the collapse layout with the escape goal');
    } else if (!compound && !findCombo(layoutId, law.effect, goal.type)) {
      // Some mechanics are proven only in authored chambers and are not offered to the model yet.
      if (!findSolo(layoutId, law.effect, goal.type)) errors.push(`unsupported combination: ${law.effect} with goal ${goal.type} in layout ${layoutId}`);
      else if (!opts.allowFinale) errors.push(`the ${law.effect} law belongs to an authored chamber and cannot be generated`);
    }
  }
  if (!anchorsFor(layoutId, goal.type).includes(goal.anchorId)) {
    errors.push(`unreachable goal: layout ${layoutId} has no ${goal.type} anchor named "${goal.anchorId}"`);
  }
  if (errors.length) return fail('rules', errors);

  const scene: SceneSpec = { layoutId, laws, goal: { type: goal.type, anchorId: goal.anchorId } };
  let solveTicks = 0;
  if (!opts.skipPhysics) {
    const proof = proveScene(scene);
    if (!proof.ok) return fail('physics', [proof.reason ?? 'the reference player could not finish this sky']);
    solveTicks = proof.ticks ?? 0;
  }
  return { ok: true, source, scene, tree: root, ids, sceneId: hashString(source).toString(16).padStart(8, '0'), solveTicks, ...(heard ? { heard } : {}) };
}
