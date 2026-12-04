import { compile, str } from "@earendil-works/pi-schema";

/** JSON Schema string lengths count Unicode code points, not UTF-16 code units. */
export const MAX_JOB_INPUT_CHARS = 65_536;
export const jobInputSchema = str({ minLength: 1, maxLength: MAX_JOB_INPUT_CHARS });
const jobInputValidator = compile(jobInputSchema);

export function normalizeBrief(raw: unknown): string {
	const brief = typeof raw === "string" ? raw.trim() : "";
	if (brief.length === 0) throw new Error("A job needs a brief.");
	if (!jobInputValidator.check(raw)) throw new Error(`The brief is longer than ${MAX_JOB_INPUT_CHARS} characters (Unicode code points).`);
	return brief;
}
