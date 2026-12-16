// The rendering half of the ECLIPSE library: React views for Sky, Law,
// EclipseWord and Goal, registered with the official OpenUI React runtime.
// The schema half lives in schema.ts and is shared with the server.
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createLibrary, defineComponent, useStateField, type ComponentRenderProps } from '@openuidev/react-lang';
import { getLayout } from '../game/layouts.ts';
import type { EffectId, GoalType, LayoutId } from '../game/types.ts';
import type { LawRuntime } from '../app/game.ts';
import { GOAL_TEXT } from './grammar.ts';
import { makeEclipseLibrary } from './schema.ts';

export interface SkyContextValue { runtime: LawRuntime; flip: boolean }
export const SkyContext = createContext<SkyContextValue | null>(null);

function SkyView({ props, renderNode }: ComponentRenderProps<{ layoutId: LayoutId; laws: unknown; goal: unknown; source?: unknown }>): ReactNode {
  const ctx = useContext(SkyContext);
  const side = (() => { try { return getLayout(props.layoutId, ctx?.flip ?? false).lawSide; } catch { return 'left'; } })();
  return (
    <section className="sky" data-layout={props.layoutId} data-side={side} data-laws={Array.isArray(props.laws) ? props.laws.length : 1}>
      {renderNode(props.laws)}
      {renderNode(props.goal)}
      {props.source ? renderNode(props.source) : null}
    </section>
  );
}

function LawView({ props, renderNode }: ComponentRenderProps<{ id: string; prefix: string; phrase: unknown; suffix: string; effect: EffectId }>): ReactNode {
  return (
    <p className="law" data-law={props.id} data-effect={props.effect}>
      <span className="law-part">{props.prefix}</span>
      {renderNode(props.phrase)}
      <span className="law-part">{props.suffix}</span>
    </p>
  );
}

const noop = (): (() => void) => () => {};

function EclipseWordView({ props }: ComponentRenderProps<{ id: string; text: string; replacement: string }>): ReactNode {
  const ctx = useContext(SkyContext);
  const rt = ctx?.runtime;
  const ref = useRef<HTMLSpanElement>(null);
  const repl = useRef<HTMLSpanElement>(null);
  const covered = useSyncExternalStore(
    (cb) => (rt ? rt.subscribe(props.id, cb) : noop()),
    () => (rt ? rt.isCovered(props.id) : false),
  );
  // A word a hand rewrites by counting reads as the numeral last signed.
  const sign = useSyncExternalStore(
    (cb) => (rt ? rt.subscribe(props.id, cb) : noop()),
    () => (rt ? rt.signText(props.id) : null),
  );
  // Mirror the eclipse (and the sign) into the OpenUI renderer's own state, keyed by the word's id.
  const field = useStateField<boolean>(`eclipse.${props.id}`, false);
  const signField = useStateField<string>(`sign.${props.id}`, '');
  const sent = useRef<boolean | null>(null);
  const sentSign = useRef<string | null>(null);
  useEffect(() => {
    if (!rt || rt.preview) return;
    if (sent.current !== covered) { sent.current = covered; field.setValue(covered); }
    if (sign !== null && sentSign.current !== sign) { sentSign.current = sign; signField.setValue(sign); }
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!rt || rt.preview || !el || !props.id) return;
    rt.register(props.id, el);
    return () => rt.unregister(props.id, el);
  }, [rt, props.id]);

  // The ending: once YOU has replaced the word, let the sentence close up around it.
  useEffect(() => {
    const el = ref.current, r = repl.current;
    if (!el || !r || !props.replacement) return;
    if (!covered) { el.style.width = ''; return; }
    const id = window.setTimeout(() => {
      el.style.width = `${el.offsetWidth}px`;
      requestAnimationFrame(() => { el.style.width = `${r.scrollWidth + 20}px`; });
    }, 2600);
    return () => window.clearTimeout(id);
  }, [covered, props.replacement]);

  const preview = !rt || rt.preview;
  if (sign !== null) {
    return (
      <span
        ref={ref}
        className="eclipse-word"
        role="button"
        aria-label={`Path ${sign.toLowerCase()}. Hold up fingers to name another path, or press 1, 2, 3 or 5.`}
        tabIndex={preview ? -1 : 0}
        data-word={props.id}
        data-sign="yes"
        onClick={() => rt?.toggle(props.id)}
        onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); rt?.toggle(props.id); } }}
      >
        <span className="ew-frame" aria-hidden="true" />
        <span className="ew-text ew-count" key={sign}>{sign}</span>
      </span>
    );
  }
  return (
    <span
      ref={ref}
      className="eclipse-word"
      role="switch"
      aria-checked={covered}
      aria-label={`Cover the words ${props.text}`}
      tabIndex={preview ? -1 : 0}
      data-word={props.id}
      data-covered={covered}
      data-replace={props.replacement ? 'yes' : 'no'}
      data-you={/\bYOU\b/.test(props.text) ? 'yes' : 'no'}
      onClick={() => rt?.toggle(props.id)}
      onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); rt?.toggle(props.id); } }}
    >
      <span className="ew-frame" aria-hidden="true" />
      <span className="ew-text">{props.text}</span>
      <span className="ew-disc" aria-hidden="true" />
      {props.replacement ? <span className="ew-replacement" ref={repl}>{props.replacement}</span> : null}
      <span className="ew-ring" aria-hidden="true">
        <svg viewBox="0 0 16 16" className="ew-lock"><path d="M5 7V5.2a3 3 0 0 1 6 0V7h.6c.5 0 .9.4.9.9v4.2c0 .5-.4.9-.9.9H4.4a.9.9 0 0 1-.9-.9V7.9c0-.5.4-.9.9-.9H5Zm1.4 0h3.2V5.2a1.6 1.6 0 0 0-3.2 0V7Z" /></svg>
      </span>
    </span>
  );
}

function GoalView({ props }: ComponentRenderProps<{ type: GoalType; anchorId: string }>): ReactNode {
  return <span className="goal" data-goal={props.type} data-anchor={props.anchorId}>{GOAL_TEXT[props.type] ?? ''}</span>;
}

/** What the star heard on Earth, under the law: the item's title, where, and that Monid found it. */
function SourceView({ props }: ComponentRenderProps<{ title: string; where: string; via: string }>): ReactNode {
  return (
    <p className="heard" data-via={props.via}>
      <span className="heard-label">Heard on Earth</span> “{props.title}” <span className="heard-where">· {props.where} · via Monid</span>
    </p>
  );
}

/** The OpenUI library the Renderer draws with. */
export const eclipseLibrary = makeEclipseLibrary(defineComponent as never, createLibrary as never, {
  Sky: SkyView, Law: LawView, EclipseWord: EclipseWordView, Goal: GoalView, Source: SourceView,
}) as ReturnType<typeof createLibrary>;
