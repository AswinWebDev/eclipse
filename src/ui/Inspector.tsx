// Developer inspector. Shows the accepted OpenUI source, the component tree it
// parsed to, which target is active, the effect it switches and the frame
// number. Editing the source and applying it sends it through the same gate as
// a model response. It never shows camera imagery: there is none to show.
import { useEffect, useState, type ReactNode } from 'react';
import type { Game } from '../app/game.ts';
import type { UIState } from '../app/store.ts';
import { EFFECTS } from '../game/effects.ts';
import { CHAMBERS } from '../openui/fixtures.ts';

export function Inspector({ s, game }: { s: UIState; game: Game }): ReactNode {
  const p = s.program;
  const [draft, setDraft] = useState(p?.source ?? '');
  const [errors, setErrors] = useState<string[]>([]);
  useEffect(() => { setDraft(p?.source ?? ''); setErrors([]); }, [p?.source, s.loadNo]);

  const snap = game.snapshot() as { targets: { id: string; x: number; y: number; w: number; h: number }[] };
  const d = s.debug;
  const law = p?.scene.laws[0];
  const flags = d.flags ? Object.entries(d.flags).filter(([, v]) => v).map(([k]) => k) : [];

  return (
    <aside className="inspector" aria-label="OpenUI inspector">
      <header>
        <h2>OpenUI inspector</h2>
        <button className="mini" onClick={() => game.store.set({ inspector: false })}>Close</button>
      </header>

      <section>
        <h3>Accepted program</h3>
        {p ? (
          <p className="meta">
            <span className={`origin origin-${p.origin.toLowerCase()}`}>{p.origin}</span> {p.title}
            <br />scene <code>{p.sceneId}</code> · seed <code>{p.seed}</code> · solved by the reference player in {(p.solveTicks / 60).toFixed(1)} s
            {p.provider ? <><br />from {p.provider}{p.model ? ` · ${p.model}` : ''}</> : null}
          </p>
        ) : null}
        <textarea value={draft} spellCheck={false} onChange={(e) => setDraft(e.target.value)} aria-label="OpenUI Lang source" />
        <div className="row">
          <button className="mini primary" onClick={() => { const r = game.applySource(draft); setErrors(r.ok ? [] : [`Rejected at the ${r.stage} check.`, ...r.errors]); }}>Apply</button>
          <button className="mini" onClick={() => { setDraft(p?.source ?? ''); setErrors([]); }}>Reset</button>
        </div>
        {errors.length ? <ul className="errors">{errors.map((e, i) => <li key={i}>{e}</li>)}</ul> : null}
      </section>

      {p && law ? (
        <section>
          <h3>Component tree</h3>
          <ul className="tree">
            <li><b>Sky</b> layout <code>{p.scene.layoutId}</code>
              <ul>
                <li><b>Law</b> <code>{law.id}</code> → effect <code>{law.effect}</code>
                  <ul>
                    <li><b>EclipseWord</b> <code>{law.phrase.id}</code> “{law.phrase.text}”{law.phrase.replacement ? ` → “${law.phrase.replacement}”` : ''}
                      {(() => {
                        if (law.effect === 'follow_sign') return <span className="ok"> rewritten by a sign: path {String(d.flags?.sign ?? '')}</span>;
                        const t = snap.targets.find((q) => q.id === law.phrase.id);
                        return t ? <span className="ok"> target {t.w}×{t.h} at {t.x},{t.y}</span> : <span className="bad"> no target measured</span>;
                      })()}
                    </li>
                  </ul>
                </li>
                <li><b>Goal</b> <code>{p.scene.goal.type}</code> at <code>{p.scene.goal.anchorId}</code></li>
              </ul>
            </li>
          </ul>
          <p className="meta">
            Uncovered: {EFFECTS[law.effect].uncovered}<br />Covered: {EFFECTS[law.effect].covered}
          </p>
        </section>
      ) : null}

      <section>
        <h3>Live state</h3>
        <dl>
          <dt>frame</dt><dd>{d.frame}</dd>
          <dt>tick</dt><dd>{d.tick} <span className="dim">({d.fps} fps)</span></dd>
          <dt>active target</dt><dd>{d.activeTarget ?? 'none'}</dd>
          <dt>covered</dt><dd>{JSON.stringify(d.covered)}</dd>
          <dt>OpenUI state</dt><dd>{JSON.stringify(s.openui)}</dd>
          <dt>rules on</dt><dd>{flags.join(', ') || 'none'}</dd>
          <dt>astronaut</dt><dd>{d.pilot} · {d.misses} missed</dd>
          <dt>input</dt><dd>{s.inputMode ?? 'none'} · {d.hands} hand(s), {d.palms} palm(s){s.inputMode === 'hands' ? ` · tracking ${d.trackFps} fps` : ''}</dd>
          {d.camera ? <><dt>camera</dt><dd>{d.camera}</dd></> : null}
          <dt>camera</dt><dd>{s.camera}</dd>
        </dl>
      </section>

      <section>
        <h3>Chambers</h3>
        <div className="row wrap">
          {CHAMBERS.map((c, i) => (
            <button key={c.id} className="mini" aria-pressed={p?.chamber === i} onClick={() => game.goChamber(i)}>{i + 1}. {c.title.replace('The ', '')}</button>
          ))}
        </div>
        <p className="meta">Model: {s.live ? (s.live.available ? `${s.live.provider} · ${s.live.model}` : s.live.reason) : 'checking…'}</p>
      </section>
    </aside>
  );
}
