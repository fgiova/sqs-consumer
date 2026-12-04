import { unlink } from "node:fs/promises";

if (!process.env.TEST_LOCAL) {
	await unlink("test-env.json");
}
