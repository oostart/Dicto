import path from 'node:path'

// 过滤 Windows / macOS 不允许的文件名字符，用作项目目录名
export function safeFileName(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 120)
}

// 项目目录名：材料名 + ID 前 8 位，保证可读且同名不冲突
export function projectFolderName(title: string, id: string): string {
  // 目录名再限制到 64 字符，避免中文标题撑爆 255 字节的文件名上限
  const base = (safeFileName(title) || '未命名材料').slice(0, 64)
  return `${base}-${id.slice(0, 8)}`
}

// 相对数据目录的路径，写入数据库用
export function projectFolderRelPath(title: string, id: string): string {
  return path.join('projects', projectFolderName(title, id))
}
