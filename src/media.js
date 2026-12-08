import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import multer from 'multer';
import { Problem } from './validation.js';

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 8, fields: 30, fieldSize: 256 * 1024 }
});

export function saveImage(directory, file, fallback = '') {
  if (!file) return fallback;
  const data = file.buffer;
  let type;
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) type = 'png';
  if (data.length >= 3 && data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) type = 'jpg';
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') type = 'webp';
  if (!type) throw new Problem('Upload a PNG, JPEG or WebP image.');
  const folder = join(directory, 'uploads');
  mkdirSync(folder, { recursive: true });
  const filename = randomBytes(18).toString('hex') + '.' + type;
  writeFileSync(join(folder, filename), data, { flag: 'wx' });
  return '/media/' + filename;
}
