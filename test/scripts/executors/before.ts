import { writeFile } from "node:fs/promises";
import { getContainerRuntimeClient, getReaper } from "testcontainers";
import { bootstrap, startLocalStack } from "../runners/localstack.ts";

const startReaper = async () => {
	const containerRuntimeClient = await getContainerRuntimeClient();
	const reaper = await getReaper(containerRuntimeClient);
	const runningContainers = await containerRuntimeClient.container.list();
	const reaperContainer = runningContainers.find(
		(container) => container.Id === reaper.containerId,
	);
	const reaperNetwork = reaperContainer?.Ports.find(
		(port) => port.PrivatePort === 8080,
	);
	return {
		REAPER: `${reaperNetwork?.IP}:${reaperNetwork?.PublicPort}`,
		REAPER_SESSION_ID: reaper.sessionId,
	};
};

if (!process.env.TEST_LOCAL) {
	console.log("Start Reaper");
	const reaperEnv = await startReaper();
	process.env.REAPER_SESSION_ID = reaperEnv.REAPER_SESSION_ID;
	console.log("Start LocalStack");
	const { port: localStackPort, host: localStackHost } =
		await startLocalStack();
	process.env.LOCALSTACK_ENDPOINT = `http://${localStackHost}:${localStackPort}`;
	await writeFile(
		"test-env.json",
		JSON.stringify({
			...reaperEnv,
			LOCALSTACK_ENDPOINT: process.env.LOCALSTACK_ENDPOINT,
			MODE: "local",
		}),
	);
	await bootstrap(localStackHost, localStackPort);
}
