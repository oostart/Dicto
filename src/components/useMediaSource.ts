import { useState } from 'react'
import type { Project } from '../types'
import { useAppStore } from '../stores/useAppStore'
import { isVisualSource } from '../utils/playback'

// 校对页与练习页共用的媒体源状态：优先播放原视频，解码失败时回退到抽离音频
export function useMediaSource(project: Project) {
  const setCurrentProject = useAppStore((state) => state.setCurrentProject)
  const [useOriginal, setUseOriginal] = useState(Boolean(project.source_url))
  const [mediaWarning, setMediaWarning] = useState('')

  const isVisualMedia = isVisualSource(project.source_path)
  const canShowVideo = isVisualMedia && useOriginal && Boolean(project.source_url)
  const mediaUrl = canShowVideo && project.source_url ? project.source_url : project.audio_url

  const relocate = async () => {
    const selected = await window.api.relocateMedia()
    if (!selected) return
    const updated = await window.api.relocateProject(project.id, selected.path)
    if (updated) {
      setCurrentProject(updated)
      setUseOriginal(true)
      setMediaWarning('')
    }
  }

  return {
    useOriginal,
    setUseOriginal,
    mediaWarning,
    setMediaWarning,
    isVisualMedia,
    canShowVideo,
    mediaUrl,
    relocate,
  }
}
