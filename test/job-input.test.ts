import { test } from "node:test";
import assert from "node:assert/strict";
import { compile } from "@earendil-works/pi-schema";
import { renderToolSample } from "@earendil-works/pi-codemode/declarations";
import { MAX_JOB_INPUT_CHARS, jobInputSchema, normalizeBrief } from "../src/job-input.ts";
import { createJobInCommit, jobInputDraft } from "../src/jobs.ts";
import { createTaskExtension } from "../src/tool.ts";
import { JobHandoffTools } from "../src/handoff.ts";
import { ReminderTools } from "../src/reminders.ts";

const extension = createTaskExtension({
	model: { provider: "faux", modelId: "faux-1" }, jobExtensions: [], cwd: process.cwd(),
	jobOptions: { maxTurns: 20, thinkingLevel: "off" },
});
const task = extension.tools!.find((tool) => tool.name === "task")!;
const fork = extension.tools!.find((tool) => tool.name === "fork")!;
const inputs = [
	{ tool: task, field: "brief", args: { action: "create" } },
	{ tool: task, field: "message", args: { action: "steer", id: "13" } },
	{ tool: fork, field: "brief", args: { source: "main" } },
] as const;

for (const length of [4000, 4001, 12_000, MAX_JOB_INPUT_CHARS]) {
	for (const unicode of [false, true]) {
		test(`job inputs accept ${length} ${unicode ? "astral Unicode" : "ASCII"} code points intact`, () => {
			const text = (unicode ? "🎧" : "x").repeat(length);
			assert.equal(normalizeBrief(text), text);
			for (const steer of [false, true]) assert.equal(jobInputDraft(text, steer).content, text);
			for (const { tool, field, args } of inputs) {
				const payload = JSON.parse(JSON.stringify({ ...args, [field]: text }));
				assert.equal(compile(tool.parameters!).check(payload), true, `${tool.name}.${field}`);
				assert.equal(payload[field], text);
			}
		});
	}
}

for (const character of ["x", "🎧", "e\u0301"]) {
	test(`job input overflow is rejected consistently for ${JSON.stringify(character)}`, async () => {
		const text = character.repeat(MAX_JOB_INPUT_CHARS) + "!";
		assert.throws(() => normalizeBrief(text), /65536 characters \(Unicode code points\)/);
		assert.throws(() => jobInputDraft(text, true), /65536/);
		for (const { tool, field, args } of inputs) {
			const payload = { ...args, [field]: text };
			const errors = compile(tool.parameters!).errors(payload);
			assert.ok(errors.some((error) => error.keyword === "maxLength" && error.message.includes("65536")));
			// Defense in depth: a direct caller cannot bypass schema validation and admit work.
			const reply = await tool.execute!(payload as never, { conversationId: 1 } as never, {} as never);
			assert.equal(reply.isError, true);
			assert.match(JSON.stringify(reply.output), /65536/);
		}
	});
}

test("job schema, JSON serialization and official generated declarations share the same limit", () => {
	assert.equal(MAX_JOB_INPUT_CHARS, 65_536);
	for (const { tool, field } of inputs) {
		const schema = JSON.parse(JSON.stringify(tool.parameters));
		assert.deepEqual(schema.properties[field], jobInputSchema);
		const sample = renderToolSample({ name: tool.name, description: tool.description, inputSchema: schema });
		assert.match(sample, /@minLength 1 @maxLength 65536/);
		assert.doesNotMatch(sample, /@maxLength 4000/);
	}
	const handoff = JobHandoffTools.tools![0]!.parameters as { properties: Record<string, { maxLength: number }> };
	assert.equal(handoff.properties.brief!.maxLength, 2000);
	assert.equal(handoff.properties.summary!.maxLength, 4000);
	const reminder = ReminderTools.tools![0]!.parameters as { properties: Record<string, { maxLength: number }> };
	assert.equal(reminder.properties.message!.maxLength, 4000);
});

test("blank rejection and outer-whitespace normalization remain; raw overflow cannot be padded away", () => {
	for (const raw of [undefined, null, 42, "", " \n\t"]) assert.throws(() => normalizeBrief(raw), /needs a brief/);
	assert.equal(normalizeBrief(" \nKeep\n  this formatting\n "), "Keep\n  this formatting");
	assert.throws(() => normalizeBrief("x".repeat(MAX_JOB_INPUT_CHARS) + " "), /65536/);
	// JSON Schema counts combining marks separately, not grapheme clusters.
	assert.equal(normalizeBrief("e\u0301".repeat(MAX_JOB_INPUT_CHARS / 2)).length, MAX_JOB_INPUT_CHARS);
});

test("programmatic job creation rejects overflow before touching the transaction", async () => {
	await assert.rejects(createJobInCommit({} as never, "x".repeat(MAX_JOB_INPUT_CHARS + 1),
		{ provider: "faux", modelId: "faux-1" }, [], process.cwd(), { maxTurns: 20, thinkingLevel: "off" }), /65536/);
});
