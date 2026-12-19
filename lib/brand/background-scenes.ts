import { clipAssets, type VideoClipId } from "@/lib/brand/video-backgrounds";

/**
 * Backgrounds a user can pick for their workspace, from the owner's identity set
 * (2 Dec 2026). "none" is the default: the plain reference surface, so nobody
 * sees motion they did not ask for. The choice is a per-browser preference and
 * never leaves the device.
 */
export interface BackgroundScene {
  id: string;
  ar: string;
  en: string;
  /** A clip from the identity set, or a still image. */
  clip?: VideoClipId;
  image?: string;
  /** Small preview for the picker. */
  thumb?: string;
}

export const BACKGROUND_SCENES: BackgroundScene[] = [
  { id: "none", ar: "بدون (داكن هادئ)", en: "None (calm dark)" },
  {
    id: "z-clouds",
    ar: "زوكا في السحاب",
    en: "Zooka in the clouds",
    clip: "zooka-z-clouds",
  },
  {
    id: "z-teal",
    ar: "حرف Z الملوّن",
    en: "The colour Z",
    clip: "zooka-z-teal",
  },
  { id: "wallet", ar: "محفظة زوكا", en: "Zooka wallet", clip: "cool-deep" },
  {
    id: "wallet-night",
    ar: "المحفظة في الغابة المضيئة",
    en: "Wallet in the glowing forest",
    image: "/brand/scenes/wallet-night.webp",
    thumb: "/brand/scenes/wallet-night-640.webp",
  },
  {
    id: "pharaoh",
    ar: "الفرعون الذهبي",
    en: "The golden pharaoh",
    clip: "pharaoh",
  },
  {
    id: "temple",
    ar: "المعبد",
    en: "The temple",
    image: "/brand/scenes/temple.webp",
    thumb: "/brand/scenes/temple-720.webp",
  },
  {
    id: "agent",
    ar: "الوكيل الطائر",
    en: "The flying agent",
    clip: "warm-motion",
  },
  {
    id: "phone-play",
    ar: "زوكا على الهاتف",
    en: "Zooka on your phone",
    clip: "light-warm",
  },
  { id: "apps", ar: "تطبيقات عائمة", en: "Floating apps", clip: "light-cool" },
];

export const BACKGROUND_SCENE_KEY = "zooka-bg-scene";
export const BACKGROUND_SCENE_EVENT = "zooka-bg-scene-change";

export function sceneById(id: string | null | undefined): BackgroundScene {
  return (
    BACKGROUND_SCENES.find((scene) => scene.id === id) ?? BACKGROUND_SCENES[0]
  );
}

/** What to draw: a still, or a clip with its poster. Null for "none". */
export function sceneMedia(scene: BackgroundScene) {
  if (scene.clip) {
    const assets = clipAssets(scene.clip);
    return {
      still: assets.poster,
      mp4: assets.mp4,
      webm: assets.webm,
      thumb: assets.poster,
    };
  }
  if (scene.image) {
    return {
      still: scene.image,
      mp4: undefined,
      webm: undefined,
      thumb: scene.thumb ?? scene.image,
    };
  }
  return null;
}
