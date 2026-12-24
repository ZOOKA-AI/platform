/**
 * Ambient background clips for the ZOOKA-AI identity.
 *
 * Every clip comes from the owner's reference set: nine vertical clips, each
 * 464x832, 5.2 s, silent. Each was re-encoded to MP4 (H.264), WebM (VP9) and a
 * WebP poster, and named after what was measured in it, never after a guess at
 * what it shows: brightness, motion between frames, and warm/cool bias.
 *
 *   name          brightness  motion  warm(R-B)  character
 *   cool-deep         85        9.9      -42.1    dark, strongly cool, highest contrast
 *   light-neutral    234        7.8       -1.3    bright, neutral
 *   light-warm       185       12.9       +9.9    bright, warm
 *   light-cool       195       13.2      -14.4    bright, cool, low contrast
 *   warm-deep         68       12.9      +24.1    dark, warm
 *   deep-neutral      53       13.9       -5.6    darkest headroom (top 20% = 17.5)
 *   warm-motion       56       22.2      +11.4    dark, most movement
 *   warm-still        62        7.9      +12.4    dark, least movement
 *   warm-rich         54       15.5      +34.6    dark, warmest
 *
 * Correction, 1 Dec 2026: "warm-still" (downloadfile-23) is the clip the owner
 * sent as the AGENT model, a ghost floating in a copper kitchen. It is the
 * agent's source footage (see public/agent), so it is no longer offered as a
 * page background and the workspace slot moves to "warm-deep".
 *
 * 2 Dec 2026: the owner sent the full set again (12 clips plus two stills) and
 * delegated the mapping ("use them for backgrounds and logo as you see fit").
 * Four clips were new and are added below. Looking at what each clip SHOWS
 * (CLIP_CONTENT) changed the mapping: the tone-only proposal had put ghost-kitchen
 * footage behind the wallet and the sign-in form, and the wallet clip behind the
 * marketing hero. Slots are now assigned by content and marked confirmed under
 * that delegation. Nothing renders a clip that is not in this table, and the
 * unit test fails if a slot points at a file that does not exist.
 */

export const VIDEO_CLIP_IDS = [
  "cool-deep",
  "light-neutral",
  "light-warm",
  "light-cool",
  "warm-deep",
  "deep-neutral",
  "warm-motion",
  "warm-still",
  "warm-rich",
  "zooka-z-teal",
  "zooka-z-clouds",
  "wallet-jungle",
  "pharaoh",
] as const;

export type VideoClipId = (typeof VIDEO_CLIP_IDS)[number];

export const VIDEO_SLOTS = [
  "marketing-hero",
  "auth",
  "wallet",
  "workspace",
  "chat",
  "studio",
  "tv",
  "loading",
] as const;

export type VideoSlot = (typeof VIDEO_SLOTS)[number];

export interface ClipTone {
  /** Mean luminance, 0-255. */
  brightness: number;
  /** Mean absolute frame-to-frame difference, higher is busier. */
  motion: number;
  /** Mean red minus blue. Positive is warm, negative is cool. */
  warmth: number;
}

export const CLIP_TONES: Record<VideoClipId, ClipTone> = {
  "cool-deep": { brightness: 84.9, motion: 9.9, warmth: -42.1 },
  "light-neutral": { brightness: 233.8, motion: 7.8, warmth: -1.3 },
  "light-warm": { brightness: 185.2, motion: 12.9, warmth: 9.9 },
  "light-cool": { brightness: 194.6, motion: 13.2, warmth: -14.4 },
  "warm-deep": { brightness: 68.0, motion: 12.9, warmth: 24.1 },
  "deep-neutral": { brightness: 53.0, motion: 13.9, warmth: -5.6 },
  "warm-motion": { brightness: 56.1, motion: 22.2, warmth: 11.4 },
  "warm-still": { brightness: 62.1, motion: 7.9, warmth: 12.4 },
  "warm-rich": { brightness: 53.5, motion: 15.5, warmth: 34.6 },
  // Measured at 4 fps on 116x208 frames, same method as above.
  "zooka-z-teal": { brightness: 109.6, motion: 5.2, warmth: -121.5 },
  "zooka-z-clouds": { brightness: 211.9, motion: 4.1, warmth: -26.4 },
  "wallet-jungle": { brightness: 77.8, motion: 5.0, warmth: -56.0 },
  pharaoh: { brightness: 82.2, motion: 4.6, warmth: 34.3 },
};

/** What each clip shows, checked frame by frame on 2 Dec 2026. */
export const CLIP_CONTENT: Record<VideoClipId, string> = {
  "cool-deep":
    "the zooka wordmark over a gold wallet with coins in a blue paper jungle",
  "light-neutral":
    "the zooka wordmark over a phone with a wallet card, plants, white",
  "light-warm":
    "the zooka wordmark over a phone with a play button and coins, violet",
  "light-cool": "a phone with app tiles floating around it, light grey",
  "warm-deep": "the ghost agent in a copper kitchen",
  "deep-neutral": "the ghost agent in a copper kitchen, wide",
  "warm-motion": "the ghost agent flying in a copper kitchen",
  "warm-still":
    "the ghost agent in a copper kitchen, close (the agent source footage)",
  "warm-rich": "the ghost agent in a copper kitchen, steam",
  "zooka-z-teal": "the rainbow Z with leaves and the zooka wordmark on teal",
  "zooka-z-clouds":
    "the pastel Z rising through clouds under the zooka wordmark",
  "wallet-jungle":
    "a wallet filling with coins in a blue paper jungle, no wordmark",
  pharaoh: "a golden pharaoh bust, slow turn",
};

export interface SlotAssignment {
  clip: VideoClipId | null;
  /** False means: plausible by tone, not approved by the owner yet. */
  confirmed: boolean;
  /** Why this clip, in one line. Shown in the identity report. */
  rationale: string;
}

export const VIDEO_BACKGROUNDS: Record<VideoSlot, SlotAssignment> = {
  "marketing-hero": {
    clip: "zooka-z-clouds",
    confirmed: true,
    rationale:
      "the brand Z rising through clouds: the identity itself, bright and calm",
  },
  auth: {
    clip: "pharaoh",
    confirmed: true,
    rationale:
      "the pharaoh bust: the Egyptian heritage line, slow and quiet behind a form",
  },
  wallet: {
    clip: "cool-deep",
    confirmed: true,
    rationale: "the zooka wallet filling with coins: literally the wallet",
  },
  workspace: {
    clip: null,
    confirmed: true,
    rationale:
      "the workspace stays on the static reference surface: text and numbers first",
  },
  chat: {
    clip: null,
    confirmed: true,
    rationale: "the owner asked for a plain dark chat background, so no clip",
  },
  studio: {
    clip: "light-warm",
    confirmed: true,
    rationale: "zooka on a phone with a play button: create and publish",
  },
  tv: {
    clip: "light-cool",
    confirmed: true,
    rationale: "a phone with apps floating around it: watch and apps",
  },
  loading: {
    clip: "zooka-z-teal",
    confirmed: true,
    rationale: "the rainbow Z on teal: the brand mark while something loads",
  },
};

export function clipAssets(clip: VideoClipId) {
  return {
    mp4: `/videos/identity/${clip}.mp4`,
    webm: `/videos/identity/${clip}.webm`,
    poster: `/videos/identity/${clip}.webp`,
  };
}

export function slotBackground(slot: VideoSlot) {
  const assignment = VIDEO_BACKGROUNDS[slot];
  if (!assignment.clip) {
    return null;
  }
  return { ...assignment, ...clipAssets(assignment.clip) };
}
