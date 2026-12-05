import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(rootDir, 'dist')
const outputDir = path.join(distDir, 'local-runtime')
const requirementsPath = path.join(rootDir, 'python', 'requirements.txt')
const pythonRelease = '20250409'
const standalonePythonVersion = '3.11.12'
const windowsPythonVersion = '3.11.9'

const targets = {
  'win32:x64': 'x86_64-pc-windows-msvc',
  'darwin:x64': 'x86_64-apple-darwin',
  'darwin:arm64': 'aarch64-apple-darwin',
  'linux:x64': 'x86_64-unknown-linux-gnu',
  'linux:arm64': 'aarch64-unknown-linux-gnu',
}

const target = targets[`${process.platform}:${process.arch}`]
if (!target) throw new Error(`不支持的平台或架构：${process.platform} ${process.arch}`)

const isWindows = process.platform === 'win32'
const assetName = isWindows
  ? `python-${windowsPythonVersion}-embed-amd64.zip`
  : `cpython-${standalonePythonVersion}+${pythonRelease}-${target}-install_only_stripped.tar.gz`
const pythonUrl = isWindows
  ? `https://www.python.org/ftp/python/${windowsPythonVersion}/${assetName}`
  : `https://github.com/astral-sh/python-build-standalone/releases/download/${pythonRelease}/${assetName}`
const pythonDir = path.join(outputDir, 'python')
const pythonExe = process.platform === 'win32'
  ? path.join(pythonDir, 'python.exe')
  : path.join(pythonDir, 'bin', 'python3')
const buildEnv = {
  ...process.env,
  PYTHONUTF8: '1',
  PYTHONIOENCODING: 'utf-8',
  PYTHONDONTWRITEBYTECODE: '1',
  PIP_DISABLE_PIP_VERSION_CHECK: '1',
  PIP_NO_INPUT: '1',
  HF_HUB_DISABLE_SYMLINKS_WARNING: '1',
}

function run(command, args, options = {}) {
  console.log(`\n> ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, {
    cwd: options.cwd || rootDir,
    env: { ...buildEnv, ...options.env },
    stdio: options.quiet ? 'ignore' : 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`命令执行失败（退出码 ${result.status}）：${command}`)
}

function download(url, destination) {
  console.log(`\n下载：${url}`)
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  fs.rmSync(destination, { force: true })
  run(process.platform === 'win32' ? 'curl.exe' : 'curl', [
    '--fail',
    '--location',
    '--retry', '3',
    '--retry-all-errors',
    '--connect-timeout', '30',
    '--output', destination,
    url,
  ])
}

async function installDependencies() {
  try {
    run(pythonExe, ['-m', 'pip', '--version'], { quiet: true })
  } catch {
    const getPipPath = path.join(distDir, 'get-pip.py')
    await download('https://bootstrap.pypa.io/get-pip.py', getPipPath)
    run(pythonExe, [getPipPath, '--no-warn-script-location'])
    fs.rmSync(getPipPath, { force: true })
  }
  installRequirements()
}

function installRequirements() {
  const args = [
    '-m', 'pip', 'install',
    '--disable-pip-version-check',
    '--no-warn-script-location',
    '--only-binary=:all:',
    '-r', requirementsPath,
  ]
  const customIndex = process.env.DICTO_PIP_INDEX?.trim()
  if (customIndex) {
    run(pythonExe, [...args, '-i', customIndex])
    return
  }
  try {
    run(pythonExe, args)
  } catch {
    console.warn('默认 PyPI 源安装失败，改用清华镜像重试。')
    run(pythonExe, [...args, '-i', 'https://pypi.tuna.tsinghua.edu.cn/simple'])
  }
}

function downloadModel(repoId, modelName) {
  const modelDir = path.join(outputDir, 'models', modelName)
  const script = 'import sys; from huggingface_hub import snapshot_download; snapshot_download(repo_id=sys.argv[1], local_dir=sys.argv[2])'
  run(pythonExe, ['-c', script, repoId, modelDir])
  fs.rmSync(path.join(modelDir, '.cache'), { recursive: true, force: true })

  for (const file of ['config.json', 'model.bin', 'tokenizer.json']) {
    const filePath = path.join(modelDir, file)
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      throw new Error(`模型文件缺失：${filePath}`)
    }
  }
  if (fs.lstatSync(path.join(modelDir, 'model.bin')).isSymbolicLink()) {
    throw new Error(`模型不能保留符号链接：${path.join(modelDir, 'model.bin')}`)
  }
  return modelDir
}

function enableWindowsSitePackages() {
  const pthFile = path.join(pythonDir, `python${windowsPythonVersion.split('.').slice(0, 2).join('')}._pth`)
  const lines = fs.readFileSync(pthFile, 'utf8').split(/\r?\n/).map((line) => line.trim())
  const kept = lines.filter((line) => line && !line.startsWith('#') && line !== 'import site' && line !== 'Lib\\site-packages')
  kept.push('Lib\\site-packages', 'import site')
  fs.writeFileSync(pthFile, `${kept.join('\r\n')}\r\n`, 'utf8')
}

async function main() {
  console.log(`准备 ${process.platform} ${process.arch} 的本地识别运行环境与模型`)
  fs.rmSync(outputDir, { recursive: true, force: true })
  fs.mkdirSync(outputDir, { recursive: true })

  const archivePath = path.join(distDir, assetName)
  await download(pythonUrl, archivePath)
  if (isWindows) {
    fs.mkdirSync(pythonDir, { recursive: true })
    run('tar.exe', ['-xf', archivePath, '-C', pythonDir])
  } else {
    run('tar', ['-xzf', archivePath, '-C', outputDir])
  }
  fs.rmSync(archivePath, { force: true })
  if (!fs.existsSync(pythonExe)) throw new Error(`独立 Python 解压后缺少解释器：${pythonExe}`)
  if (isWindows) enableWindowsSitePackages()

  await installDependencies()
  fs.copyFileSync(path.join(rootDir, 'python', 'asr_server.py'), path.join(outputDir, 'asr_server.py'))

  const models = [
    ['Systran/faster-whisper-base.en', 'base.en'],
    ['Systran/faster-whisper-small.en', 'small.en'],
  ]
  for (const [repoId, modelName] of models) {
    const modelDir = downloadModel(repoId, modelName)
    run(pythonExe, [
      '-c',
      'import sys; from faster_whisper import WhisperModel; WhisperModel(sys.argv[1], device="cpu", compute_type="int8")',
      modelDir,
    ])
  }
  console.log(`\n本地识别运行环境已准备完成：${outputDir}`)
}

main().catch((error) => {
  console.error(`\n本地识别运行环境准备失败：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
