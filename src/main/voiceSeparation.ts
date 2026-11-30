import { app } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { FFMPEG_PATH, runFfmpeg } from './pipeline/ffmpeg'
import { projectDir } from './projects'
import type { Clip, Project } from '@shared/types'

export interface VoiceSeparationProgress {
  progress: number
  message: string
}

let active = false

function run(command: string, args: string[], onOutput: (line: string) => void = () => {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true, shell: false,
      env: { ...process.env, PATH: [dirname(FFMPEG_PATH), process.env.PATH].join(delimiter), PYTHONIOENCODING: 'utf-8' }
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => {
      stdout = (stdout + chunk.toString()).slice(-12000)
      const line = chunk.toString().trim().split(/\r?\n/).at(-1)
      if (line) onOutput(line.slice(0, 180))
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-12000)
      const line = chunk.toString().trim().split(/\r?\n/).at(-1)
      if (line) onOutput(line.slice(0, 180))
    })
    child.once('error', reject)
    child.once('close', code => code === 0
      ? resolve(stdout)
      : reject(new Error(`${command} failed (${code}). ${(stderr || stdout).slice(-1800)}`)))
  })
}

function runtimePaths(): { root: string; python: string; models: string } {
  const root = join(app.getPath('userData'), 'voice-separation')
  const environment = join(root, 'venv')
  return {
    root,
    python: join(environment, process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python'),
    models: join(root, 'models')
  }
}

async function ensureRuntime(pythonCommand: string, onProgress: (p: VoiceSeparationProgress) => void): Promise<string> {
  const paths = runtimePaths()
  await mkdir(paths.root, { recursive: true })
  const chosenPython = pythonCommand || 'python'
  let version: string
  try {
    version = (await run(chosenPython, ['-c', 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")'])).trim()
  } catch (error) {
    throw new Error(`Could not run the selected Python interpreter (${chosenPython}). Set a valid Python 3.10–3.13 executable in Settings. ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  const [major, minor] = version.split('.').map(Number)
  const isSupported = major === 3 && minor >= 10 && minor <= 13
  const environmentPython = paths.python
  let needsEnvironment = !existsSync(environmentPython)
  if (!needsEnvironment) {
    try {
      const existingVersion = (await run(environmentPython, ['-c', 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")'])).trim()
      const [existingMajor, existingMinor] = existingVersion.split('.').map(Number)
      if (existingMajor !== 3 || existingMinor < 10 || existingMinor > 13) needsEnvironment = true
    } catch {
      needsEnvironment = true
    }
  }
  if (needsEnvironment && isSupported) {
    onProgress({ progress: 0.08, message: 'Preparing private Python environment…' })
    try {
      await rm(join(paths.root, 'venv'), { recursive: true, force: true })
      await run(chosenPython, ['-m', 'venv', join(paths.root, 'venv')])
    } catch (error) {
      throw new Error(`Could not create the voice separation environment. ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  } else if (needsEnvironment) {
    onProgress({ progress: 0.08, message: `Getting a compatible private Python runtime (selected Python ${version})…` })
    const bootstrapDir = join(paths.root, 'bootstrap-venv')
    const bootstrapPython = join(bootstrapDir, process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python')
    const uv = join(bootstrapDir, process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'uv.exe' : 'uv')
    try {
      if (!existsSync(bootstrapPython)) await run(chosenPython, ['-m', 'venv', bootstrapDir])
      try {
        await run(uv, ['--version'])
      } catch {
        onProgress({ progress: 0.12, message: 'Installing the Python runtime manager…' })
        await run(bootstrapPython, ['-m', 'pip', 'install', '--disable-pip-version-check', 'uv'])
      }
      onProgress({ progress: 0.25, message: 'Downloading compatible Python 3.13…' })
      await run(uv, ['python', 'install', '3.13'])
      const managedPython = (await run(uv, ['python', 'find', '3.13'])).trim().split(/\r?\n/).at(-1)?.trim()
      if (!managedPython) throw new Error('The managed Python 3.13 executable was not found.')
      await rm(join(paths.root, 'venv'), { recursive: true, force: true })
      await run(managedPython, ['-m', 'venv', join(paths.root, 'venv')])
    } catch (error) {
      throw new Error(`PulsoClip could not prepare a compatible Python 3.13 runtime. Check your internet connection and available disk space, then try again. ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }
  // Import the worker's actual entry point. The top-level package can import
  // successfully even when its audio decoder is missing.
  const checkSeparator = (): Promise<string> => run(paths.python, ['-c', 'from audio_separator.separator import Separator'])
  try {
    await checkSeparator()
  } catch {
    onProgress({ progress: 0.18, message: 'Installing local voice separation components… (first setup can take several minutes)' })
    try {
      await run(paths.python, ['-m', 'pip', 'install', '--disable-pip-version-check', 'audio-separator[cpu]', 'audioread'], line => {
        if (/Downloading|Installing|Successfully installed/i.test(line)) onProgress({ progress: 0.32, message: line })
      })
      await checkSeparator()
    } catch (error) {
      throw new Error(`Could not install the local voice separator. Check that Python 3.10–3.13 is selected and that there is enough disk space. ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }
  return paths.python
}

export async function separateClipVoice(
  project: Project,
  clip: Clip,
  pythonCommand: string,
  onProgress: (p: VoiceSeparationProgress) => void
): Promise<{ path: string; sourcePath: string; start: number; end: number }> {
  if (active) throw new Error('A voice separation is already running.')
  if (!project.video.hasAudio) throw new Error('This source has no audio track to separate.')
  if (!(clip.edit.end > clip.edit.start)) throw new Error('The clip has an invalid time range.')
  active = true
  const runtime = runtimePaths()
  const outputDir = join(projectDir(project.id), 'voice-separation')
  const workDir = join(outputDir, `.work-${randomUUID()}`)
  const inputPath = join(workDir, 'source.wav')
  const finalPath = join(outputDir, `${clip.id}-${randomUUID()}-background.wav`)
  const temporaryOutput = join(workDir, 'output')
  try {
    await mkdir(temporaryOutput, { recursive: true })
    onProgress({ progress: 0.03, message: 'Preparing the clip audio…' })
    await runFfmpeg([
      '-ss', clip.edit.start.toFixed(3), '-t', (clip.edit.end - clip.edit.start).toFixed(3),
      '-i', project.video.path, '-vn', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', inputPath
    ])
    const python = await ensureRuntime(pythonCommand, onProgress)
    await mkdir(runtime.models, { recursive: true })
    onProgress({ progress: 0.55, message: 'Separating speech from game and background audio locally…' })
    const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
    await run(python, ['-u', join(resources, 'voice-separation', 'separate.py'), inputPath, temporaryOutput, runtime.models], line => {
      if (/Downloading|model|Processing|separat/i.test(line)) onProgress({ progress: 0.72, message: line })
    })
    const generatedPath = join(temporaryOutput, 'background.wav')
    if (!existsSync(generatedPath)) {
      throw new Error('The separator finished but did not return its background audio file.')
    }
    onProgress({ progress: 0.94, message: 'Saving separated audio into the project…' })
    await rename(generatedPath, finalPath)
    onProgress({ progress: 1, message: 'Voice separation is ready.' })
    return { path: finalPath, sourcePath: project.video.path, start: clip.edit.start, end: clip.edit.end }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
    active = false
  }
}
