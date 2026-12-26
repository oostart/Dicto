import type { Project } from '../types'

export function recentProject(projects: Project[]) {
  return projects.reduce<Project | undefined>((latest, project) =>
    !latest || (project.last_practiced_at ?? '') > (latest.last_practiced_at ?? '') ? project : latest, undefined)
}

export function progressOf(project: Project) {
  const total = project.segment_count ?? 0
  const done = Math.max(0, Math.min(project.practice_completed_count ?? 0, total))
  const percent = total ? Math.floor(done * 100 / total) : 0
  const status = percent === 100 ? 'done' : done ? 'active' : 'new'
  return { done, total, percent, status } as const
}
