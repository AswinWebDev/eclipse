// Pip's lines. Each line is shown as a subtitle and, when its recording exists,
// spoken (public/audio/voice/<id>.mp3, made by `npm run audio`). The square
// brackets are performance directions for the voice model and are never shown.

export interface Line { id: string; tts: string }

/** The words a player reads: the line without its performance directions. */
export const subtitle = (l: Line): string => l.tts.replace(/\[[^\]]*\]\s*/g, '').replace(/\s+/g, ' ').trim();

const L = (id: string, tts: string): Line => ({ id, tts });

export const LINES: Line[] = [
  // The opening: a courier, a signal, and a sky that writes its own laws.
  L('intro_log', '[softly] Courier log, day four hundred and twelve. Still following that signal.'),
  L('intro_signal', "It keeps asking if anyone's out there. [brightly] Hi! I'm out here!"),
  L('intro_rude', '[pause] "Nothing can escape this world"? [scoffs] Rude.'),
  L('intro_crash', '[panicked] Okay okay okay okay!'),
  L('intro_hands', '[whispers] Whoa. Hands? Giant... sparkly... space hands?'),

  // I. The catch.
  L('catch_start', "Okay, Big Hands. I'm going to trust you. Please be a floor."),
  L('catch_through', '[laughs nervously] Nope! Not a floor! Not a floor!'),
  L('catch_hint', 'Wait. Look at the sky. "Not solid"? Can you cover that word?'),
  L('catch_law', 'Ooh. The words changed!'),
  L('catch_caught', "[giggles] You caught me! Hi. I'm Pip."),
  L('catch_carry', 'See that broken arch? Take me over there?'),
  L('catch_win', 'Solid ground! Thank you, Big Hands.'),

  // II. The bell.
  L('bell_start', "A bell, way up there. I think the signal's coming from it."),
  L('bell_bounce', '[squeals] Wheee! Bouncy hands!'),
  L('bell_win', '[laughs] Did you hear that? Something answered.'),

  // III. The tide.
  L('tide_start', 'Everything floats here. Except me. Story of my life.'),
  L('tide_float', "I'm floating! I'm actually floating!"),
  L('tide_win', "Gravity, you're fired."),

  // IV. The clock.
  L('clock_start', 'A bridge that only moves in the dark. Who writes these rules?'),
  L('clock_lock', 'Stop! Right there. Perfect.'),
  L('clock_win', "Across! The signal's getting louder."),

  // V. The threshold.
  L('threshold_start', "Only for stars? I'm a little bit of a star."),
  L('threshold_open', "It's letting me in!"),
  L('threshold_win', "[quietly] Whoever writes these laws... I think they're lonely."),

  // The crossroads: she can't see the way, and you can't speak.
  L('crossroads_start', "[confused] Uh... which way? My map's fried. Can you tell me?"),
  L('crossroads_mute', "[pause] Oh. You can't talk, can you? [brightly] Okay! Hold up fingers. I'll follow the number."),
  L('crossroads_sign', 'That one? Okay. Here I go!'),
  L('crossroads_broken', '[yelps] That one was broken! Pick another?'),
  L('crossroads_dead', 'Dead end. Back the way I came?'),
  L('crossroads_win', "[laughs] Who needs words? We've got fingers."),

  // The drum: the signal was a rhythm all along.
  L('drum_start', "Drums! Made of starlight. [pause] They won't budge me, though."),
  L('drum_feel', "I can feel that in my boots. But it won't lift me."),
  L('drum_kick', '[squeals] Whoa! Again! Again!'),
  L('drum_call', "[gasps] Wait. It's... drumming back? It's talking!"),
  L('drum_listen', 'Play it back! Same drums, same order!'),
  L('drum_wrong', 'Hmm. Not quite. Listen again.'),
  L('drum_win', '[softly] Four hundred days... and it was a song. You answered it.'),

  // The lantern: in the shadow of the eclipse, the only light is what falls.
  L('lantern_start', "[whispers] It's so dark here. I can't even see my boots."),
  L('lantern_ask', 'Those falling stars... [hopeful] could you catch one? Pinch it and bring it to a stone.'),
  L('lantern_slip', '[sighs] It slipped right through. "Never hold a star"? Cover that word!'),
  L('lantern_lit', "[gasps] Ooh, it's warm! There's a stone there!"),
  L('lantern_more', 'Keep them coming. I can almost see the other side.'),
  L('lantern_win', "[softly] You carried light for me. Through the dark. Nobody's ever done that."),

  // Two laws at once.
  L('relay_start', "Two laws at once. You'll need both hands, partner."),
  L('relay_win', 'Teamwork!'),
  L('ascent_start', "Up to the bell again. I'd hold my breath, but... leaky suit."),
  L('ascent_win', 'Ding ding!'),
  L('leap_start', 'The edge of the world is just up there.'),
  L('leap_win', '[softly] I can hear it now. The star. The star is the signal.'),

  // The ending.
  L('ending_start', "[softly] It was you. You were the one asking if anyone's out there."),
  L('ending_answer', 'Someone is. Two someones.'),
  L('ending_free', '[gasps] "You can escape this world." [softly] Thank you.'),
  L('ending_bye', "I'll tell everyone about you. Both of you."),

  // Anywhere.
  L('any_miss', "Again! I'm fine. Totally fine."),
  L('any_lost', 'Hands? Where did you go?'),
  L('any_back', 'There you are!'),
  L('any_wait', 'Psst. I could use a hand. Literally.'),
  L('any_sky', 'A new sky! Someone just wrote this one.'),
  // A sky written from something the star heard on Earth. Her next line, with the real words in it, is spoken live (src/story/heard.ts).
  L('any_heard', '[gasps] Someone on Earth is talking about the sky!'),
];

export const LINE = Object.fromEntries(LINES.map((l) => [l.id, l])) as Record<string, Line>;

/** The voice: ElevenLabs "Jessica" (young, playful, warm), on the expressive v3 model. */
export const VOICE = { id: 'cgSgspJ2msm6clMCkdW9', model: 'eleven_v3' } as const;
