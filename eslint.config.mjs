import globals from "globals";
import tseslint from "typescript-eslint";
import obsidianmd from "eslint-plugin-obsidianmd";

// Rules the community-store review BLOCKS on AND refuses to let you disable.
// `npm run lint` is our local mirror of that review — but an inline
// `eslint-disable` silences OUR gate while the store bot still rejects the code
// (it forbids disabling no-deprecated outright). That false green already cost
// us a bounced 1.3.0. The local rule below makes disabling these fail here, so
// the only ways out are the right ones: fix the code, or raise minAppVersion.
// (Other rules — e.g. no-unnecessary-type-assertion — may still be disabled with
// a `-- reason`; only these two are off-limits.)
const STORE_BLOCKING_RULES = new Set([
  "@typescript-eslint/no-deprecated",
  "obsidianmd/no-unsupported-api",
]);

const localPlugin = {
  rules: {
    "no-disable-store-rules": {
      meta: {
        type: "problem",
        docs: { description: "Disallow inline-disabling lint rules the Obsidian store review blocks on." },
        schema: [],
      },
      create(context) {
        const source = context.sourceCode ?? context.getSourceCode();
        return {
          Program() {
            for (const comment of source.getAllComments()) {
              // Match a disable directive and capture its rule list (before any `-- reason`).
              const match = /^\s*eslint-disable(?:-next-line|-line)?\s+([\s\S]*?)(?:\s*--\s[\s\S]*)?$/.exec(comment.value);
              if (!match) continue;
              for (const name of match[1].split(",").map((s) => s.trim()).filter(Boolean)) {
                if (STORE_BLOCKING_RULES.has(name)) {
                  context.report({
                    loc: comment.loc,
                    message: `Disabling '${name}' is not allowed — the Obsidian community-store review rejects it. Fix the underlying issue (use a floor-safe API, or raise minAppVersion deliberately) instead of silencing the rule.`,
                  });
                }
              }
            }
          },
        };
      },
    },
  },
};

// Shared by the inline-literal rule and the English locale-module rule, so a
// string keeps the same verdict when it moves from a call site into en.ts.
const SENTENCE_CASE_OPTIONS = {
  brands: [
    // Not "Vault" or "Word": as brands they forced capitals on the common words
    // ("choose from vault", "set word target"). Microsoft Word is ignoreRegex below.
    "Inkswell", "Obsidian", "Codex", "Scene Inspector", "Inspector",
    "Times New Roman", "Courier New", "LaTeX", "MiKTeX", "TeX Live",
    // The paper size's proper name (Compile → Word options).
    "US Letter",
    // Serial posting sites named in Copy for posting and Help, and Royal Road's
    // "Enable Clean Paste" checkbox (Help names it as the site spells it).
    "Royal Road", "Scribble Hub", "Wattpad", "Enable Clean Paste",
    // Where to support Inkswell (Settings → Help, Help tab).
    "Ko-fi", "GitHub Sponsors",
    // The note an import writes beside the book (its fixed English name).
    "Import notes",
  ],
  // ADDS to the plugin's built-in list (which has ID, URL, …) since 0.6.0. No
  // "END"/"PATH": loose mode keeps unlisted all-caps words ("THE END", "your
  // PATH") as written, and listing them flagged "end"/"path" as plain words.
  acronyms: ["HTML", "PDF", "EPUB", "DOCX", "POV", "TODO", "DKB", "YAML", "AO3"],
  // "pandoc" is the tool's own lower-case spelling, used mid-sentence throughout the UI.
  ignoreWords: ["e.g.", "i.e.", "E.g.", "I.e.", "pandoc"],
  ignoreRegex: [
    "\\(\\.[a-z0-9]+\\)", // file extensions in parens: (.html), (.pdf)
    "(?:Mod|Ctrl|Cmd|Shift|Alt)-\\S+", // hotkeys: Mod-Shift-L
    "\\((?:Plan|Board|Write|Track|Revise|Publish|Compile|Codex|Home)\\)", // module refs in parens — but NOT the bare verbs ("track a character")
    "\\b\\d+[KMB]\\b", // abbreviated counts: 12K, 0M
    "(?:Settings|Publish|Customize) → [^.,;]+", // UI paths: Settings → Inkswell → Manuscript
    "\\{\\w+\\}", // i18n placeholders: {count}, {path}
    "\\bWord\\b", // Microsoft Word (case-sensitive: "word count" is still checked)
  ],
};

// Flat config (ESLint 9). We run eslint-plugin-obsidianmd's **recommended** set —
// this is the published encoding of the community-store automated review (all the
// obsidianmd/* rules plus the type-aware @typescript-eslint rules that the review
// bot reports: no-unsupported-api, no-deprecated, obsidianmd/no-misused-promises,
// prefer-window-timers, etc.). Run `npm run lint` BEFORE every release so the
// review never surprises us — errors here are the things the bot blocks on.
// Since 0.6.0 the plugin brings no obsidian or typescript of its own, so
// no-unsupported-api and no-deprecated read the project's `obsidian` typings.
//
// Type-aware rules need type info, so we give the src files a projectService.
export default tseslint.config(
  {
    ignores: ["main.js", "node_modules/**", "examples/**", "scripts/**", "*.mjs"],
  },
  ...obsidianmd.configs.recommended,
  {
    files: ["src/**/*.ts", "main.ts"],
    plugins: { local: localPlugin },
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "local/no-disable-store-rules": "error",
      // Obsidian's writer takes ANY leading `---…---` pair as frontmatter, so on a
      // scene that opens with a `---` divider it replaces or deletes the opening
      // passage (data-safety review #4/#5, 2026-12). lib/frontmatter's
      // writeFrontmatter is the same splice with Inkswell's own fence rule.
      "no-restricted-properties": [
        "error",
        {
          property: "processFrontMatter",
          message:
            "Use writeFrontmatter(app, file, edit) from src/lib/frontmatter.ts: Obsidian's processFrontMatter overwrites a scene's opening passage when the scene starts with a `---` divider.",
        },
        {
          property: "ipcRenderer",
          message: "The community store shows users an Electron IPC warning for this (1.35.0). See src/views/spelling.ts.",
        },
      ],
    },
  },
  {
    // The compile pipeline is desktop-only and legitimately uses Node APIs
    // (child_process, Buffer). Declare Node globals here only — keeping them out
    // of the rest of the plugin so accidental Node usage in browser/mobile code
    // still trips no-undef.
    files: ["src/compile/**/*.ts"],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // Scoped to the TypeScript sources: unscoped, these @typescript-eslint rules
    // also hit the JSON/text files `recommended` lints (manifest.json, LICENSE)
    // and abort there with "could not find plugin".
    files: ["src/**/*.ts", "main.ts"],
    rules: {
      // --- House preferences (carried over) ---
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/ban-ts-comment": "off",
      "no-prototype-builtins": "off",

      // --- Rule tuning, with rationale ---
      // WARN + allowlist, not error. The rule has no proper-noun dictionary by
      // default, so out of the box it "corrects" our own names (Inkswell, Codex),
      // file extensions, and hotkeys — false positives. The options below are the
      // guard: teach it our proper nouns/acronyms so it stops flagging them while
      // still catching genuine sentence-case slips (e.g. "Save Changes"). It's
      // kept at WARN because even tuned it has irreducible quirks (it flags some
      // single-word labels), and the community-store review does not gate on it —
      // so it must never block our release. Extend `brands`/`acronyms`/`ignoreRegex`
      // as new proper nouns appear instead of silencing the rule.
      "obsidianmd/ui/sentence-case": ["warn", SENTENCE_CASE_OPTIONS],

      // WARN (not error): the few hits are intentional String() coercions of
      // loosely-typed frontmatter / table-row scalars where object input would be
      // a degenerate display, never a crash. Kept visible so a NEW coercion in a
      // riskier spot still surfaces. Not a review blocker.
      "@typescript-eslint/no-base-to-string": "warn",

      // WARN (not error): redundant type assertions — real cleanups worth doing,
      // but mechanical and not review blockers, so they don't gate a release.
      "@typescript-eslint/no-unnecessary-type-assertion": "warn",
    },
  },
  {
    // English UI catalog (src/i18n/locales/en/*.ts) holds strings that used to be
    // inline literals, so they keep the sentence-case check: same options, same
    // WARN level and rationale as the inline rule above.
    files: ["src/i18n/locales/en/*.ts"],
    rules: { "obsidianmd/ui/sentence-case-locale-module": ["warn", SENTENCE_CASE_OPTIONS] },
  }
);
