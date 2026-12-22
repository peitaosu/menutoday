import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

export interface ProcessedPhoto {
  webp_path: string;
  thumb_path: string;
  width: number;
  height: number;
  sha256: string;
}

const MAX_DISPLAY_DIM = 1600;
const MAX_THUMB_DIM = 480;
const YEAR_PATTERN = /^\d{4}$/;
const FILE_PATTERN = /^[a-f0-9]{64}(_thumb)?\.webp$/;

export async function processAndStorePhoto(
  inputBuffer: Buffer,
  photosRootDir: string,
  yearOverride?: string
): Promise<ProcessedPhoto> {
  const year = yearOverride && YEAR_PATTERN.test(yearOverride)
    ? yearOverride
    : String(new Date().getUTCFullYear());

  const displayPipeline = sharp(inputBuffer, { failOn: "error" })
    .rotate()
    .resize({
      width: MAX_DISPLAY_DIM,
      height: MAX_DISPLAY_DIM,
      fit: "inside",
      withoutEnlargement: true
    })
    .webp({ quality: 82 });

  const { data: displayBuffer, info: displayInfo } = await displayPipeline.toBuffer({
    resolveWithObject: true
  });

  const sha256 = crypto.createHash("sha256").update(displayBuffer).digest("hex");

  const thumbBuffer = await sharp(displayBuffer)
    .resize({
      width: MAX_THUMB_DIM,
      height: MAX_THUMB_DIM,
      fit: "inside",
      withoutEnlargement: true
    })
    .webp({ quality: 76 })
    .toBuffer();

  const targetDir = path.resolve(photosRootDir, year);
  await fs.mkdir(targetDir, { recursive: true });

  const displayFile = `${sha256}.webp`;
  const thumbFile = `${sha256}_thumb.webp`;

  await Promise.all([
    fs.writeFile(path.join(targetDir, displayFile), displayBuffer),
    fs.writeFile(path.join(targetDir, thumbFile), thumbBuffer)
  ]);

  return {
    webp_path: `${year}/${displayFile}`,
    thumb_path: `${year}/${thumbFile}`,
    width: Math.min(displayInfo.width, MAX_DISPLAY_DIM),
    height: Math.min(displayInfo.height, MAX_DISPLAY_DIM),
    sha256
  };
}

export function resolveSafePhotoPath(
  photosRootDir: string,
  year: string,
  file: string
): string | null {
  if (!YEAR_PATTERN.test(year) || !FILE_PATTERN.test(file)) {
    return null;
  }
  const root = path.resolve(photosRootDir);
  const candidate = path.resolve(root, year, file);
  if (!candidate.startsWith(`${root}${path.sep}`)) {
    return null;
  }
  return candidate;
}
