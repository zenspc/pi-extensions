import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
	apply, applyBodyTransforms, asRelPath, assertNoCursorSeams, classify, plan, renderWrite,
} from "./reground-from-cursor.mjs";

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "pstack-sync-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const from = join(root, "cursor");
	const to = join(root, "pi");
	const put = (base, rel, text) => {
		const file = join(base, rel);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, text);
	};
	const skill = (name) => `---\nname: ${name}\ndescription: Test skill.\nicon: crown\n---\n# ${name}\n\nBody.\n`;
	for (const name of ["how", "why", "unslop", "typescript-best-practices", "poteto-mode", "principle-explain-the-number", "make-bot-ui"]) {
		put(from, `skills/${name}/SKILL.md`, skill(name));
	}
	put(from, "skills/poteto-mode/playbooks/feature.md", "Use /how and [how](../../how/SKILL.md).\n");
	put(from, "skills/poteto-mode/scripts/example.ts", 'const command = "AskQuestion /how";\n');
	for (const name of ["deslop", "setup-pstack", "obsolete"]) put(to, `skills/${name}/SKILL.md`, skill(name));
	put(to, "skills/poteto-mode/scripts/check-plan.mjs", "// Pi checker\n");
	put(to, "README.md", "**47 skills**, not all 47. 23 playbooks and 23 principle skills.\n");
	put(to, "extensions/pstack/skill-catalog.test.ts", "assert.equal(skills.length, 47);\nassert.equal(skills.filter((skill) => skill.hidden).length, 43);\nassert.equal(hidden.length, 43);\n");
	put(to, "extensions/pstack/config.ts", "// Pi config\n");
	return { from, to, put };
}

test("asRelPath rejects traversal and absolute paths", () => {
	for (const path of ["..", "foo/../bar", "foo\\bar", "/abs"]) assert.throws(() => asRelPath(path));
	assert.equal(asRelPath("skills/how/SKILL.md"), "skills/how/SKILL.md");
});

test("classifies upstream content and preserves Pi forks", () => {
	assert.equal(classify("skills/typescript-best-practices/references/patterns.md"), "copy");
	assert.equal(classify("skills/how/SKILL.md"), "adapt");
	assert.equal(classify("skills/setup-pstack/SKILL.md"), "pi-only");
	assert.equal(classify("skills/make-bot-ui/SKILL.md"), "never-copy");
	assert.equal(classify("skills/principle-explain-the-number/SKILL.md"), "copy");
	assert.equal(classify("agents/poteto-agent.md"), "never-copy");
	assert.equal(classify("skills/poteto-mode/scripts/package.json"), "pi-only");
	assert.equal(classify("skills/poteto-mode/scripts/check-plan.test.ts"), "never-copy");
	assert.throws(() => classify("unclassified/new-file.md"), /unclassified/);
});

test("syncs a portable fixture, removes stale skills, and updates derived counts", (t) => {
	const paths = fixture(t);
	const planned = plan(paths);
	assert.deepEqual(planned.counts, { total: 8, discoverable: 4, hidden: 4, principles: 1, playbooks: 1 });
	assert.ok(planned.actions.some((a) => a.kind === "delete" && a.rel === "skills/obsolete/SKILL.md"));
	apply(planned);
	assertNoCursorSeams(paths.to);
	assert.equal(existsSync(join(paths.to, "skills/obsolete/SKILL.md")), false);
	assert.equal(existsSync(join(paths.to, "skills/make-bot-ui/SKILL.md")), false);
	assert.match(readFileSync(join(paths.to, "skills/deslop/SKILL.md"), "utf8"), /# deslop/);
	assert.equal(readFileSync(join(paths.to, "skills/poteto-mode/scripts/check-plan.mjs"), "utf8"), "// Pi checker\n");
	assert.match(readFileSync(join(paths.to, "README.md"), "utf8"), /\*\*8 skills\*\*, not all 8\. 1 playbooks and 1 principle skills/);
	const how = readFileSync(join(paths.to, "skills/how/SKILL.md"), "utf8");
	assert.doesNotMatch(how, /icon:|disable-model-invocation:/);
	assert.match(readFileSync(join(paths.to, "skills/principle-explain-the-number/SKILL.md"), "utf8"), /disable-model-invocation: true/);
	assert.match(readFileSync(join(paths.to, "skills/poteto-mode/playbooks/feature.md"), "utf8"), /Use \/skill:how and \[how\]\(\.\.\/\.\.\/how\/SKILL.md\)/);
	assert.equal(plan(paths).actions.filter((a) => a.kind === "patch" || a.kind === "delete").length, 0);
	for (const action of plan(paths).actions.filter((a) => a.kind === "write")) {
		assert.equal(readFileSync(action.dest, "utf8"), renderWrite(action, paths), action.rel);
	}
});

test("adapts commands without changing relative links or script contents", (t) => {
	const paths = fixture(t);
	plan(paths);
	assert.equal(applyBodyTransforms("Use /how. Read [how](../how/SKILL.md) and skills/how/SKILL.md."), "Use /skill:how. Read [how](../how/SKILL.md) and skills/how/SKILL.md.");
	assert.equal(renderWrite({ rel: "skills/poteto-mode/scripts/example.ts", class: "adapt" }, paths), 'const command = "AskQuestion /how";\n');
	assert.equal(applyBodyTransforms('`subagent_type: generalPurpose` with `run_in_background: true`'), '`agent: "worker"` with `async: true`');
	assert.equal(applyBodyTransforms("grok-4.7-xhigh-fast, claude-opus-5-5-xhigh"), "inherit-parent");
	assert.equal(applyBodyTransforms("Before commit → `/deslop` from the `cursor-team-kit` plugin."), "Before commit → the **deslop** skill (`/skill:deslop`).");
	assert.equal(applyBodyTransforms("Shipping UI → `control-ui` or `control-cli` from `cursor-team-kit`."), "Shipping UI → the project's verification skill or harness.");
});

test("re-sync repairs runtime assumptions and retains the local capability contract", (t) => {
	const paths = fixture(t);
	const runtime = "# Pi runtime prerequisites\n\nLocal scheduler and transcript contract.\n";
	paths.put(paths.to, "skills/poteto-mode/references/pi-runtime.md", runtime);
	paths.put(paths.from, "skills/poteto-mode/references/pi-runtime.md", "Upstream must not replace the Pi contract.\n");
	paths.put(paths.from, "skills/poteto-mode/playbooks/autonomous-run.md", "### Autonomous run\n\n2. Pick the wake mechanism using Cursor's `/loop` command (a built-in, not a pstack skill).\n");
	paths.put(paths.from, "skills/poteto-mode/playbooks/session-pickup.md", "### Session pickup\n\n1. Locate the prior trail. A local transcript under the active workspace's `agent-transcripts/` directory (the system prompt names the path), a cloud-agent URL, or a pushed branch. Read the metadata overview first.\n");
	for (let sync = 0; sync < 2; sync++) {
		apply(plan(paths));
		assertNoCursorSeams(paths.to);
		const wake = readFileSync(join(paths.to, "skills/poteto-mode/playbooks/autonomous-run.md"), "utf8");
		assert.match(wake, /Without one, work while this session is active/);
		assert.match(wake, /references\/pi-runtime\.md/);
		const pickup = readFileSync(join(paths.to, "skills/poteto-mode/playbooks/session-pickup.md"), "utf8");
		assert.match(pickup, /workspace-verified Pi session/);
		assert.doesNotMatch(pickup, /cloud-agent URL|agent-transcripts/);
		assert.equal(readFileSync(join(paths.to, "skills/poteto-mode/references/pi-runtime.md"), "utf8"), runtime);
	}
});

test("adapts why discovery without deleting the code anchor", (t) => {
	const paths = fixture(t);
	const anchor = "Before spawning investigators, build the seed context inline: file paths and key symbols. Run `git blame` and `git log`, then read PR discussions. This anchor goes to every investigator.";
	paths.put(paths.from, "skills/why/SKILL.md", `---\nname: why\ndescription: Why.\n---\n## Step 2. Establish the Code Anchor\n\n${anchor}\n\n## Step 3. Spawn Parallel Investigators\n\n### Discovery\n\nBefore spawning investigators, list the available MCPs from the Cursor environment. Otherwise inspect the \`mcps/\` directory Cursor exposes for enabled MCP servers.\n`);
	plan(paths);
	const rendered = renderWrite({ rel: "skills/why/SKILL.md", class: "adapt" }, paths);
	assert.ok(rendered.includes(anchor));
	assert.match(rendered, /### Discovery\n\nBefore spawning investigators, list the MCP servers and tools available in this Pi session/);
	assert.doesNotMatch(rendered, /Cursor environment|directory Cursor exposes/);
});

test("preserves the independent statechart toolchain on re-sync", (t) => {
	const paths = fixture(t);
	paths.put(paths.from, "skills/statechart/scripts/package.json", JSON.stringify({
		name: "@cursor-skill/statechart", private: true, type: "module",
		scripts: { test: "node --test test/*.test.ts" }, devDependencies: { "fast-check": "4.5.3" },
	}));
	const manifest = JSON.parse(renderWrite({ rel: "skills/statechart/scripts/package.json", class: "adapt" }, paths));
	assert.equal(manifest.name, "@zenspc/pi-pstack-statechart-tools");
	assert.equal(manifest.version, "0.0.0");
	assert.equal(manifest.packageManager, "pnpm@9.15.0");
	assert.equal(manifest.scripts.typecheck, "tsc --noEmit");
	assert.equal(manifest.scripts["test:offline"], "node test-offline.mjs");
	assert.match(manifest.scripts["test:renderers"], /test\/render\.test\.ts test\/lean-render\.test\.ts$/);
	assert.equal(classify("skills/statechart/scripts/test-offline.mjs"), "pi-only");
	assert.equal(manifest.devDependencies["@types/node"], "22.20.5");
	assert.equal(classify("skills/statechart/scripts/pnpm-lock.yaml"), "pi-only");
});

test("keeps the Pi sticky-mode and model-selection contracts on re-sync", (t) => {
	const paths = fixture(t);
	paths.put(paths.from, "skills/poteto-mode/SKILL.md", `---\nname: poteto-mode\ndescription: Mode.\n---\n# Poteto mode\n\n## Subagents\n\n**Defaults for every \`Task\` call.** \`run_in_background: true\`, agent mode (readonly strips MCP), use grok-4.7-xhigh-fast.\n\n**Match the model to the job.** Synthesize suffixes.\n`);
	plan(paths);
	const rendered = renderWrite({ rel: "skills/poteto-mode/SKILL.md", class: "adapt" }, paths);
	assert.match(rendered, /`\/poteto-mode off` disables it/);
	assert.match(rendered, /explicit model choices or panel arrays/);
	assert.match(rendered, /subagents_enable/);
	assert.match(rendered, /\[Pi delegation controls\]\(references\/pi-delegation\.md\)/);
	assert.match(rendered, /supported reasoning controls, read-only acceptance, and per-child panel parameters/);
	assert.match(rendered, /omit `model`/);
	assert.match(rendered, /does not inherit MCP tools automatically/);
	assert.match(rendered, /launches, steers, and resumes asynchronous/);
	assert.match(rendered, /Record rejected selectors and never retry them/);
	assert.doesNotMatch(rendered, /run_in_background|grok-4\.7|Synthesize suffixes|readonly strips MCP/);
});

test("adapts current model slugs and worker grounding without Cursor defaults", (t) => {
	const paths = fixture(t);
	paths.put(paths.from, "skills/poteto-mode/SKILL.md", `---
name: poteto-mode
description: Mode.
---
# Poteto mode

- Starting any agent, whether a Task subagent or a Project worker, read worker.md first.

## Subagents

**Defaults for every \`Task\` call.** Use an explicit model.

- Code, prose, and judgment: \`claude-opus-5-5-xhigh-fast\`.
- Trivial mechanical edits: \`claude-opus-5-5-high-fast\`.
- Diverse review and design panels: \`claude-fable-5-2-high\` and \`gemini-4-carbon-high\`.

**Fable 5.2 is an exception.** Use only after Opus fails.

**Match the model to the job.** Keep its family and speed.
`);
	paths.put(paths.from, "skills/poteto-mode/worker.md", "# Worker\n\nRead <path>/worker.md before anything else.\n");
	apply(plan(paths));
	assertNoCursorSeams(paths.to);
	const rendered = readFileSync(join(paths.to, "skills/poteto-mode/SKILL.md"), "utf8");
	assert.match(rendered, /an isolated Pi worker/);
	assert.match(rendered, /parent session model/);
	assert.doesNotMatch(rendered, /Fable|Opus|Diverse review and design panels|explicit model\./);
	assert.equal(readFileSync(join(paths.to, "skills/poteto-mode/worker.md"), "utf8"), "# Worker\n\nRead <path>/worker.md before anything else.\n");
	for (const slug of ["claude-opus-5-5-xhigh-fast", "claude-opus-5-5-high-fast", "claude-opus-5-5-medium-fast", "claude-fable-5-2-high", "gemini-4-carbon-high", "gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high", "gemini-4-neon-xhigh"]) {
		assert.equal(applyBodyTransforms(`default \`${slug}\`.`), "default inherit-parent.");
	}
});

test("sync adapts Reframe commands and preserves numbered Markdown", (t) => {
	const paths = fixture(t);
	paths.put(paths.from, "skills/reframe/SKILL.md", "---\nname: reframe\ndescription: Use /reframe.\n---\nTeach terms. Start from the source.\n\n1. Give terms. For each, cite a source.\n2. Rewrite the description.\n");
	apply(plan(paths));
	assertNoCursorSeams(paths.to);
	const rendered = readFileSync(join(paths.to, "skills/reframe/SKILL.md"), "utf8");
	assert.match(rendered, /description: Use \/skill:reframe\./);
	assert.match(rendered, /disable-model-invocation: true/);
	assert.match(rendered, /Teach terms\.\nStart from the source\./);
	assert.match(rendered, /1\. Give terms\.\n   For each, cite a source\.\n2\. Rewrite the description\./);
	assert.equal(renderWrite({ rel: "skills/reframe/SKILL.md", class: "adapt" }, paths), rendered);
});

test("sync adapts No Prose command and skill directory paths", (t) => {
	const paths = fixture(t);
	paths.put(paths.from, "skills/no-prose/SKILL.md", "---\nname: no-prose\ndescription: Use for /no-prose.\n---\nList `AGENTS.md`, `.cursor/rules/**`, and `.cursor/skills/**`.\n");
	apply(plan(paths));
	const rendered = readFileSync(join(paths.to, "skills/no-prose/SKILL.md"), "utf8");
	assert.match(rendered, /description: Use for \/skill:no-prose\./);
	assert.match(rendered, /disable-model-invocation: true/);
	assert.match(rendered, /`\.pi\/skills\/\*\*`/);
	assert.doesNotMatch(rendered, /\.cursor\/skills/);
	assert.equal(renderWrite({ rel: "skills/no-prose/SKILL.md", class: "adapt" }, paths), rendered);
});

test("sync retires orch and Interrogate references while adapting agentic Orchestrate", (t) => {
	const paths = fixture(t);
	for (const rel of ["orch.ts", "store.ts", "orch.test.ts"]) {
		paths.put(paths.to, `skills/poteto-mode/scripts/orch/${rel}`, "// retired\n");
	}
	paths.put(paths.to, "skills/interrogate/references/rubric.md", "Retired rubric.\n");
	paths.put(paths.from, "skills/poteto-mode/playbooks/orchestrate.md", `### Orchestrate

Run it with your own tools. Spawn workers with \`Task\`. Keep the program's state in the Project tracker (\`notes.md\`) and the Project store. Watch each PR with PR and CI event subscriptions when your harness has them. Call no scripts, run no polling loops, and never relay messages or status between agents.

- **A fresh worker for each independent task.** Run workers on a new cloud VM (\`environment: "cloud"\`) unless the work needs this machine: a \`control-ui\` or \`control-cli\` runtime check (from \`cursor-team-kit\`), local transcripts, a simulator, or auth that exists only here.
- **A sub-coordinator only when needed.** Stop at three levels: you, sub-coordinators, and workers.
- **Fork when new work needs a worker's built state,** such as its checkout. Message a worker only for a follow-up on the same work.
- **Each PR gets a verifier that isn't its author,** on a different model family. The owner merges only on that verifier's pass at the current head.
`);
	for (let sync = 0; sync < 2; sync++) {
		apply(plan(paths));
		assertNoCursorSeams(paths.to);
		assert.equal(existsSync(join(paths.to, "skills/poteto-mode/scripts/orch/orch.ts")), false);
		assert.equal(existsSync(join(paths.to, "skills/interrogate/references/rubric.md")), false);
		const rendered = readFileSync(join(paths.to, "skills/poteto-mode/playbooks/orchestrate.md"), "utf8");
		assert.match(rendered, /Spawn workers through pi-subagents/);
		assert.match(rendered, /task-scoped artifact directory/);
		assert.match(rendered, /one writer per worktree/);
		assert.match(rendered, /checkpoint external waits/);
		assert.match(rendered, /child's tools include subagent/);
		assert.match(rendered, /Resume a retained worker/);
		assert.match(rendered, /operator's merge authority/);
		assert.match(rendered, /report verification blocked/);
		assert.doesNotMatch(rendered, /`Task`|environment:|cloud VM|Project tracker|Project store|\borch\b/);
	}
});

test("hardens renderer test installs against lifecycle scripts", (t) => {
	const paths = fixture(t);
	const install = 'execFileSync("npm", ["install", "--prefix", dir, "--no-audit", "--no-fund", "--save-exact", ...packages]);\n';
	for (const name of ["render", "lean-render"]) {
		const rel = `skills/statechart/scripts/test/${name}.test.ts`;
		paths.put(paths.from, rel, install);
		const rendered = renderWrite({ rel, class: "adapt" }, paths);
		assert.match(rendered, /"--no-fund", "--ignore-scripts", "--save-exact"/, rel);
	}
});
