/** 按扩展名识别的图片类型（QuickSwitcher 图标与打开行为共用，避免两处漂移） */
export const IMAGE_EXTS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "tiff", "avif", "heic", "ico",
]);

export function isImagePath(path: string): boolean {
  const m = path.match(/\.([^.]+)$/);
  return !!m && IMAGE_EXTS.has(m[1].toLowerCase());
}
