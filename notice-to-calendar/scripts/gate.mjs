#!/usr/bin/env node
/**
 * 质量门禁：secret-scan → 依赖白名单 → build → 契约测试
 *
 * 只用 Node 内置模块，不引入任何依赖。
 * 用法：node scripts/gate.mjs（或 npm run gate）
 * 全部通过：exit 0，输出 [PASS] gate passed
 * 任一步失败：exit 1，输出 [FAIL][scope] 原因
 */

import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// scripts/gate.mjs 的上一级 = 项目根（notice-to-calendar）
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const ALLOWED_DEPS = new Set([
  'vue',
  'vue-router',
  'html2canvas',
  'markdown-it',
  'tiny-pinyin',
  '@vitejs/plugin-vue',
  'vite',
  'vite-plugin-pwa'
])

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git'])
const SECRET_RE = /sk-[A-Za-z0-9]{20,}/

function fail(scope, message) {
  console.error(`[FAIL][${scope}] ${message}`)
  console.error('[FAIL] gate failed')
  process.exit(1)
}

function pass(message) {
  console.log(`[PASS] ${message}`)
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const full = path.join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) walk(full, out)
    else if (stat.isFile()) out.push(full)
  }
  return out
}

// ---------------------------------------------------------------- a) secret-scan
function scanSecrets() {
  const targets = []

  for (const dir of ['src', 'functions', 'public']) {
    const full = path.join(ROOT, dir)
    try {
      if (statSync(full).isDirectory()) targets.push(...walk(full))
    } catch {
      // 目录不存在则跳过
    }
  }

  // 根目录 *.md
  for (const name of readdirSync(ROOT)) {
    if (!name.endsWith('.md')) continue
    const full = path.join(ROOT, name)
    if (statSync(full).isFile()) targets.push(full)
  }

  const hits = []
  for (const file of targets) {
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      if (SECRET_RE.test(lines[i])) {
        hits.push(`${path.relative(ROOT, file).replace(/\\/g, '/')}:${i + 1}`)
      }
    }
  }

  if (hits.length) {
    for (const hit of hits) console.error(`[FAIL][secret-scan] ${hit}`)
    console.error('[FAIL] gate failed')
    process.exit(1)
  }

  pass('secret-scan 0 hit')
}

// ---------------------------------------------------------------- b) 依赖白名单
function checkDeps() {
  const pkgPath = path.join(ROOT, 'package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const all = {
    ...(pkg.dependencies || {}),
    ...(pkg.devDependencies || {})
  }

  const extra = Object.keys(all).filter(name => !ALLOWED_DEPS.has(name))
  if (extra.length) {
    for (const name of extra) console.error(`[FAIL][deps] 新增依赖: ${name}`)
    console.error('[FAIL] gate failed')
    process.exit(1)
  }

  pass(`deps ok (${Object.keys(all).length} 个白名单依赖)`)
}

// ---------------------------------------------------------------- c) build
function runBuild() {
  const result = spawnSync('npm run build', {
    cwd: ROOT,
    stdio: 'inherit',
    shell: true
  })

  if (result.status !== 0) {
    fail('build', 'npm run build 失败')
  }
  pass('build ok')
}

// ---------------------------------------------------------------- d) 契约测试
function findPython() {
  const candidates = process.platform === 'win32'
    ? ['python', 'py', 'python3']
    : ['python3', 'python']

  for (const cmd of candidates) {
    const result = spawnSync(cmd, ['--version'], { encoding: 'utf8' })
    const version = `${result.stdout || ''}${result.stderr || ''}`
    if (result.status === 0 && /Python 3/.test(version)) return cmd
  }
  return null
}

function runContract() {
  const python = findPython()
  if (!python) {
    fail('contract', '未找到可用的 Python 3 解释器')
  }

  console.log(`[INFO] 使用 ${python} 运行 test_contract.py`)
  const result = spawnSync(python, ['test_contract.py'], {
    cwd: ROOT,
    stdio: 'inherit'
  })

  if (result.status !== 0) {
    fail('contract', 'test_contract.py 未通过')
  }
  pass('contract PASS')
}

// ---------------------------------------------------------------- main
scanSecrets()
checkDeps()
runBuild()
runContract()
console.log('[PASS] gate passed')
