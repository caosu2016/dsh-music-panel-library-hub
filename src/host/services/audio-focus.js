/**
 * Audio focus for the music panel.
 *
 * 两半各自成文件：
 *  - audio-focus/voice-input-monitor.js：Folia voiceInputPause.cjs 的移植——轮询
 *    Windows 麦克风 ConsentStore，别的进程在录时暂停播放；
 *  - audio-focus/ducking.js：本插件自有的 ducking 注册表，TTS/语音插件经 HTTP
 *    让播放器压低音量。
 *
 * 这里只做组合：对外仍是同一个 createAudioFocusService，并把监视器的解析函数
 * 原样再导出，测试与索引照旧 import 这个名字。
 *
 * @module dsh-music-panel/audio-focus
 */

import { createDuckingRegistry } from './audio-focus/ducking.js'
import {
  createVoiceInputMonitor,
  isOwnProcessKey,
  normalizeConsentStoreExePath,
  parseMicrophoneConsentStoreInUse,
  queryWindowsMicrophoneInUse,
} from './audio-focus/voice-input-monitor.js'

export {
  createVoiceInputMonitor,
  isOwnProcessKey,
  normalizeConsentStoreExePath,
  parseMicrophoneConsentStoreInUse,
  queryWindowsMicrophoneInUse,
}

/**
 * Create the shared audio-focus state.
 *
 * voiceInputPause is configured by the browser half. Ducks are registered by
 * other plugins through /music/audio-focus/duck; each reason carries a TTL so a
 * crashed caller cannot leave the player quietly ducked forever.
 */
export function createAudioFocusService(options = {}) {
  const platform = options.platform ?? process.platform
  const supported = platform === 'win32'
  const now = typeof options.now === 'function' ? options.now : Date.now
  let voiceInputPause = false
  let voiceInputActive = false
  const ducks = createDuckingRegistry({ now })

  const monitor = createVoiceInputMonitor({
    isSupported: supported,
    isEnabled: () => voiceInputPause,
    queryInUse: options.queryInUse,
    pollIntervalMs: options.pollIntervalMs,
    onState: (active) => {
      voiceInputActive = active
    },
  })

  function status() {
    return {
      supported,
      platform,
      voiceInputPause,
      voiceInputActive,
      duck: ducks.state(now()),
    }
  }

  function configure(input) {
    if (input !== null && typeof input === 'object') {
      if (typeof input.voiceInputPause === 'boolean') {
        voiceInputPause = input.voiceInputPause
        monitor.syncState()
      }
      ducks.configure(input)
    }
    return status()
  }

  function beginDuck(input = {}) {
    ducks.begin(input)
    return status()
  }

  function endDuck(reason) {
    ducks.end(reason)
    return status()
  }

  return {
    configure,
    status,
    beginDuck,
    endDuck,
    dispose() {
      monitor.stop()
      ducks.clear()
    },
  }
}
