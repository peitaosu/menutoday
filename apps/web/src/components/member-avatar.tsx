"use client";

import { Avatar, Style } from "@dicebear/core";
import croodlesNeutral from "@dicebear/styles/croodles-neutral.json";
import funEmoji from "@dicebear/styles/fun-emoji.json";
import lorelei from "@dicebear/styles/lorelei.json";
import micah from "@dicebear/styles/micah.json";
import moods from "@dicebear/styles/moods.json";
import personas from "@dicebear/styles/personas.json";
import pixelArt from "@dicebear/styles/pixel-art.json";
import sprouts from "@dicebear/styles/sprouts.json";
import thumbs from "@dicebear/styles/thumbs.json";
import voxelBot from "@dicebear/styles/voxel-bot.json";
import type { AvatarStyle } from "@menu-today/domain/schemas";

const DEFAULT_AVATAR_STYLE = "lorelei";

const BACKGROUND_COLORS = ["f3efe9", "fff0e9", "eae1c8", "f6e4eb", "e4d5c3", "e3e5cc"];

const STYLE_DEFINITIONS: Readonly<Record<string, unknown>> = {
  "croodles-neutral": croodlesNeutral,
  "fun-emoji": funEmoji,
  lorelei,
  micah,
  moods,
  personas,
  "pixel-art": pixelArt,
  sprouts,
  thumbs,
  "voxel-bot": voxelBot
};

const CURATED_STYLES = Object.keys(STYLE_DEFINITIONS) as AvatarStyle[];

const styleCache = new Map<string, Style>();
const avatarCache = new Map<string, string>();

function getStyle(style: string): Style {
  let styleInstance = styleCache.get(style);
  if (!styleInstance) {
    styleInstance = new Style(STYLE_DEFINITIONS[style]);
    styleCache.set(style, styleInstance);
  }
  return styleInstance;
}

function backgroundColorFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return BACKGROUND_COLORS[Math.abs(hash) % BACKGROUND_COLORS.length];
}

export function avatarDataUri(style: AvatarStyle, seed: string): string {
  const cacheKey = `${style}:${seed}`;
  let dataUri = avatarCache.get(cacheKey);
  if (!dataUri) {
    dataUri = new Avatar(getStyle(style), {
      seed,
      borderRadius: 50,
      backgroundColor: backgroundColorFor(seed)
    }).toDataUri();
    avatarCache.set(cacheKey, dataUri);
  }
  return dataUri;
}

export const AVATAR_CHOICES: ReadonlyArray<{ style: AvatarStyle; seed: string }> =
  CURATED_STYLES.map((style) => ({ style, seed: "1" }));

export function randomAvatarChoices(): Array<{ style: AvatarStyle; seed: string }> {
  return CURATED_STYLES.map((style) => ({
    style,
    seed: Math.random().toString(36).slice(2, 10)
  }));
}

export function MemberAvatar({
  memberId,
  avatarStyle,
  avatarSeed,
  className
}: {
  memberId: string;
  avatarStyle?: AvatarStyle | null;
  avatarSeed?: string | null;
  className: string;
}) {
  const style =
    avatarStyle && avatarStyle in STYLE_DEFINITIONS ? avatarStyle : DEFAULT_AVATAR_STYLE;
  const seed = avatarSeed ?? memberId;
  return (
    <img
      src={avatarDataUri(style, seed)}
      alt=""
      className={`rounded-full ${className}`}
      loading="lazy"
    />
  );
}