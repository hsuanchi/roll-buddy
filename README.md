# Roll Buddy

Secure seed roller for the virtual pet behind Claude Code `/buddy`.

[English](#english) | [繁體中文](#繁體中文)

---

## English

Your Claude Code `/buddy` pet is determined by a seed. Don't like yours? **Roll a new one.**

### Security improvements

This is a security-hardened rewrite of [cc-buddy-roller](https://github.com/liuxiaopai-ai/cc-buddy-roller). Key improvements:

| Area | Original | Roll Buddy |
|---|---|---|
| Config writes | Direct `writeFileSync` | Atomic write (temp file + rename) |
| Backup | Copy only | Copy + integrity verification |
| Write verification | None | Read-back and validate after write |
| Failure recovery | None | Auto-restore from backup on failure |
| Random seed generation | `Math.random()` | `crypto.randomBytes()` (CSPRNG) |
| Path validation | None | Home-directory restriction, null-byte rejection |
| Config validation | None | Size limit (10 MB), JSON structure check |
| Permission check | None | Writable check before attempting write |
| Input bounds | Unbounded `--tries` | Capped at 50,000,000 |
| Installer | `curl \| bash` | Manual install only (no remote code execution) |

### Install

Requires [Bun](https://bun.sh) (Claude Code uses `Bun.hash` internally; Node.js cannot reproduce matching results).

```bash
# Install Bun if you don't have it
curl -fsSL https://bun.sh/install | bash

# Clone and run
git clone git@github.com:hsuanchi/roll-buddy.git
cd roll-buddy
bun buddy.mjs guide
```

### Commands

| Command | What it does |
|---|---|
| `guide` | Interactive wizard — pick filters, roll, preview, apply |
| `hunt` | Batch search for seeds matching your criteria |
| `inspect` | See your current buddy |
| `preview <seed>` | Preview any seed before committing |
| `stamp <seed>` | Write a seed into your config (with verified backup) |

### Examples

```bash
# Interactive guide
bun buddy.mjs guide

# Find a shiny legendary dragon
bun buddy.mjs hunt --species dragon --rarity legendary --shiny

# All stats above 40, epic rarity
bun buddy.mjs hunt --rarity epic --stat-floor 40

# What do I have right now?
bun buddy.mjs inspect

# Preview a specific seed
bun buddy.mjs preview 9ab738bf-fb82-40fb-917d-0020259c8408

# Apply a seed (creates verified backup first)
bun buddy.mjs stamp f853b71e-3774-4bc7-b4a8-4cc0ed266f9f
```

### Search filters

| Flag | Description |
|---|---|
| `--species <name>` | Target species (dragon, cat, axolotl, etc.) |
| `--rarity <tier>` | common, uncommon, rare, epic, legendary |
| `--eye <char>` | Eye style |
| `--hat <name>` | crown, wizard, halo, etc. |
| `--shiny` | Require shiny |
| `--stat-floor <n>` | Every stat must be >= n |
| `--limit <n>` | How many matches to keep (default: 3) |
| `--tries <n>` | Search budget (default: 10,000,000, max: 50,000,000) |
| `--lang <en\|zh>` | Interface language |

---

## 繁體中文

你的 Claude Code `/buddy` 寵物由種子決定。不滿意？**重新抽，直到出貨。**

### 安全改進

這是 [cc-buddy-roller](https://github.com/liuxiaopai-ai/cc-buddy-roller) 的安全強化重寫版。主要改進：

- **原子寫入**：先寫入暫存檔再重新命名，防止寫入中斷導致設定檔損壞
- **備份驗證**：備份後驗證完整性，寫入後再次驗證
- **失敗自動還原**：寫入失敗時自動從備份還原
- **安全亂數**：使用 `crypto.randomBytes()` 而非 `Math.random()`
- **路徑驗證**：限制在家目錄下，防止路徑穿越
- **設定檔驗證**：大小限制（10 MB）、JSON 結構檢查
- **無遠端程式碼執行**：不提供 `curl | bash` 安裝方式

### 安裝

需要 [Bun](https://bun.sh)（Claude Code 內部使用 `Bun.hash`，Node.js 無法產生一致的結果）。

```bash
curl -fsSL https://bun.sh/install | bash
git clone git@github.com:hsuanchi/roll-buddy.git
cd roll-buddy
bun buddy.mjs guide
```

### 指令

```bash
bun buddy.mjs guide                    # 互動式嚮導
bun buddy.mjs hunt --species dragon    # 搜索特定物種
bun buddy.mjs inspect                  # 查看目前的 buddy
bun buddy.mjs preview <seed>           # 預覽種子
bun buddy.mjs stamp <seed>             # 寫入種子（自動備份）
```

## License

MIT
