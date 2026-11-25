export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25] as const

// 判断原始文件是否带视频画面：分享包与本地导入共用同一组扩展名
export function isVisualSource(filePath: string) {
  return /\.(mp4|mkv|mov|m4v|webm)$/i.test(filePath)
}
