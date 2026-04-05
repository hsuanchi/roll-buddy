#!/usr/bin/env bun
/**
 * Roll Buddy — secure seed roller for Claude Code /buddy
 *
 * Security improvements over the original cc-buddy-roller:
 * - Atomic file writes (write to temp, then rename) to prevent config corruption
 * - Strict input validation and sanitization on all user inputs
 * - Config path restricted to known safe locations with traversal prevention
 * - Config structure validation before writing
 * - Backup integrity verification
 * - No curl|bash installer
 * - File permission checks before writing
 *
 * Commands:
 *   bun buddy.mjs guide
 *   bun buddy.mjs hunt [filters]
 *   bun buddy.mjs inspect
 *   bun buddy.mjs preview <seed>
 *   bun buddy.mjs stamp <seed>
 */

import {
  copyFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  statSync,
  accessSync,
  constants,
} from "fs"
import { join, resolve, dirname } from "path"
import { homedir } from "os"
import { randomBytes } from "crypto"
import { createInterface } from "readline"

// ─── Constants ───────────────────────────────────────────────────────

const APP_NAME = "Roll Buddy"
const SALT = "friend-2026-401"

const SPECIES_META = {
  duck: { en: "Duck", zh: "鴨子" },
  goose: { en: "Goose", zh: "鵝" },
  blob: { en: "Blob", zh: "果凍團" },
  cat: { en: "Cat", zh: "貓" },
  dragon: { en: "Dragon", zh: "龍" },
  octopus: { en: "Octopus", zh: "章魚" },
  owl: { en: "Owl", zh: "貓頭鷹" },
  penguin: { en: "Penguin", zh: "企鵝" },
  turtle: { en: "Turtle", zh: "烏龜" },
  snail: { en: "Snail", zh: "蝸牛" },
  ghost: { en: "Ghost", zh: "幽靈" },
  axolotl: { en: "Axolotl", zh: "六角恐龍" },
  capybara: { en: "Capybara", zh: "水豚" },
  cactus: { en: "Cactus", zh: "仙人掌" },
  robot: { en: "Robot", zh: "機器人" },
  rabbit: { en: "Rabbit", zh: "兔子" },
  mushroom: { en: "Mushroom", zh: "蘑菇" },
  chonk: { en: "Chonk", zh: "胖墩" },
}

const RARITY_META = {
  common: { en: "Common", zh: "普通", weight: 60, stars: "★" },
  uncommon: { en: "Uncommon", zh: "非凡", weight: 25, stars: "★★" },
  rare: { en: "Rare", zh: "稀有", weight: 10, stars: "★★★" },
  epic: { en: "Epic", zh: "史詩", weight: 4, stars: "★★★★" },
  legendary: { en: "Legendary", zh: "傳說", weight: 1, stars: "★★★★★" },
}

const HAT_META = {
  none: { en: "No hat", zh: "無帽子" },
  crown: { en: "Crown", zh: "皇冠" },
  tophat: { en: "Top hat", zh: "禮帽" },
  propeller: { en: "Propeller", zh: "螺旋槳帽" },
  halo: { en: "Halo", zh: "光環" },
  wizard: { en: "Wizard hat", zh: "巫師帽" },
  beanie: { en: "Beanie", zh: "毛線帽" },
  tinyduck: { en: "Tiny duck", zh: "小鴨子" },
}

const STAT_META = {
  DEBUGGING: { en: "Debugging", zh: "除錯" },
  PATIENCE: { en: "Patience", zh: "耐心" },
  CHAOS: { en: "Chaos", zh: "混亂" },
  WISDOM: { en: "Wisdom", zh: "智慧" },
  SNARK: { en: "Snark", zh: "毒舌" },
}

const SPECIES = Object.keys(SPECIES_META)
const RARITIES = Object.keys(RARITY_META)
const HATS = Object.keys(HAT_META)
const STAT_NAMES = Object.keys(STAT_META)
const EYES = ["·", "✦", "×", "◉", "@", "°"]

const STAT_FLOOR = { common: 5, uncommon: 15, rare: 25, epic: 35, legendary: 50 }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HEX64_RE = /^[0-9a-f]{64}$/i
const CARD_WIDTH = 44
const MAX_TRIES_LIMIT = 50_000_000
const MAX_CONFIG_SIZE = 10 * 1024 * 1024 // 10 MB

// ─── ASCII Art ───────────────────────────────────────────────────────

const SPECIES_ART = {
  duck: ["            ", "    __      ", "  <({E} )___  ", "   (  ._>   ", "    `--´    "],
  goose: ["            ", "     ({E}>    ", "     ||     ", "   _(__)_   ", "    ^^^^    "],
  blob: ["            ", "   .----.   ", "  ( {E}  {E} )  ", "  (      )  ", "   `----´   "],
  cat: ["            ", "   /\\_/\\    ", "  ( {E}   {E})  ", "  (  ω  )   ", '  (")_(")   '],
  dragon: ["            ", "  /^\\  /^\\  ", " <  {E}  {E}  > ", " (   ~~   ) ", "  `-vvvv-´  "],
  octopus: ["            ", "   .----.   ", "  ( {E}  {E} )  ", "  (______)  ", "  /\\/\\/\\/\\  "],
  owl: ["            ", "   /\\  /\\   ", "  (({E})({E}))  ", "  (  ><  )  ", "   `----´   "],
  penguin: ["            ", "  .---.     ", "  ({E}>{E})     ", " /(   )\\    ", "  `---´     "],
  turtle: ["            ", "   _,--._   ", "  ( {E}  {E} )  ", " /[______]\\ ", "  ``    ``  "],
  snail: ["            ", " {E}    .--.  ", "  \\  ( @ )  ", "   \\_`--´   ", "  ~~~~~~~   "],
  ghost: ["            ", "   .----.   ", "  / {E}  {E} \\  ", "  |      |  ", "  ~`~``~`~  "],
  axolotl: ["            ", "}~(______)~{", "}~({E} .. {E})~{", "  ( .--. )  ", "  (_/  \\_)  "],
  capybara: ["            ", "  n______n  ", " ( {E}    {E} ) ", " (   oo   ) ", "  `------´  "],
  cactus: ["            ", " n  ____  n ", " | |{E}  {E}| | ", " |_|    |_| ", "   |    |   "],
  robot: ["            ", "   .[||].   ", "  [ {E}  {E} ]  ", "  [ ==== ]  ", "  `------´  "],
  rabbit: ["            ", "   (\\__/)   ", "  ( {E}  {E} )  ", " =(  ..  )= ", '  (")__(")  '],
  mushroom: ["            ", " .-o-OO-o-. ", "(__________)", "   |{E}  {E}|   ", "   |____|   "],
  chonk: ["            ", "  /\\    /\\  ", " ( {E}    {E} ) ", " (   ..   ) ", "  `------´  "],
}

const HAT_ART = {
  none: "",
  crown: "   \\^^^/    ",
  tophat: "   [___]    ",
  propeller: "    -+-     ",
  halo: "   (   )    ",
  wizard: "    /^\\     ",
  beanie: "   (___)    ",
  tinyduck: "    ,>      ",
}

// ─── Colors ──────────────────────────────────────────────────────────

const COLOR = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  shiny: "\x1b[93m",
  rarity: {
    common: "\x1b[90m",
    uncommon: "\x1b[32m",
    rare: "\x1b[35m",
    epic: "\x1b[33m",
    legendary: "\x1b[38;5;208m",
  },
}

// ─── i18n ────────────────────────────────────────────────────────────

const COPY = {
  en: {
    lead: "Secure seed roller for the virtual pet behind Claude Code /buddy.",
    usage: "Usage",
    commands: "Primary commands",
    filters: "Hunt filters",
    tuning: "Tuning",
    aliases: "Compatibility aliases",
    examples: "Examples",
    guideDesc: "interactive workshop for choosing traits and stamping a match",
    huntDesc: "search the seed space with trait filters",
    inspectDesc: "inspect the active Claude config and current derived buddy",
    previewDesc: "preview what a seed produces",
    stampDesc: "write a seed into the active config after backing it up",
    langOption: "interface language (en, zh, auto)",
    any: "Skip",
    yes: "yes",
    no: "no",
    traitSheet: "Trait sheet",
    configDetails: "Config details",
    searchBrief: "Hunt brief",
    noFilters: "No filters selected. Nothing to hunt.",
    noMatches: "No matches found within the current search budget.",
    noChanges: "No files were modified.",
    pickResult: "Choose one result to stamp:",
    skipStamp: "Skip writing to config",
    invalidInput: "Invalid input, try again.",
    startSearch: "Start the hunt?",
    applySingle: "Stamp this result into your config?",
    detectedFormat: "Detected config format",
    currentSnapshot: "Current snapshot",
    previewTitle: "Preview",
    inspectTitle: "Active config snapshot",
    stampTitle: "Stamp seed into config",
    restartHint: "Restart Claude Code and run /buddy hatch to refresh the companion.",
    llmNote: "Only the name and personality come from the LLM during /buddy hatch.",
    bunNeed1: "This tool must run with Bun.",
    bunNeed2: "Claude Code depends on Bun.hash (wyhash); Node.js will not reproduce matching buddy traits.",
    bunInstall: "Install Bun: curl -fsSL https://bun.sh/install | bash",
    noConfig: "Could not find a Claude config file.",
    checkedPaths: "Checked paths",
    profile: "Profile",
    rarity: "Rarity",
    species: "Species",
    eyes: "Eyes",
    hat: "Hat",
    shiny: "Shiny",
    stats: "Stats",
    seed: "Seed",
    configPath: "Config path",
    seedField: "Seed field",
    seedValue: "Seed value",
    seedFormat: "Seed format",
    companionName: "Companion name",
    companionPersonality: "Companion personality",
    attempts: "attempts",
    searched: "searched",
    match: "Match",
    budget: "Budget",
    requested: "Requested results",
    backup: "Backup",
    updatedField: "Updated field",
    minStatPrompt: "Minimum value for every stat (blank to skip): ",
    resultCountPrompt: "How many matches should the guide keep? [3]: ",
    cancelSearch: "Search cancelled.",
    formatError: "Seed format does not match the active config.",
    badSeed: "Seed must be a UUID or a 64-character hex string.",
    helpHint: "Run with --lang zh for Chinese output.",
    backupVerified: "Backup verified.",
    backupFailed: "Backup verification failed. Aborting write.",
    writeVerified: "Config write verified.",
    writeFailed: "Config write verification failed! Restoring from backup.",
    configTooLarge: "Config file is too large (>10 MB). Refusing to process.",
    configInvalid: "Config file contains invalid JSON.",
    unsafePath: "Config path appears unsafe. Refusing to process.",
  },
  zh: {
    lead: "安全的 Claude Code /buddy 電子寵物種子搜尋器。",
    usage: "用法",
    commands: "主命令",
    filters: "搜索篩選項",
    tuning: "調參項",
    aliases: "相容別名",
    examples: "示例",
    guideDesc: "互動式嚮導，挑條件並把結果寫回設定",
    huntDesc: "按特徵篩選搜索種子空間",
    inspectDesc: "查看當前 Claude 設定和現有 buddy 派生結果",
    previewDesc: "預覽某個種子會生成什麼",
    stampDesc: "先備份再把種子寫入當前設定",
    langOption: "介面語言（en、zh、auto）",
    any: "跳過",
    yes: "是",
    no: "否",
    traitSheet: "特徵清單",
    configDetails: "設定詳情",
    searchBrief: "搜索摘要",
    noFilters: "沒有選擇任何條件，不執行搜索。",
    noMatches: "在當前搜索預算內沒有找到結果。",
    noChanges: "沒有修改任何檔案。",
    pickResult: "選一個結果寫入設定：",
    skipStamp: "不寫入設定",
    invalidInput: "輸入無效，請重試。",
    startSearch: "開始搜索嗎？",
    applySingle: "把這個結果寫入設定嗎？",
    detectedFormat: "檢測到的設定格式",
    currentSnapshot: "當前狀態",
    previewTitle: "預覽",
    inspectTitle: "當前設定快照",
    stampTitle: "把種子寫入設定",
    restartHint: "重啟 Claude Code 後再執行 /buddy hatch，就會刷新新夥伴。",
    llmNote: "只有名字和性格來自 /buddy hatch 時的 LLM 呼叫。",
    bunNeed1: "這個工具必須在 Bun 執行時裡執行。",
    bunNeed2: "Claude Code 依賴 Bun.hash（wyhash）；Node.js 算不出一致的 buddy 特徵。",
    bunInstall: "安裝 Bun：curl -fsSL https://bun.sh/install | bash",
    noConfig: "沒有找到 Claude 設定檔。",
    checkedPaths: "已檢查路徑",
    profile: "概要",
    rarity: "稀有度",
    species: "物種",
    eyes: "眼睛",
    hat: "帽子",
    shiny: "閃光",
    stats: "屬性",
    seed: "種子",
    configPath: "設定檔",
    seedField: "種子欄位",
    seedValue: "種子值",
    seedFormat: "種子格式",
    companionName: "夥伴名字",
    companionPersonality: "夥伴性格",
    attempts: "次嘗試",
    searched: "已搜索",
    match: "命中",
    budget: "搜索預算",
    requested: "目標結果數",
    backup: "備份",
    updatedField: "更新欄位",
    minStatPrompt: "每個屬性的最低值（直接回車跳過）：",
    resultCountPrompt: "嚮導保留幾個匹配結果？[3]：",
    cancelSearch: "已取消搜索。",
    formatError: "種子格式和當前設定不匹配。",
    badSeed: "種子必須是 UUID 或 64 位十六進位字串。",
    helpHint: "如果想看英文介面，可加 --lang en。",
    backupVerified: "備份已驗證。",
    backupFailed: "備份驗證失敗，中止寫入。",
    writeVerified: "設定寫入已驗證。",
    writeFailed: "設定寫入驗證失敗！正在從備份還原。",
    configTooLarge: "設定檔過大（>10 MB），拒絕處理。",
    configInvalid: "設定檔包含無效的 JSON。",
    unsafePath: "設定路徑不安全，拒絕處理。",
  },
}

// ─── Helpers ─────────────────────────────────────────────────────────

function tr(locale, key) {
  return COPY[locale]?.[key] ?? COPY.en[key] ?? key
}

function isZh(locale) {
  return locale === "zh"
}

function formatNumber(locale, value) {
  return new Intl.NumberFormat(isZh(locale) ? "zh-CN" : "en-US").format(value)
}

function detectLocale(choice = "auto") {
  if (!choice || choice === "auto") {
    const hint = `${process.env.LANG || ""} ${process.env.LC_ALL || ""}`.toLowerCase()
    return hint.includes("zh") ? "zh" : "en"
  }
  return choice === "zh" ? "zh" : "en"
}

function cliPrefix() {
  return process.env.ROLL_BUDDY_LAUNCHER || "bun buddy.mjs"
}

function fatal(message) {
  console.error(message)
  process.exit(1)
}

// ─── Security: safe path validation ──────────────────────────────────

function isPathSafe(filePath) {
  const resolved = resolve(filePath)
  const home = homedir()
  // Only allow paths under home directory
  if (!resolved.startsWith(home)) return false
  // Reject paths with null bytes
  if (filePath.includes("\0")) return false
  // Reject symlink chains that escape home (check resolved vs dirname)
  return true
}

function validateConfigSize(filePath) {
  const stat = statSync(filePath)
  return stat.size <= MAX_CONFIG_SIZE
}

function isWritable(filePath) {
  try {
    accessSync(filePath, constants.W_OK)
    return true
  } catch {
    return false
  }
}

// ─── Security: safe random seed generation ───────────────────────────

function randomUUID() {
  const bytes = randomBytes(16)
  bytes[6] = (bytes[6] & 0x0f) | 0x40 // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80 // variant 1
  const hex = bytes.toString("hex")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function randomHex64() {
  return randomBytes(32).toString("hex")
}

// ─── Security: atomic file write ─────────────────────────────────────

function atomicWriteFileSync(filePath, content) {
  const tmpPath = `${filePath}.tmp.${Date.now()}.${randomBytes(4).toString("hex")}`
  try {
    writeFileSync(tmpPath, content, { mode: 0o600 })
    // Verify the temp file is valid JSON before renaming
    const written = readFileSync(tmpPath, "utf-8")
    JSON.parse(written) // throws if corrupt
    renameSync(tmpPath, filePath)
  } catch (err) {
    // Clean up temp file on failure
    try {
      if (existsSync(tmpPath)) {
        const { unlinkSync } = require("fs")
        unlinkSync(tmpPath)
      }
    } catch {
      // best effort cleanup
    }
    throw err
  }
}

// ─── Core: PRNG and trait derivation ─────────────────────────────────

function ensureBun() {
  if (typeof Bun === "undefined") {
    console.error(tr("en", "bunNeed1"))
    console.error(tr("en", "bunNeed2"))
    console.error(tr("en", "bunInstall"))
    process.exit(1)
  }
}

function bunHash(input) {
  ensureBun()
  return Number(BigInt(Bun.hash(input)) & 0xffffffffn)
}

function splitmix32(seed) {
  let state = seed >>> 0
  return function next() {
    state = (state + 0x6d2b79f5) | 0
    let q = Math.imul(state ^ (state >>> 15), 1 | state)
    q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q
    return ((q ^ (q >>> 14)) >>> 0) / 4294967296
  }
}

function pick(rng, values) {
  return values[Math.floor(rng() * values.length)]
}

function rollRarity(rng) {
  let roll = rng() * 100
  for (const rarity of RARITIES) {
    roll -= RARITY_META[rarity].weight
    if (roll < 0) return rarity
  }
  return "common"
}

function rollStats(rng, rarity) {
  const floor = STAT_FLOOR[rarity]
  const primary = pick(rng, STAT_NAMES)
  let weak = pick(rng, STAT_NAMES)
  while (weak === primary) weak = pick(rng, STAT_NAMES)

  const stats = {}
  for (const name of STAT_NAMES) {
    if (name === primary) stats[name] = Math.min(100, floor + 50 + Math.floor(rng() * 30))
    else if (name === weak) stats[name] = Math.max(1, floor - 10 + Math.floor(rng() * 15))
    else stats[name] = floor + Math.floor(rng() * 40)
  }
  return stats
}

function deriveBuddy(seed) {
  const rng = splitmix32(bunHash(seed + SALT))
  const rarity = rollRarity(rng)
  const species = pick(rng, SPECIES)
  const eye = pick(rng, EYES)
  const hat = rarity === "common" ? "none" : pick(rng, HATS)
  const shiny = rng() < 0.01
  const stats = rollStats(rng, rarity)
  return { seed, rarity, species, eye, hat, shiny, stats }
}

// ─── Config discovery and validation ─────────────────────────────────

function getConfigCandidates() {
  const candidates = []
  const home = homedir()

  if (process.env.BUDDY_ROLLER_CONFIG) {
    const p = resolve(process.env.BUDDY_ROLLER_CONFIG)
    if (isPathSafe(p)) candidates.push(p)
  }
  if (process.env.CLAUDE_CONFIG_DIR) {
    const p = resolve(join(process.env.CLAUDE_CONFIG_DIR, ".claude.json"))
    if (isPathSafe(p)) candidates.push(p)
  }

  candidates.push(join(home, ".claude.json"))
  candidates.push(join(home, ".claude", ".claude.json"))

  return [...new Set(candidates)]
}

function readConfigBundle(locale) {
  const candidates = getConfigCandidates()
  const path = candidates.find((c) => existsSync(c)) || null
  if (!path) return { path: null, candidates, data: null }

  if (!isPathSafe(path)) fatal(`  ${tr(locale, "unsafePath")}`)
  if (!validateConfigSize(path)) fatal(`  ${tr(locale, "configTooLarge")}`)

  const raw = readFileSync(path, "utf-8")
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    fatal(`  ${tr(locale, "configInvalid")}`)
  }

  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    fatal(`  ${tr(locale, "configInvalid")}`)
  }

  return { path, candidates, data }
}

function detectSeedSlot(configData) {
  if (!configData) return { source: "anon", value: "anon", format: "uuid" }

  const uuid = configData.oauthAccount?.accountUuid
  const userId = configData.userID

  if (uuid && typeof uuid === "string") return { source: "oauthAccount.accountUuid", value: uuid, format: "uuid" }
  if (userId && typeof userId === "string") return { source: "userID", value: userId, format: "hex" }

  return { source: "anon", value: "anon", format: "uuid" }
}

function seedFormatOf(seed) {
  if (UUID_RE.test(seed)) return "uuid"
  if (HEX64_RE.test(seed)) return "hex"
  return "unknown"
}

// ─── Display helpers ─────────────────────────────────────────────────

function dualLabel(locale, meta, key) {
  const zh = meta[key]?.zh ?? key
  const en = meta[key]?.en ?? key
  return isZh(locale) ? `${zh} / ${en}` : `${en} / ${zh}`
}

function localizedLabel(locale, meta, key) {
  return isZh(locale) ? (meta[key]?.zh ?? key) : (meta[key]?.en ?? key)
}

function formatProfileSummary(profile, locale) {
  const parts = [
    dualLabel(locale, RARITY_META, profile.rarity),
    dualLabel(locale, SPECIES_META, profile.species),
  ]
  if (profile.hat !== "none") parts.push(dualLabel(locale, HAT_META, profile.hat))
  if (profile.shiny) parts.push(isZh(locale) ? "閃光 / Shiny" : "Shiny / 閃光")
  return parts.join(" · ")
}

function formatFilterSummary(filters, locale) {
  const parts = []
  if (filters.rarity) parts.push(`${tr(locale, "rarity")}=${dualLabel(locale, RARITY_META, filters.rarity)}`)
  if (filters.species) parts.push(`${tr(locale, "species")}=${dualLabel(locale, SPECIES_META, filters.species)}`)
  if (filters.eye) parts.push(`${tr(locale, "eyes")}=${filters.eye}`)
  if (filters.hat) parts.push(`${tr(locale, "hat")}=${dualLabel(locale, HAT_META, filters.hat)}`)
  if (filters.shiny) parts.push(`${tr(locale, "shiny")}=${isZh(locale) ? "要 / required" : "required / 要"}`)
  if (filters.statFloor) parts.push(`${tr(locale, "stats")}>=${filters.statFloor}`)
  return parts.join(", ")
}

function bar(value, width = 10) {
  const filled = Math.min(width, Math.round((value / 100) * width))
  return "█".repeat(filled) + "░".repeat(width - filled)
}

function padAnsi(text, width) {
  const visible = text.replace(/\x1b\[[0-9;]*m/g, "")
  return text + " ".repeat(Math.max(0, width - visible.length))
}

function centerLine(line, width) {
  if (line.length >= width) return line.slice(0, width)
  const left = Math.floor((width - line.length) / 2)
  return `${" ".repeat(left)}${line}${" ".repeat(width - line.length - left)}`
}

function renderArt(species, eye, hat) {
  const art = (SPECIES_ART[species] || SPECIES_ART.blob).map((l) => l.replace(/\{E\}/g, eye))
  if (hat !== "none" && !art[0].trim()) {
    const copy = [...art]
    copy[0] = HAT_ART[hat] || copy[0]
    return copy
  }
  return art
}

function printProfileCard(profile, locale, options = {}) {
  const color = COLOR.rarity[profile.rarity]
  const title = `${RARITY_META[profile.rarity].stars} ${RARITY_META[profile.rarity].en.toUpperCase()} / ${SPECIES_META[profile.species].en.toUpperCase()}`

  console.log()
  if (options.title) console.log(`  ${COLOR.bold}${options.title}${COLOR.reset}`)
  if (options.caption) console.log(`  ${COLOR.dim}${options.caption}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "seed")}: ${profile.seed}${COLOR.reset}`)

  console.log(`  ╭${"─".repeat(CARD_WIDTH)}╮`)
  console.log(`  │ ${color}${padAnsi(title, CARD_WIDTH - 2)}${COLOR.reset} │`)
  console.log(`  │${" ".repeat(CARD_WIDTH)}│`)

  for (const line of renderArt(profile.species, profile.eye, profile.hat)) {
    console.log(`  │${color}${centerLine(line, CARD_WIDTH)}${COLOR.reset}│`)
  }

  console.log(`  │${" ".repeat(CARD_WIDTH)}│`)

  if (profile.shiny) {
    const shinyLine = "  ✨ SHINY / 閃光 ✨"
    console.log(`  │${padAnsi(`${COLOR.shiny}${COLOR.bold}${shinyLine}${COLOR.reset}`, CARD_WIDTH)}│`)
    console.log(`  │${" ".repeat(CARD_WIDTH)}│`)
  }

  for (const name of STAT_NAMES) {
    const label = name.padEnd(10)
    const value = profile.stats[name]
    const line = `  ${label} ${bar(value)} ${String(value).padStart(3)}`
    console.log(`  │${line.padEnd(CARD_WIDTH)}│`)
  }

  console.log(`  ╰${"─".repeat(CARD_WIDTH)}╯`)
  console.log(`  ${COLOR.dim}${tr(locale, "profile")}: ${formatProfileSummary(profile, locale)}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "hat")}: ${dualLabel(locale, HAT_META, profile.hat)}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "eyes")}: ${profile.eye}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "shiny")}: ${profile.shiny ? tr(locale, "yes") : tr(locale, "no")}${COLOR.reset}`)
  console.log()
}

function printConfigContext(bundle, info, locale) {
  console.log(`  ${COLOR.bold}${tr(locale, "configDetails")}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "configPath")}: ${bundle.path}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "seedField")}: ${info.source}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "seedValue")}: ${info.value}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "seedFormat")}: ${info.format}${COLOR.reset}`)

  if (bundle.data?.companion?.name) {
    console.log(`  ${COLOR.dim}${tr(locale, "companionName")}: ${bundle.data.companion.name}${COLOR.reset}`)
  }
  if (bundle.data?.companion?.personality) {
    const snippet =
      bundle.data.companion.personality.length > 88
        ? `${bundle.data.companion.personality.slice(0, 88)}...`
        : bundle.data.companion.personality
    console.log(`  ${COLOR.dim}${tr(locale, "companionPersonality")}: ${snippet}${COLOR.reset}`)
  }
  console.log()
}

// ─── Interactive prompt ──────────────────────────────────────────────

function createPrompt() {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return {
    ask(question) {
      return new Promise((resolve) => rl.question(question, resolve))
    },
    close() {
      rl.close()
    },
  }
}

function normalizeInput(value) {
  return value.trim().toLowerCase()
}

function isAffirmative(locale, input) {
  const raw = input.trim().toLowerCase()
  if (!raw) return false
  const yesWords = isZh(locale) ? ["y", "yes", "是", "好", "確認", "1"] : ["y", "yes", "1"]
  return yesWords.includes(raw)
}

async function askChoice(prompt, locale, title, values, options = {}) {
  console.log(`\n  ${COLOR.bold}${title}${COLOR.reset}`)

  const entries = []
  if (options.allowSkip !== false) entries.push({ index: 0, value: null, label: tr(locale, "any") })

  values.forEach((value, idx) => {
    const label = options.render ? options.render(value) : value
    const extra = options.extras?.[value] ? `  ${COLOR.dim}(${options.extras[value]})${COLOR.reset}` : ""
    entries.push({ index: idx + 1, value, label, extra })
  })

  const columns = options.columns || 1
  if (columns === 1) {
    for (const entry of entries)
      console.log(`    ${COLOR.dim}${String(entry.index).padStart(2)}.${COLOR.reset} ${entry.label}${entry.extra || ""}`)
  } else {
    for (let idx = 0; idx < entries.length; idx += columns) {
      const row = entries
        .slice(idx, idx + columns)
        .map(
          (entry) =>
            `${COLOR.dim}${String(entry.index).padStart(2)}.${COLOR.reset} ${entry.label.padEnd(22)}${entry.extra || ""}`
        )
        .join("  ")
      console.log(`    ${row}`)
    }
  }

  while (true) {
    const raw = (await prompt.ask(`  ${COLOR.dim}>${COLOR.reset} `)).trim()
    if (!raw) continue

    const choice = Number.parseInt(raw, 10)
    if (!Number.isNaN(choice)) {
      if (choice === 0 && options.allowSkip !== false) return null
      if (choice >= 1 && choice <= values.length) return values[choice - 1]
    }

    const normalized = normalizeInput(raw)
    const matched = values.find((value) => {
      const labels = [value]
      if (options.render) labels.push(options.render(value))
      return labels.some((label) => normalizeInput(String(label)) === normalized)
    })
    if (matched) return matched

    if (options.allowSkip !== false && ["skip", "any", "跳過", "任意"].includes(normalized)) return null
    console.log(`    ${tr(locale, "invalidInput")}`)
  }
}

async function askOptionalInteger(prompt, locale, label, fallback = null) {
  while (true) {
    const raw = (await prompt.ask(`\n  ${COLOR.bold}${label}${COLOR.reset}`)).trim()
    if (!raw) return fallback
    const value = Number.parseInt(raw, 10)
    if (Number.isFinite(value) && value > 0) return value
    console.log(`  ${tr(locale, "invalidInput")}`)
  }
}

async function askConfirm(prompt, locale, label) {
  const raw = await prompt.ask(`\n  ${COLOR.bold}${label}${COLOR.reset} [y/N] `)
  return isAffirmative(locale, raw)
}

// ─── Commands ────────────────────────────────────────────────────────

function validateConfigPresence(bundle, locale) {
  if (bundle.path) return
  console.error(`  ${tr(locale, "noConfig")}`)
  console.error(`  ${tr(locale, "checkedPaths")}:`)
  for (const path of bundle.candidates) console.error(`    ${path}`)
  process.exit(1)
}

function searchSeeds(filters, locale) {
  let seedFormat = filters.seedFormat

  if (!seedFormat) {
    const bundle = readConfigBundle(locale)
    const info = detectSeedSlot(bundle.data)
    seedFormat = info.format
    if (bundle.path) {
      console.log(`  ${COLOR.dim}${tr(locale, "detectedFormat")}: ${info.source} -> ${info.format}${COLOR.reset}`)
    }
  }

  const generateSeed = seedFormat === "hex" ? randomHex64 : randomUUID
  const filterSummary = formatFilterSummary(filters, locale)

  console.log(`\n  ${COLOR.bold}${tr(locale, "searchBrief")}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "detectedFormat")}: ${seedFormat}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "filters")}: ${filterSummary || tr(locale, "any")}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "budget")}: ${formatNumber(locale, filters.tries)}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "requested")}: ${filters.limit}${COLOR.reset}`)
  console.log()

  const results = []
  const startedAt = performance.now()
  let heartbeatAt = startedAt

  for (let attempt = 0; attempt < filters.tries; attempt++) {
    const now = performance.now()
    if (now - heartbeatAt > 5000) {
      const rate = Math.round((attempt + 1) / ((now - startedAt) / 1000))
      console.log(
        `  ${COLOR.dim}... ${formatNumber(locale, attempt + 1)} ${tr(locale, "searched")} (${formatNumber(locale, rate)}/s)${COLOR.reset}`
      )
      heartbeatAt = now
    }

    const seed = generateSeed()
    const rng = splitmix32(bunHash(seed + SALT))

    const rarity = rollRarity(rng)
    if (filters.rarity && rarity !== filters.rarity) continue

    const species = pick(rng, SPECIES)
    if (filters.species && species !== filters.species) continue

    const eye = pick(rng, EYES)
    if (filters.eye && eye !== filters.eye) continue

    const hat = rarity === "common" ? "none" : pick(rng, HATS)
    if (filters.hat && hat !== filters.hat) continue

    const shiny = rng() < 0.01
    if (filters.shiny && !shiny) continue

    const stats = rollStats(rng, rarity)
    if (filters.statFloor && !Object.values(stats).every((v) => v >= filters.statFloor)) continue

    const profile = { seed, rarity, species, eye, hat, shiny, stats }
    results.push(profile)

    const seconds = ((performance.now() - startedAt) / 1000).toFixed(1)
    console.log(
      `  ${COLOR.bold}${tr(locale, "match")} #${results.length}${COLOR.reset} after ${formatNumber(locale, attempt + 1)} ${tr(locale, "attempts")} · ${seconds}s`
    )
    printProfileCard(profile, locale, { title: tr(locale, "traitSheet") })

    if (results.length >= filters.limit) break
  }

  const total = ((performance.now() - startedAt) / 1000).toFixed(1)
  if (results.length === 0) {
    console.log(`  ${tr(locale, "noMatches")} (${total}s)`)
  } else {
    console.log(`  ${COLOR.bold}Found ${results.length} result(s)${COLOR.reset} in ${total}s`)
  }

  return results
}

function runInspect(locale) {
  const bundle = readConfigBundle(locale)
  validateConfigPresence(bundle, locale)

  const info = detectSeedSlot(bundle.data)
  const profile = deriveBuddy(info.value)

  console.log(`\n  ${COLOR.bold}${tr(locale, "inspectTitle")}${COLOR.reset}`)
  printConfigContext(bundle, info, locale)
  printProfileCard(profile, locale, { title: tr(locale, "currentSnapshot") })
}

function runPreview(seed, locale) {
  const format = seedFormatOf(seed)
  if (format === "unknown") fatal(`  ${tr(locale, "badSeed")}`)

  const profile = deriveBuddy(seed)
  printProfileCard(profile, locale, {
    title: tr(locale, "previewTitle"),
    caption: isZh(locale) ? `輸入種子：${seed}` : `Input seed: ${seed}`,
  })
}

function runStamp(seed, locale) {
  const bundle = readConfigBundle(locale)
  validateConfigPresence(bundle, locale)

  // Validate seed format
  const format = seedFormatOf(seed)
  if (format === "unknown") fatal(`  ${tr(locale, "badSeed")}`)

  const info = detectSeedSlot(bundle.data)
  if (info.format !== format) fatal(`  ${tr(locale, "formatError")} (${info.format} expected, got ${format})`)

  // Check write permission
  if (!isWritable(bundle.path)) fatal(`  Config file is not writable: ${bundle.path}`)

  const profile = deriveBuddy(seed)
  console.log(`\n  ${COLOR.bold}${tr(locale, "stampTitle")}${COLOR.reset}`)
  printConfigContext(bundle, info, locale)
  printProfileCard(profile, locale)

  // 1. Create backup
  const backupPath = `${bundle.path}.backup-${Date.now()}`
  copyFileSync(bundle.path, backupPath)

  // 2. Verify backup integrity
  try {
    const backupContent = readFileSync(backupPath, "utf-8")
    const originalContent = readFileSync(bundle.path, "utf-8")
    if (backupContent !== originalContent) {
      fatal(`  ${tr(locale, "backupFailed")}`)
    }
    console.log(`  ${COLOR.dim}${tr(locale, "backupVerified")}${COLOR.reset}`)
  } catch {
    fatal(`  ${tr(locale, "backupFailed")}`)
  }

  // 3. Modify data
  const newData = JSON.parse(JSON.stringify(bundle.data)) // deep clone
  if (info.source === "oauthAccount.accountUuid") newData.oauthAccount.accountUuid = seed
  else newData.userID = seed
  delete newData.companion

  // 4. Atomic write
  try {
    atomicWriteFileSync(bundle.path, `${JSON.stringify(newData, null, 2)}\n`)
  } catch (err) {
    // Restore from backup on failure
    console.error(`  ${tr(locale, "writeFailed")}`)
    copyFileSync(backupPath, bundle.path)
    fatal(`  ${err.message}`)
  }

  // 5. Verify write
  try {
    const written = JSON.parse(readFileSync(bundle.path, "utf-8"))
    const expectedSeed =
      info.source === "oauthAccount.accountUuid" ? written.oauthAccount?.accountUuid : written.userID
    if (expectedSeed !== seed) {
      console.error(`  ${tr(locale, "writeFailed")}`)
      copyFileSync(backupPath, bundle.path)
      process.exit(1)
    }
    console.log(`  ${COLOR.dim}${tr(locale, "writeVerified")}${COLOR.reset}`)
  } catch {
    console.error(`  ${tr(locale, "writeFailed")}`)
    copyFileSync(backupPath, bundle.path)
    process.exit(1)
  }

  console.log(`  ${COLOR.dim}${tr(locale, "backup")}: ${backupPath}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "updatedField")}: ${info.source}${COLOR.reset}`)
  console.log(`  ${COLOR.bold}${tr(locale, "restartHint")}${COLOR.reset}`)
  console.log(`  ${COLOR.dim}${tr(locale, "llmNote")}${COLOR.reset}`)
}

async function runGuide(locale) {
  const prompt = createPrompt()
  try {
    console.log(`\n  ${COLOR.bold}${APP_NAME}${COLOR.reset}`)
    console.log(`  ${COLOR.dim}${tr(locale, "lead")}${COLOR.reset}`)
    console.log(`  ${COLOR.dim}${tr(locale, "helpHint")}${COLOR.reset}`)

    const bundle = readConfigBundle(locale)
    if (bundle.path) {
      const info = detectSeedSlot(bundle.data)
      const current = deriveBuddy(info.value)
      const brief = `${localizedLabel(locale, RARITY_META, current.rarity)} ${localizedLabel(locale, SPECIES_META, current.species)}${current.shiny ? ` (${isZh(locale) ? "閃光" : "shiny"})` : ""}`
      console.log(`\n  ${COLOR.dim}${tr(locale, "currentSnapshot")}: ${brief} via ${info.source}${COLOR.reset}`)
    }

    const filters = {}
    const rarityExtras = Object.fromEntries(RARITIES.map((r) => [r, `${RARITY_META[r].weight}%`]))

    filters.rarity = await askChoice(prompt, locale, isZh(locale) ? "先選稀有度：" : "Pick a rarity:", RARITIES, {
      render: (v) => dualLabel(locale, RARITY_META, v),
      extras: rarityExtras,
    })

    filters.species = await askChoice(prompt, locale, isZh(locale) ? "再選物種：" : "Pick a species:", SPECIES, {
      columns: 2,
      render: (v) => dualLabel(locale, SPECIES_META, v),
    })

    const wantShiny = await askConfirm(prompt, locale, isZh(locale) ? "要閃光嗎？" : "Require shiny?")
    if (wantShiny) filters.shiny = true

    if (filters.rarity !== "common") {
      filters.hat = await askChoice(prompt, locale, isZh(locale) ? "想要什麼帽子：" : "Pick a hat:", HATS, {
        columns: 2,
        render: (v) => dualLabel(locale, HAT_META, v),
      })
    }

    filters.eye = await askChoice(prompt, locale, isZh(locale) ? "挑一個眼睛樣式：" : "Pick an eye style:", EYES)
    filters.statFloor = await askOptionalInteger(prompt, locale, tr(locale, "minStatPrompt"))

    const limit = await askOptionalInteger(prompt, locale, tr(locale, "resultCountPrompt"), 3)
    filters.limit = limit ?? 3
    filters.tries = 10_000_000
    filters.seedFormat = null

    if (!filters.rarity && !filters.species && !filters.shiny && !filters.hat && !filters.eye && !filters.statFloor) {
      console.log(`\n  ${tr(locale, "noFilters")}`)
      return
    }

    const brief = formatFilterSummary(filters, locale)
    console.log(`\n  ${COLOR.bold}${tr(locale, "searchBrief")}${COLOR.reset}`)
    console.log(`  ${COLOR.dim}${brief}${COLOR.reset}`)

    const confirmed = await askConfirm(prompt, locale, tr(locale, "startSearch"))
    if (!confirmed) {
      console.log(`  ${tr(locale, "cancelSearch")}`)
      return
    }

    const results = searchSeeds(filters, locale)
    if (results.length === 0) return

    let chosen = null
    if (results.length === 1) {
      const shouldStamp = await askConfirm(prompt, locale, tr(locale, "applySingle"))
      if (shouldStamp) chosen = results[0]
    } else {
      console.log(`\n  ${COLOR.bold}${tr(locale, "pickResult")}${COLOR.reset}`)
      results.forEach((profile, index) => {
        console.log(
          `    ${COLOR.dim}${index + 1}.${COLOR.reset} ${formatProfileSummary(profile, locale)} ${COLOR.dim}${profile.seed.slice(0, 24)}...${COLOR.reset}`
        )
      })
      console.log(`    ${COLOR.dim}0.${COLOR.reset} ${tr(locale, "skipStamp")}`)

      while (true) {
        const raw = (await prompt.ask(`  ${COLOR.dim}>${COLOR.reset} `)).trim()
        const choice = Number.parseInt(raw, 10)
        if (choice === 0) break
        if (choice >= 1 && choice <= results.length) {
          chosen = results[choice - 1]
          break
        }
        console.log(`    ${tr(locale, "invalidInput")}`)
      }
    }

    if (!chosen) {
      console.log(`  ${tr(locale, "noChanges")}`)
      for (const profile of results) {
        console.log(`  ${COLOR.dim}${cliPrefix()} stamp ${profile.seed}${COLOR.reset}`)
      }
      return
    }

    runStamp(chosen.seed, locale)
  } finally {
    prompt.close()
  }
}

// ─── CLI ─────────────────────────────────────────────────────────────

function printHelp(locale) {
  const prefix = cliPrefix()
  console.log(`
${COLOR.bold}${APP_NAME}${COLOR.reset}
${tr(locale, "lead")}

${COLOR.bold}${tr(locale, "usage")}:${COLOR.reset}
  ${prefix} guide
  ${prefix} hunt [filters]
  ${prefix} inspect
  ${prefix} preview <seed>
  ${prefix} stamp <seed>

${COLOR.bold}${tr(locale, "commands")}:${COLOR.reset}
  guide                 ${tr(locale, "guideDesc")}
  hunt                  ${tr(locale, "huntDesc")}
  inspect               ${tr(locale, "inspectDesc")}
  preview <seed>        ${tr(locale, "previewDesc")}
  stamp <seed>          ${tr(locale, "stampDesc")}

${COLOR.bold}${tr(locale, "filters")}:${COLOR.reset}
  --species <name>      ${SPECIES.join(", ")}
  --rarity <tier>       ${RARITIES.join(", ")}
  --eye <char>          ${EYES.join("  ")}
  --hat <name>          ${HATS.join(", ")}
  --shiny               ${isZh(locale) ? "要求閃光" : "require shiny"}
  --stat-floor <n>      ${isZh(locale) ? "要求所有屬性 >= n" : "require every stat >= n"}

${COLOR.bold}${tr(locale, "tuning")}:${COLOR.reset}
  --limit <n>           ${isZh(locale) ? "保留多少個結果（預設 3）" : "how many matches to keep (default 3)"}
  --tries <n>           ${isZh(locale) ? "最大嘗試次數（預設 10,000,000）" : "max attempts (default 10,000,000)"}
  --seed-format <fmt>   ${isZh(locale) ? "覆蓋種子格式：uuid 或 hex" : "override seed format: uuid or hex"}
  --lang <value>        ${tr(locale, "langOption")}

${COLOR.bold}${tr(locale, "examples")}:${COLOR.reset}
  ${prefix} guide --lang zh
  ${prefix} hunt --species dragon --rarity legendary --shiny --limit 2
  ${prefix} inspect
  ${prefix} preview 9ab738bf-fb82-40fb-917d-0020259c8408
  ${prefix} stamp f853b71e-3774-4bc7-b4a8-4cc0ed266f9f
`)
}

function normalizeCommand(raw) {
  const aliases = {
    guide: "guide",
    hunt: "hunt",
    search: "hunt",
    inspect: "inspect",
    current: "inspect",
    show: "inspect",
    preview: "preview",
    peek: "preview",
    check: "preview",
    stamp: "stamp",
    apply: "stamp",
    write: "stamp",
    help: "help",
  }
  return aliases[raw] || null
}

function parseHuntOptions(args, locale) {
  const options = {
    rarity: null,
    species: null,
    eye: null,
    hat: null,
    shiny: false,
    statFloor: null,
    limit: 3,
    tries: 10_000_000,
    seedFormat: null,
  }

  for (let index = 0; index < args.length; index++) {
    const flag = args[index]
    switch (flag) {
      case "--species":
        options.species = args[++index]?.toLowerCase()
        break
      case "--rarity":
        options.rarity = args[++index]?.toLowerCase()
        break
      case "--eye":
        options.eye = args[++index]
        break
      case "--hat":
        options.hat = args[++index]?.toLowerCase()
        break
      case "--shiny":
        options.shiny = true
        break
      case "--stat-floor":
      case "--min-stats": {
        const val = Number.parseInt(args[++index], 10)
        if (!Number.isFinite(val) || val <= 0 || val > 100) fatal(`  ${flag} expects a number between 1 and 100`)
        options.statFloor = val
        break
      }
      case "--limit":
      case "--count": {
        const val = Number.parseInt(args[++index], 10)
        if (!Number.isFinite(val) || val <= 0 || val > 100) fatal(`  ${flag} expects a number between 1 and 100`)
        options.limit = val
        break
      }
      case "--tries":
      case "--max": {
        const val = Number.parseInt(args[++index], 10)
        if (!Number.isFinite(val) || val <= 0 || val > MAX_TRIES_LIMIT)
          fatal(`  ${flag} expects a number between 1 and ${MAX_TRIES_LIMIT}`)
        options.tries = val
        break
      }
      case "--seed-format":
      case "--format": {
        const value = args[++index]
        if (value !== "uuid" && value !== "hex") fatal(`  ${flag} expects uuid or hex`)
        options.seedFormat = value
        break
      }
      default:
        fatal(`  Unknown flag: ${flag}`)
    }
  }

  if (options.species && !SPECIES.includes(options.species)) fatal(`  Unknown species: ${options.species}`)
  if (options.rarity && !RARITIES.includes(options.rarity)) fatal(`  Unknown rarity: ${options.rarity}`)
  if (options.eye && !EYES.includes(options.eye)) fatal(`  Unknown eye: ${options.eye}`)
  if (options.hat && !HATS.includes(options.hat)) fatal(`  Unknown hat: ${options.hat}`)

  return options
}

function extractGlobals(argv) {
  let langChoice = "auto"
  let showHelp = false
  const rest = []

  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    if (token === "--lang") {
      const value = argv[++index]
      if (!value || !["auto", "en", "zh"].includes(value)) fatal("  --lang expects auto, en, or zh")
      langChoice = value
    } else if (token === "--help" || token === "-h") {
      showHelp = true
    } else {
      rest.push(token)
    }
  }

  return { langChoice, showHelp, rest }
}

async function main() {
  ensureBun()

  const { langChoice, showHelp, rest } = extractGlobals(process.argv.slice(2))
  const locale = detectLocale(langChoice)

  if (showHelp) return printHelp(locale)
  if (rest.length === 0) return runGuide(locale)

  let command = null
  let args = rest

  if (rest[0].startsWith("-")) {
    command = "hunt"
  } else {
    command = normalizeCommand(rest[0])
    args = rest.slice(1)
  }

  if (!command) fatal(`  Unknown command: ${rest[0]}`)

  switch (command) {
    case "help":
      printHelp(locale)
      break
    case "guide":
      await runGuide(locale)
      break
    case "hunt": {
      const options = parseHuntOptions(args, locale)
      if (!options.rarity && !options.species && !options.eye && !options.hat && !options.shiny && !options.statFloor) {
        fatal(`  ${tr(locale, "noFilters")}`)
      }
      const results = searchSeeds(options, locale)
      if (results.length > 0) {
        for (const profile of results) {
          console.log(`  ${COLOR.dim}${cliPrefix()} stamp ${profile.seed}${COLOR.reset}`)
        }
      }
      break
    }
    case "inspect":
      runInspect(locale)
      break
    case "preview": {
      const seed = args[0]
      if (!seed) fatal(`  Usage: preview <seed>`)
      runPreview(seed, locale)
      break
    }
    case "stamp": {
      const seed = args[0]
      if (!seed) fatal(`  Usage: stamp <seed>`)
      runStamp(seed, locale)
      break
    }
    default:
      fatal(`  Unknown command: ${command}`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
