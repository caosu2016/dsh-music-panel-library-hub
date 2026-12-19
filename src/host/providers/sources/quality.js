/**
 * 音质档位：Folia `services/onlineMusic/omni.ts` 的 AUDIO_QUALITY_LEVELS / audioQualityLevelsOf /
 * audioQualityFor 的移植（纯函数，不碰音源状态）。音源声明它区分哪些档；全局偏好先夹到
 * 「该音源列出的、≤ 偏好」的最高档，才拿去问音源、查缓存、降档。
 */

// 从低到高。'ultra' 只有自己列出它的音源才会被问，其余音源永远收不到这一档。
export const AUDIO_QUALITY_LEVELS = ['standard', 'high', 'ultra', 'lossless', 'hires']
export const UNLISTED_AUDIO_QUALITY_LEVELS = ['standard', 'high', 'lossless', 'hires']

/** 该音源区分哪些档，从低到高；没列出或列出的都不是已知档位时按「未列出」四档。 */
export function audioQualityLevelsOf(listed) {
  const own = Array.isArray(listed) ? listed : null
  const ordered = own !== null && own.length > 0
    ? AUDIO_QUALITY_LEVELS.filter((level) => own.includes(level))
    : []
  return ordered.length > 0 ? ordered : UNLISTED_AUDIO_QUALITY_LEVELS.slice()
}

/** 偏好对该音源意味着哪一档：它列出的、≤ 偏好的最高档；偏好不认识时取它列出的最低档。 */
export function resolveAudioQuality(preference, listed) {
  const levels = audioQualityLevelsOf(listed)
  const rank = AUDIO_QUALITY_LEVELS.indexOf(String(preference ?? ''))
  if (rank < 0) return levels[0]
  for (let index = levels.length - 1; index >= 0; index -= 1) {
    if (AUDIO_QUALITY_LEVELS.indexOf(levels[index]) <= rank) return levels[index]
  }
  return levels[0]
}
