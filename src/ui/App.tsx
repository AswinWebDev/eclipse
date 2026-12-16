import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { Renderer } from '@openuidev/react-lang';
import { Game } from '../app/game.ts';
import type { UIState } from '../app/store.ts';
import { CONSTELLATIONS, type Constellation } from '../game/types.ts';
import { EFFECTS } from '../game/effects.ts';
import { CHAMBERS } from '../openui/fixtures.ts';
import { REGIONS, chambersIn, regionOf } from '../game/regions.ts';
import { SkyContext, eclipseLibrary } from '../openui/library.tsx';
import { Icon } from './icons.tsx';
import { Inspector } from './Inspector.tsx';

const game = new Game();
(window as unknown as { __eclipse: Game }).__eclipse = game;
// The game owns one long-lived loop, so a code change reloads the page rather than hot-swapping modules.
if (import.meta.hot) import.meta.hot.on('vite:beforeUpdate', () => location.reload());

function useGame(): UIState {
  return useSyncExternalStore(game.store.subscribe, game.store.get);
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

const CONSTELLATION_ART: Record<Constellation, { name: string; hint: string; pts: [number, number][]; lines: [number, number][] }> = {
  hand: { name: 'Hand', hint: 'what holds', pts: [[30, 52], [14, 34], [22, 14], [32, 8], [42, 14], [48, 30]], lines: [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5]] },
  bell: { name: 'Bell', hint: 'what springs', pts: [[30, 8], [20, 22], [16, 42], [44, 42], [40, 22], [30, 52]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0], [2, 5], [5, 3]] },
  tide: { name: 'Tide', hint: 'what rises', pts: [[6, 38], [18, 24], [30, 36], [42, 22], [54, 34], [30, 10]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [2, 5]] },
  clock: { name: 'Clock', hint: 'what turns', pts: [[30, 8], [50, 22], [50, 42], [30, 54], [10, 42], [10, 22], [30, 31], [42, 24]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [6, 7], [6, 3]] },
  gate: { name: 'Gate', hint: 'what opens', pts: [[14, 54], [14, 24], [30, 8], [46, 24], [46, 54], [30, 34]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [1, 5], [5, 3]] },
  road: { name: 'Road', hint: 'what you count', pts: [[8, 50], [24, 40], [30, 22], [46, 12], [40, 44], [54, 30]], lines: [[0, 1], [1, 2], [2, 3], [1, 4], [4, 5]] },
  drum: { name: 'Drum', hint: 'what sounds', pts: [[12, 24], [48, 24], [44, 48], [16, 48], [30, 24], [30, 8]], lines: [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5]] },
  // Earth: the star listens through Monid, then writes. A small world with a signal rising from it.
  earth: { name: 'Earth', hint: 'what it hears', pts: [[30, 54], [16, 44], [16, 30], [30, 22], [44, 30], [44, 44], [30, 8]], lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [3, 6]] },
};

function ConstellationArt({ id }: { id: Constellation }): ReactNode {
  const a = CONSTELLATION_ART[id];
  return (
    <svg viewBox="0 0 60 60" className="constellation-art" aria-hidden="true">
      {a.lines.map(([i, j], n) => <line key={n} x1={a.pts[i][0]} y1={a.pts[i][1]} x2={a.pts[j][0]} y2={a.pts[j][1]} />)}
      {a.pts.map(([x, y], n) => <circle key={n} cx={x} cy={y} r={n === 0 ? 3 : 2.2} />)}
    </svg>
  );
}

/**
 * The accepted program, drawn by the OpenUI Renderer into the world layer. The
 * first time a chamber opens, its OpenUI Lang streams in and the Renderer builds
 * the law from the partial program. The source itself is shown only where it
 * belongs: beside the rendered law in the "Another sky" picker, and in the inspector.
 */
function LawLayer({ s }: { s: UIState }): ReactNode {
  const p = s.program;
  const ctx = useMemo(() => ({ runtime: game.runtime, flip: s.flip }), [s.flip]);
  if (!p || s.screen === 'title' || s.screen === 'intro') return null;
  const streaming = s.reveal !== null;
  const text = streaming ? p.source.slice(0, s.reveal ?? 0) : p.source;
  return (
    <SkyContext.Provider value={ctx}>
      <div className="law-layer" data-screen={s.screen} key={s.loadNo}>
        <Renderer
          response={text}
          library={eclipseLibrary}
          isStreaming={streaming}
          publishObservability={false}
          onStateUpdate={(state) => game.store.set({ openui: state })}
        />
      </div>
    </SkyContext.Provider>
  );
}

function Title({ s }: { s: UIState }): ReactNode {
  const starting = s.camera === 'starting';
  return (
    <div className="title-screen">
      <h1 className="wordmark">ECLIPSE</h1>
      <p className="tagline">Cover a word. Change a law. Catch them.</p>
      <p className="logline">Pip followed a signal for four hundred days, into a star that writes its own laws. Your hands are all she has.</p>
      <div className="title-actions">
        <button className="btn primary" disabled={starting} onClick={() => void game.begin('hands')}>
          <Icon name="hand" /> {starting ? 'Starting hand tracking…' : 'Play with hands'}
        </button>
        <button className="btn" disabled={starting} onClick={() => void game.begin('pointer')}>
          <Icon name="pointer" /> Use pointer
        </button>
      </div>
      {s.notice ? <p className="notice" role="status">{s.notice}</p> : null}
      <p className="privacy">
        Hand tracking runs on this device. Your camera image is never shown, stored or sent anywhere:
        the game only draws two star-filled hands. The pointer mode needs no camera at all.
      </p>
    </div>
  );
}

function Hud({ s }: { s: UIState }): ReactNode {
  if (s.screen === 'title' || s.screen === 'intro') return null;
  const hands = s.inputMode === 'hands';
  return (
    <div className="hud" role="toolbar" aria-label="Game controls">
      {s.solved.length > 0 && s.screen === 'play' ? (
        <button className="hud-btn wide" onClick={() => game.openPicker()} title="Another sky"><Icon name="spark" /><span>Another sky</span></button>
      ) : null}
      <button className="hud-btn" onClick={() => game.restart()} title="Restart this chamber (R)" aria-label="Restart"><Icon name="restart" /></button>
      <button className="hud-btn" aria-pressed={s.map} onClick={() => game.toggleMap()} title="Sky map (K)" aria-label="Sky map"><Icon name="map" /></button>
      {hands ? (
        <button className="hud-btn" onClick={() => game.cameraOff()} title="Turn the camera off and use the pointer" aria-label="Camera off"><Icon name="cameraOff" /></button>
      ) : (
        <button className="hud-btn" onClick={() => void game.begin('hands')} title="Play with hands" aria-label="Play with hands"><Icon name="hand" /></button>
      )}
      {hands ? (
        <button className="hud-btn" aria-pressed={s.oneHand} onClick={() => game.store.set({ oneHand: !s.oneHand, suggestOneHand: false })} title="One-hand play (L): hold a word to lock it" aria-label="One-hand play"><Icon name="lock" /></button>
      ) : null}
      <button className="hud-btn" aria-pressed={s.sound} onClick={() => game.setSound(!s.sound)} title="Sound (M)" aria-label="Sound"><Icon name={s.sound ? 'sound' : 'mute'} /></button>
      <button className="hud-btn" aria-pressed={s.music} onClick={() => game.setMusic(!s.music)} title="Background music (B)" aria-label="Background music"><Icon name="music" /></button>
      <button className="hud-btn" aria-pressed={s.reducedMotion} onClick={() => game.store.set({ reducedMotion: !s.reducedMotion })} title="Reduced motion" aria-label="Reduced motion"><Icon name="motion" /></button>
      <button className="hud-btn" aria-pressed={s.flip} onClick={() => game.setFlip(!s.flip)} title="Mirror the board" aria-label="Mirror the board"><Icon name="mirror" /></button>
      <button className="hud-btn" aria-pressed={s.inspector} onClick={() => game.store.set({ inspector: !s.inspector })} title="OpenUI inspector (I)" aria-label="Inspector"><Icon name="code" /></button>
    </div>
  );
}

function Caption({ s }: { s: UIState }): ReactNode {
  const p = s.program;
  if (!p || s.screen !== 'play') return null;
  const law = p.scene.laws[0];
  const hands = s.inputMode === 'hands';
  const counting = p.scene.laws.some((l) => l.effect === 'follow_sign');
  const drumming = p.scene.laws.some((l) => l.effect === 'sound_lifts');
  const lighting = p.scene.laws.some((l) => l.effect === 'hold_star');
  const tip = lighting
    ? (hands
      ? (s.oneHand ? `Hold a hand on ${law.phrase.text} to lock it, then pinch a falling star and let go of it in a ring.` : `Cover ${law.phrase.text} with one hand. With the other, pinch a falling star and let go of it in a ring.`)
      : `Click ${law.phrase.text}, then drag a falling star into a ring (or press F, then A, S or D).`)
    : drumming
    ? (hands
      ? (s.oneHand ? `Hold a hand on ${law.phrase.text} to lock it, then slap a drum with a flat hand.` : `Cover ${law.phrase.text} with one hand. Slap a drum with the other, palm flat.`)
      : `Click ${law.phrase.text}, then click a drum (or press A, S, D).`)
    : counting
    ? (hands ? 'Raise a hand and hold up fingers: 1, 2, 3 or 5. Pip takes the path with that number.' : 'Click the number, or press 1, 2, 3 or 5. Pip takes the path with that number.')
    : hands
      ? (s.oneHand ? 'Hold a hand on the gold words to lock them. Catch with the same hand.' : 'Cover the gold words with one hand. Catch with the other.')
      : 'Click the gold words, or press Space. Move to place your palm. Arrow keys work too.';
  return (
    <div className="caption">
      <span className="chamber-no">{p.chamber >= 0 ? ROMAN[p.chamber] : '✦'}</span>
      <span className="chamber-title">{p.title}</span>
      <span className={`origin origin-${p.origin.toLowerCase()}`} title={law ? EFFECTS[law.effect].title : ''}>{p.origin === 'Fixture' ? 'OpenUI' : p.origin}</span>
      {s.suggestOneHand && hands && !s.oneHand ? <span className="tip strong">Playing with one hand? Press L, or the lock button: then hold a word to lock it.</span>
        : !s.hintSeen ? <span className="tip">{tip}</span> : null}
    </div>
  );
}

function Interlude({ s }: { s: UIState }): ReactNode {
  const p = s.program;
  if (!s.interlude || !p || s.picker || s.screen !== 'play') return null;
  const generated = p.chamber < 0;
  const last = p.chamber === CHAMBERS.length - 1;
  const r = s.rating;
  return (
    <div className="interlude" role="group" aria-label="What next">
      {r ? (
        <div className="stars" aria-label={`${r.stars} of 3 stars`}>
          {[['Rescued', true], ['No falls', r.noFalls], [`Under ${r.par} s`, r.quick]].map(([label, on]) => (
            <span key={String(label)} className="star-item" data-on={on ? 'yes' : 'no'}><Icon name="star" />{label}</span>
          ))}
          {r.improved && r.best > 0 ? <span className="star-best">New best</span> : <span className="star-best">Best {'★'.repeat(r.best)}</span>}
        </div>
      ) : null}
      <button className="world-btn primary" data-dwell onClick={() => game.onward()}>
        <span className="ring" style={{ ['--left' as string]: String(s.interlude.auto / 12) }} />
        {generated ? 'Back to the journey' : last ? 'Finish' : 'Onward'}
      </button>
      <button className="world-btn" data-dwell onClick={() => game.openPicker()}><Icon name="spark" /> Another sky</button>
      {generated ? <button className="world-btn" data-dwell onClick={() => game.replaySky()}><Icon name="restart" /> This sky again</button> : null}
    </div>
  );
}

function Picker({ s }: { s: UIState }): ReactNode {
  if (!s.picker || s.screen !== 'play') return null;
  const g = s.gen;
  const live = s.live?.available === true || game.forceLive;
  const last = game.lastSky();
  const busy = g.status === 'streaming' || g.status === 'checking' || g.status === 'accepted';
  return (
    <div className="picker" role="dialog" aria-label="Another sky">
      <div className="picker-head">
        <h2>Another sky</h2>
        <p>{live ? 'Pick a constellation. A model writes its law in OpenUI Lang; your hands change it.' : 'No live model is configured on this server, so these skies are replays.'}</p>
        <button className="world-btn ghost close" data-dwell onClick={() => game.closePicker()} aria-label="Close">Close</button>
      </div>
      {g.status === 'idle' ? (
        <div className="constellations">
          {CONSTELLATIONS.filter((c) => c !== 'earth' || !live || s.live?.monid === true || game.forceLive).map((c) => (
            <button key={c} className="constellation" data-dwell onClick={() => void game.generate(c, live ? 'live' : 'replay')}>
              <ConstellationArt id={c} />
              <span className="c-name">{CONSTELLATION_ART[c].name}</span>
              <span className="c-hint">{CONSTELLATION_ART[c].hint}</span>
            </button>
          ))}
        </div>
      ) : (
        <Candidate s={s} />
      )}
      {g.status === 'idle' ? (
        <div className="picker-foot">
          <span className={`origin origin-${live ? 'live' : 'replay'}`}>{live ? 'Live' : 'Replay'}</span>
          <span className="foot-text">{live ? `${s.live?.provider} · ${s.live?.model}` : s.live?.reason ?? 'Checking the server…'}</span>
          {last ? <button className="world-btn small" data-dwell onClick={() => void game.generate(last.constellation, 'last')}>Replay my last sky</button> : null}
        </div>
      ) : null}
      {g.status === 'failed' ? (
        <div className="picker-foot">
          {live ? <button className="world-btn" data-dwell onClick={() => g.constellation && void game.generate(g.constellation, 'live')}><Icon name="restart" /> Try again</button> : null}
          <button className="world-btn" data-dwell onClick={() => g.constellation && void game.generate(g.constellation, 'replay')}>Play a replay instead</button>
          <button className="world-btn ghost" data-dwell onClick={() => game.store.set((st) => ({ gen: { ...st.gen, status: 'idle', errors: [], text: '' } }))}>Back</button>
        </div>
      ) : null}
      {busy && g.status !== 'accepted' ? (
        <div className="picker-foot"><button className="world-btn ghost" data-dwell onClick={() => { game.cancelGeneration(); game.store.set((st) => ({ gen: { ...st.gen, status: 'idle', text: '' } })); }}>Cancel</button></div>
      ) : null}
    </div>
  );
}

/**
 * The star listening to Earth through Monid, step by step as the server reports it:
 * discover, inspect, run (with what it cost), then what was heard; the item the
 * accepted sky was written from is marked.
 */
function Trail({ s }: { s: UIState }): ReactNode {
  const g = s.gen;
  const running = g.status === 'streaming' && !g.heard.length;
  return (
    <div className="trail" aria-label="Listening to Earth through Monid">
      <div className="trail-head"><span className="origin origin-live">Monid</span><span className="foot-text">listening to Earth</span></div>
      <ol>
        {g.trail.map((t, i) => (
          <li key={i} data-kind={t.kind}>
            <span className="t-kind">{t.kind}</span>
            <span className="t-text">{t.text}</span>
            <span className="t-meta">{t.costUsd != null ? (t.costUsd === 0 ? 'free' : `$${t.costUsd.toFixed(4)}`) : ''}{t.ms != null ? ` · ${(t.ms / 1000).toFixed(1)} s` : ''}</span>
          </li>
        ))}
        {running ? <li data-kind="wait"><span className="t-kind">…</span><span className="t-text">listening</span></li> : null}
      </ol>
      {g.heard.length ? (
        <ul className="heard-list" aria-label="Heard on Earth">
          {g.heard.map((h, i) => <li key={i} data-chosen={g.chosen?.title === h.title}>“{h.title}” <span className="heard-where">{h.where}</span></li>)}
        </ul>
      ) : null}
    </div>
  );
}

/** The incoming program: raw OpenUI Lang on the left, the same text rendered by OpenUI on the right. */
function Candidate({ s }: { s: UIState }): ReactNode {
  const g = s.gen;
  const ctx = useMemo(() => ({ runtime: game.previewRuntime, flip: false }), []);
  const status = g.status === 'streaming' ? 'Writing the law…' : g.status === 'checking' ? 'Checking it can be played…' : g.status === 'accepted' ? 'Accepted. The sky is turning.' : 'This sky was not accepted. The current world is unchanged.';
  return (
    <div className="candidate" data-status={g.status}>
      <div className="candidate-source">
        <div className="candidate-bar">
          <span className={`origin origin-${g.label.toLowerCase()}`}>{g.label}</span>
          <span className="foot-text">{g.provider ? `${g.provider}${g.model ? ' · ' + g.model : ''}` : g.label === 'Live' ? 'waiting for the model' : ''}{g.ms ? ` · ${(g.ms / 1000).toFixed(1)} s` : ''}</span>
        </div>
        {g.trail.length ? <Trail s={s} /> : null}
        <pre aria-label="Incoming OpenUI Lang">{g.text || ' '}<span className="caret" /></pre>
      </div>
      <div className="candidate-view">
        <div className="candidate-bar"><span className="foot-text">{status}</span></div>
        <div className="preview">
          {/* A rejected program is described by its errors below, not drawn. */}
          {g.status !== 'failed' ? (
            <SkyContext.Provider value={ctx}>
              <Renderer response={g.text} library={eclipseLibrary} isStreaming={g.status !== 'accepted'} publishObservability={false} />
            </SkyContext.Provider>
          ) : null}
        </div>
        {g.errors.length ? <ul className="errors">{g.errors.map((e, i) => <li key={i}>{e}</li>)}</ul> : null}
      </div>
    </div>
  );
}

/** While a chamber's law is being written: its number and name, like a chapter heading. */
function ChapterCard({ s }: { s: UIState }): ReactNode {
  const p = s.program;
  if (!p || s.screen !== 'play' || s.reveal === null || p.chamber < 0) return null;
  const region = regionOf(CHAMBERS[p.chamber]?.id ?? null, 'arch');
  return (
    <div className="chapter" key={s.loadNo} aria-hidden="true">
      <span className="chapter-region">{region.name}</span>
      <span className="chapter-no">{ROMAN[p.chamber] ?? ''}</span>
      <span className="chapter-name">{p.title}</span>
      <span className="chapter-lore">{region.lore}</span>
    </div>
  );
}

/** During the opening: a way out of it, by click, key or a held fingertip. */
function IntroUI({ s }: { s: UIState }): ReactNode {
  if (s.screen !== 'intro') return null;
  return (
    <div className="intro-ui">
      <button className="world-btn ghost small" data-dwell onClick={() => game.skipIntro()}>Skip</button>
    </div>
  );
}

/** Pip's line, in a bubble that follows her. Always shown, so the story reads the same with the sound off. */
function Speech({ s }: { s: UIState }): ReactNode {
  const d = s.dialogue;
  if (!d || s.screen === 'title' || s.picker) return null;
  return (
    <div className="speech" key={d.n} aria-hidden="true" data-live={d.via ? 'true' : undefined}>
      <span className="speech-name">Pip{d.via ? <span className={`speech-via origin-${d.via.toLowerCase()}`}>{d.via === 'Live' ? 'live voice' : d.via === 'Replay' ? 'Replay · recorded live voice' : 'Test voice'} · Monid · ElevenLabs</span> : null}</span>
      {/* Every word takes its place at once, so the bubble never grows or reflows; each one lights as she says it. */}
      <span className="speech-text">
        {d.words.map((w, i) => (
          <span key={i} className="w" style={{ ['--at' as string]: `${w.at.toFixed(2)}s` }}>{w.text}{i < d.words.length - 1 ? ' ' : ''}</span>
        ))}
      </span>
    </div>
  );
}

/** The words that go with the faint guide palm: where a hand is wanted, just above its fingertips. */
function Coach({ s }: { s: UIState }): ReactNode {
  const c = s.coach;
  if (!c || s.screen !== 'play' || s.picker || s.tracking.lost || s.tracking.countdown > 0) return null;
  // Above a guide palm; below a raised guide hand, whose fingers reach to the top of the sky.
  return <p className="coach" style={{ left: Math.min(1330, Math.max(270, c.x)), top: c.sign ? c.y + 122 : c.y - 236 }}>{c.text}</p>;
}

/** Advice when the hands look too far from the camera, or too close to it, for precise tracking. */
function Distance({ s }: { s: UIState }): ReactNode {
  if (!s.distanceHint || s.screen !== 'play' || s.inputMode !== 'hands' || s.tracking.lost || s.interlude || s.map) return null;
  return (
    <p className="distance-hint" role="status">
      {s.distanceHint === 'closer' ? 'Your hands look far away. Move a little closer to the camera.' : 'Your hands are very close to the camera. Move back a little.'}
    </p>
  );
}

function Tracking({ s }: { s: UIState }): ReactNode {
  if (s.screen !== 'play' || s.inputMode !== 'hands') return null;
  if (s.tracking.countdown > 0) return <div className="tracking"><span className="count">{s.tracking.countdown}</span></div>;
  if (!s.tracking.lost) return null;
  return <div className="tracking"><p>Show a hand to continue</p><span className="sub">The world is paused. Nothing is lost.</span></div>;
}

/** Every chamber, grouped by region, with the best stars earned on this machine. Any chamber can be played again. */
function SkyMap({ s }: { s: UIState }): ReactNode {
  if (!s.map || (s.screen !== 'play' && s.screen !== 'credits')) return null;
  const max = (CHAMBERS.length - 1) * 3;
  const total = game.progress.total();
  return (
    <div className="skymap" role="dialog" aria-label="Sky map">
      <div className="skymap-head">
        <h2>The sky so far</h2>
        <p className="skymap-total"><Icon name="star" /> {total} of {max}</p>
        <button className="world-btn ghost" data-dwell onClick={() => game.toggleMap(false)}>Close</button>
      </div>
      <ol className="regions">
        {REGIONS.map((region) => (
          <li key={region.id} className="region" style={{ ['--sky' as string]: region.sky[1], ['--haze' as string]: region.haze[0] }}>
            <h3>{region.name}</h3>
            <p className="region-lore">{region.lore}</p>
            <div className="region-chambers">
              {chambersIn(region.id).map((id) => {
                const i = CHAMBERS.findIndex((c) => c.id === id);
                if (i < 0) return null;
                const best = game.progress.best(id);
                const here = s.program?.chamber === i;
                return (
                  <button key={id} className="map-node" data-dwell data-here={here ? 'yes' : 'no'} data-solved={best || s.solved.includes(id) ? 'yes' : 'no'}
                    onClick={() => game.goChamber(i)} aria-label={`${ROMAN[i]}, ${CHAMBERS[i].title}${best ? `, ${best.stars} of 3 stars` : ''}`}>
                    <span className="node-no">{ROMAN[i]}</span>
                    <span className="node-title">{CHAMBERS[i].title}</span>
                    {CHAMBERS[i].finale ? null : <span className="node-stars" aria-hidden="true">{[0, 1, 2].map((k) => <span key={k} data-on={best && best.stars > k ? 'yes' : 'no'}>★</span>)}</span>}
                  </button>
                );
              })}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Credits({ s }: { s: UIState }): ReactNode {
  if (s.screen !== 'credits') return null;
  return (
    <div className="credits">
      <h1 className="wordmark">ECLIPSE</h1>
      <p className="by">Ash</p>
      <p className="built">Built with OpenUI</p>
      <div className="credits-actions">
        <button className="world-btn" data-dwell onClick={() => game.goChamber(0)}>Play again</button>
        <button className="world-btn" data-dwell onClick={() => { game.goChamber(CHAMBERS.length - 1); }}>The ending again</button>
        <button className="world-btn" data-dwell onClick={() => game.toggleMap(true)}><Icon name="map" /> Sky map</button>
      </div>
    </div>
  );
}

export function App(): ReactNode {
  const s = useGame();
  const stage = useRef<HTMLDivElement>(null);
  const bg = useRef<HTMLCanvasElement>(null);
  const fg = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const ui = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!stage.current || !bg.current || !fg.current || !top.current || !world.current || !ui.current) return;
    game.attach({ stage: stage.current, bg: bg.current, fg: fg.current, top: top.current, world: world.current, ui: ui.current });
    return () => game.detach();
  }, []);

  return (
    <div className="app" data-screen={s.screen} data-mode={s.inputMode ?? 'none'} data-reduced={s.reducedMotion} data-inspector={s.inspector}>
      <div className="stage-wrap">
        <div className="stage" ref={stage} tabIndex={-1}>
          <canvas ref={bg} className="layer" aria-hidden="true" />
          <div className="world" ref={world} data-layer="law">
            <LawLayer s={s} />
          </div>
          <canvas ref={fg} className="layer front" aria-hidden="true" />
          <div className="world ui" data-layer="ui" ref={ui}>
            <Caption s={s} />
            <Interlude s={s} />
            <Picker s={s} />
            <Coach s={s} />
            <Speech s={s} />
            <IntroUI s={s} />
            <ChapterCard s={s} />
            <Tracking s={s} />
            <Distance s={s} />
            <Credits s={s} />
            <SkyMap s={s} />
          </div>
          {/* Above the menus: the hands while a menu covers the sky, and the fingertip that presses. */}
          <canvas ref={top} className="layer" aria-hidden="true" />
          {s.screen === 'title' ? <Title s={s} /> : null}
          <Hud s={s} />
        </div>
      </div>
      {s.inspector ? <Inspector s={s} game={game} /> : null}
      {/* The canvases are hidden from assistive technology; this says what happens in them. */}
      <div className="sr-only" role="log" aria-live="polite" aria-relevant="additions">
        {s.announce.map((a) => <p key={a.n}>{a.text}</p>)}
      </div>
    </div>
  );
}
